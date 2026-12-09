import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient, type Client } from '@libsql/client';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import type {
  ChatMessage,
  Conversation,
  MessageRole,
  MetricsGroup,
  ModelHealth,
  ModelStats,
  Operation,
  OperationKind,
  OperationStatus,
  Project,
  ProjectOrigin,
  ProviderId,
  RoutingSettings,
  Tier,
} from '@vibeforge/shared';
import * as schema from './schema.js';

export { schema };

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/** Quem está agindo. Hoje sempre o usuário local; no futuro, uma conta autenticada. */
export interface Actor {
  workspaceId: string;
  userId: string;
}

export const LOCAL_ACTOR: Actor = { workspaceId: 'local', userId: 'local' };

export interface AttachmentRow {
  id: string;
  name: string;
  kind: 'image' | 'text';
  mime: string;
  /** Extensão com que o arquivo foi gravado em disco. */
  ext: string;
  bytes: number;
}

export interface PendingMemory {
  id: string;
  kind: 'remember' | 'forget';
  text: string;
  createdAt: number;
}

/** O que o servidor precisa de uma operação, além do que a tela mostra. */
export interface OperationRow extends Operation {
  base: string | null;
  tip: string | null;
  mergeCommit: string | null;
  revertCommit: string | null;
}

export interface ResponseMetrics {
  projectId?: string | null;
  messageId: string;
  tier: Tier;
  memoryChars: number;
  inputChars: number;
  projectReads: number;
  pieces: number;
  piecePromptChars: number;
}

export interface ProviderSettingsRow {
  /** Modelos extras liberados nesta IA, além do principal. */
  extraModels?: string[];
  provider: ProviderId;
  enabled: boolean;
  model: string;
}

const conversationColumns = {
  id: schema.conversations.id,
  title: schema.conversations.title,
  projectId: schema.conversations.projectId,
  createdAt: schema.conversations.createdAt,
  updatedAt: schema.conversations.updatedAt,
};

const messageColumns = {
  id: schema.messages.id,
  conversationId: schema.messages.conversationId,
  role: schema.messages.role,
  content: schema.messages.content,
  provider: schema.messages.provider,
  model: schema.messages.model,
  tier: schema.messages.tier,
  routeReason: schema.messages.routeReason,
  createdAt: schema.messages.createdAt,
};

export class Store {
  readonly db: LibSQLDatabase<typeof schema>;

  private constructor(private readonly client: Client) {
    this.db = drizzle(client, { schema });
  }

  /** Abre (ou cria) o banco SQLite no arquivo indicado, aplica migrações e garante o espaço de trabalho local. */
  static async open(file: string): Promise<Store> {
    const path = resolve(file);
    mkdirSync(dirname(path), { recursive: true });
    const client = createClient({ url: pathToFileURL(path).href });
    await client.execute('PRAGMA journal_mode = WAL');
    await client.execute('PRAGMA foreign_keys = ON');
    await client.execute('PRAGMA busy_timeout = 5000');
    const store = new Store(client);
    await migrate(store.db, { migrationsFolder: MIGRATIONS });
    await store.ensureLocalActor();
    await store.adoptLegacyProject(LOCAL_ACTOR);
    return store;
  }

  close(): void {
    this.client.close();
  }

  private async ensureLocalActor(): Promise<void> {
    await this.db
      .insert(schema.workspaces)
      .values({ id: LOCAL_ACTOR.workspaceId, name: 'Local' })
      .onConflictDoNothing();
    await this.db
      .insert(schema.users)
      .values({ id: LOCAL_ACTOR.userId, workspaceId: LOCAL_ACTOR.workspaceId, displayName: 'Você' })
      .onConflictDoNothing();
  }

  // ---------- Conversas ----------

  listConversations(actor: Actor): Promise<Conversation[]> {
    return this.db
      .select(conversationColumns)
      .from(schema.conversations)
      .where(owned(schema.conversations, actor))
      .orderBy(desc(schema.conversations.updatedAt));
  }

  /** Muda a sessão de projeto (null: vira conversa solta). Falso se o projeto não for do usuário. */
  async moveConversation(actor: Actor, id: string, projectId: string | null): Promise<boolean> {
    if (projectId && !(await this.getProject(actor, projectId))) return false;
    await this.db
      .update(schema.conversations)
      .set({ projectId })
      .where(and(owned(schema.conversations, actor), eq(schema.conversations.id, id)));
    return true;
  }

  async getConversation(actor: Actor, id: string): Promise<Conversation | undefined> {
    const rows = await this.db
      .select(conversationColumns)
      .from(schema.conversations)
      .where(and(owned(schema.conversations, actor), eq(schema.conversations.id, id)))
      .limit(1);
    return rows[0];
  }

  async createConversation(actor: Actor, title = 'Nova conversa', projectId: string | null = null): Promise<Conversation> {
    const now = Date.now();
    const row = { id: randomUUID(), title, projectId, createdAt: now, updatedAt: now };
    await this.db
      .insert(schema.conversations)
      .values({ ...row, workspaceId: actor.workspaceId, userId: actor.userId });
    if (projectId) await this.touchProject(actor, projectId);
    return row;
  }

  async renameConversation(actor: Actor, id: string, title: string): Promise<void> {
    await this.db
      .update(schema.conversations)
      .set({ title, updatedAt: Date.now() })
      .where(and(owned(schema.conversations, actor), eq(schema.conversations.id, id)));
  }

  // ---------- Mensagens ----------

  async listMessages(actor: Actor, conversationId: string): Promise<ChatMessage[]> {
    const rows = await this.db
      .select(messageColumns)
      .from(schema.messages)
      .where(and(owned(schema.messages, actor), eq(schema.messages.conversationId, conversationId)))
      .orderBy(asc(schema.messages.createdAt), asc(schema.messages.id));
    const ids = rows.map((r) => r.id);
    const files = ids.length === 0
      ? []
      : await this.db
          .select({
            messageId: schema.attachments.messageId,
            id: schema.attachments.id,
            name: schema.attachments.name,
            kind: schema.attachments.kind,
            mime: schema.attachments.mime,
            bytes: schema.attachments.bytes,
          })
          .from(schema.attachments)
          .where(and(owned(schema.attachments, actor), inArray(schema.attachments.messageId, ids)))
          .orderBy(asc(schema.attachments.createdAt));
    return rows.map((row) => ({
      ...(row as ChatMessage),
      attachments: files.filter((f) => f.messageId === row.id).map(({ messageId: _ignored, ...rest }) => rest),
    }));
  }

  async addMessage(
    actor: Actor,
    input: {
      id?: string;
      conversationId: string;
      role: MessageRole;
      content: string;
      provider?: ProviderId | null;
      model?: string | null;
      tier?: Tier | null;
      routeReason?: string | null;
    },
  ): Promise<ChatMessage> {
    const message: ChatMessage = {
      id: input.id ?? randomUUID(),
      conversationId: input.conversationId,
      role: input.role,
      content: input.content,
      provider: input.provider ?? null,
      model: input.model ?? null,
      tier: input.tier ?? null,
      routeReason: input.routeReason ?? null,
      createdAt: Date.now(),
      attachments: [],
    };
    const { attachments: _files, ...row } = message;
    await this.db.batch([
      this.db
        .insert(schema.messages)
        .values({ ...row, workspaceId: actor.workspaceId, userId: actor.userId }),
      this.db
        .update(schema.conversations)
        .set({ updatedAt: message.createdAt })
        .where(and(owned(schema.conversations, actor), eq(schema.conversations.id, input.conversationId))),
    ]);
    return message;
  }

  async deleteMessage(actor: Actor, conversationId: string, id: string): Promise<void> {
    await this.db
      .delete(schema.messages)
      .where(
        and(
          owned(schema.messages, actor),
          eq(schema.messages.conversationId, conversationId),
          eq(schema.messages.id, id),
        ),
      );
  }

  // ---------- Provedores ----------

  /** A coluna é JSON; um valor estragado não pode derrubar as configurações. */
  private static parse(raw: string): string[] {
    try {
      const value = JSON.parse(raw);
      return Array.isArray(value) ? value.filter((m): m is string => typeof m === 'string' && m.trim() !== '') : [];
    } catch {
      return [];
    }
  }

  async listProviderSettings(actor: Actor): Promise<ProviderSettingsRow[]> {
    const rows = await this.db
      .select({
        provider: schema.providerSettings.provider,
        enabled: schema.providerSettings.enabled,
        model: schema.providerSettings.model,
        extraModels: schema.providerSettings.extraModels,
      })
      .from(schema.providerSettings)
      .where(owned(schema.providerSettings, actor));
    return rows.map((r) => ({
      provider: r.provider as ProviderSettingsRow['provider'],
      enabled: r.enabled,
      model: r.model,
      extraModels: Store.parse(r.extraModels),
    }));
  }

  async saveProviderSettings(actor: Actor, row: ProviderSettingsRow): Promise<void> {
    const now = Date.now();
    await this.db
      .insert(schema.providerSettings)
      .values({
        provider: row.provider,
        enabled: row.enabled,
        model: row.model,
        extraModels: JSON.stringify(row.extraModels ?? []),
        workspaceId: actor.workspaceId,
        userId: actor.userId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          schema.providerSettings.workspaceId,
          schema.providerSettings.userId,
          schema.providerSettings.provider,
        ],
        set: { enabled: row.enabled, model: row.model, extraModels: JSON.stringify(row.extraModels ?? []), updatedAt: now },
      });
  }

  // ---------- Roteamento ----------

  // ---------- Anexos ----------

  async addAttachment(actor: Actor, row: AttachmentRow): Promise<void> {
    await this.db.insert(schema.attachments).values({ ...row, workspaceId: actor.workspaceId, userId: actor.userId, messageId: null, createdAt: Date.now() });
  }

  /** Liga os anexos à mensagem. Só os que são do usuário e ainda não foram usados. */
  async attachToMessage(actor: Actor, messageId: string, ids: string[]): Promise<AttachmentRow[]> {
    const linked: AttachmentRow[] = [];
    for (const id of ids) {
      const rows = await this.db
        .select({ id: schema.attachments.id, name: schema.attachments.name, kind: schema.attachments.kind, mime: schema.attachments.mime, ext: schema.attachments.ext, bytes: schema.attachments.bytes })
        .from(schema.attachments)
        .where(and(owned(schema.attachments, actor), eq(schema.attachments.id, id), isNull(schema.attachments.messageId)))
        .limit(1);
      const row = rows[0];
      if (!row) continue;
      await this.db.update(schema.attachments).set({ messageId }).where(and(owned(schema.attachments, actor), eq(schema.attachments.id, id)));
      linked.push(row);
    }
    return linked;
  }

  async getAttachment(actor: Actor, id: string): Promise<AttachmentRow | null> {
    const rows = await this.db
      .select({ id: schema.attachments.id, name: schema.attachments.name, kind: schema.attachments.kind, mime: schema.attachments.mime, ext: schema.attachments.ext, bytes: schema.attachments.bytes })
      .from(schema.attachments)
      .where(and(owned(schema.attachments, actor), eq(schema.attachments.id, id)))
      .limit(1);
    return rows[0] ?? null;
  }

  /** Anexos que nunca foram usados numa mensagem e já passaram do prazo. */
  async staleAttachments(actor: Actor, before: number): Promise<AttachmentRow[]> {
    return this.db
      .select({ id: schema.attachments.id, name: schema.attachments.name, kind: schema.attachments.kind, mime: schema.attachments.mime, ext: schema.attachments.ext, bytes: schema.attachments.bytes })
      .from(schema.attachments)
      .where(and(owned(schema.attachments, actor), isNull(schema.attachments.messageId), sql`${schema.attachments.createdAt} < ${before}`));
  }

  async deleteAttachment(actor: Actor, id: string): Promise<void> {
    await this.db.delete(schema.attachments).where(and(owned(schema.attachments, actor), eq(schema.attachments.id, id)));
  }

  // ---------- Memória ----------

  async addPendingMemory(actor: Actor, projectPath: string, kind: 'remember' | 'forget', text: string): Promise<void> {
    await this.db.insert(schema.memoryPending).values({
      id: randomUUID(),
      workspaceId: actor.workspaceId,
      userId: actor.userId,
      projectPath,
      kind,
      text,
      createdAt: Date.now(),
    });
  }

  async listPendingMemory(actor: Actor, projectPath: string): Promise<PendingMemory[]> {
    return this.db
      .select({ id: schema.memoryPending.id, kind: schema.memoryPending.kind, text: schema.memoryPending.text, createdAt: schema.memoryPending.createdAt })
      .from(schema.memoryPending)
      .where(and(owned(schema.memoryPending, actor), eq(schema.memoryPending.projectPath, projectPath)))
      .orderBy(asc(schema.memoryPending.createdAt));
  }

  async clearPendingMemory(actor: Actor, ids: string[]): Promise<void> {
    for (const id of ids) {
      await this.db.delete(schema.memoryPending).where(and(owned(schema.memoryPending, actor), eq(schema.memoryPending.id, id)));
    }
  }

  // ---------- Medidas ----------

  async recordMetrics(actor: Actor, row: ResponseMetrics): Promise<void> {
    await this.db
      .insert(schema.responseMetrics)
      .values({ ...row, projectId: row.projectId ?? null, workspaceId: actor.workspaceId, userId: actor.userId, createdAt: Date.now() })
      .onConflictDoNothing();
  }

  /** A pessoa pediu "Gerar de novo": a resposta anterior não serviu. */
  async markRegenerated(actor: Actor, messageId: string): Promise<void> {
    await this.db
      .update(schema.responseMetrics)
      .set({ regenerated: true })
      .where(and(owned(schema.responseMetrics, actor), eq(schema.responseMetrics.messageId, messageId)));
  }

  /** Respostas do Inteligente desde `since`, separadas em com memória e sem memória. */
  async metricsSummary(
    actor: Actor,
    since: number,
    projectId?: string,
  ): Promise<{ withMemory: MetricsGroup; withoutMemory: MetricsGroup }> {
    const rows = await this.db
      .select({
        memoryChars: schema.responseMetrics.memoryChars,
        inputChars: schema.responseMetrics.inputChars,
        projectReads: schema.responseMetrics.projectReads,
        pieces: schema.responseMetrics.pieces,
        piecePromptChars: schema.responseMetrics.piecePromptChars,
        regenerated: schema.responseMetrics.regenerated,
      })
      .from(schema.responseMetrics)
      .where(
        and(
          owned(schema.responseMetrics, actor),
          eq(schema.responseMetrics.tier, 'smart'),
          sql`${schema.responseMetrics.createdAt} >= ${since}`,
          projectId ? eq(schema.responseMetrics.projectId, projectId) : undefined,
        ),
      );
    const group = (list: typeof rows): MetricsGroup => {
      const n = list.length;
      const avg = (pick: (r: (typeof rows)[number]) => number, of = list) =>
        of.length === 0 ? 0 : Math.round((of.reduce((sum, r) => sum + pick(r), 0) / of.length) * 10) / 10;
      const team = list.filter((r) => r.pieces > 0);
      return {
        responses: n,
        avgProjectReads: avg((r) => r.projectReads),
        avgInputChars: avg((r) => r.inputChars),
        avgMemoryChars: avg((r) => r.memoryChars),
        avgPiecePromptChars: avg((r) => r.piecePromptChars, team),
        teamResponses: team.length,
        regenerateRate: n === 0 ? 0 : Math.round((list.filter((r) => r.regenerated).length / n) * 1000) / 1000,
      };
    };
    return { withMemory: group(rows.filter((r) => r.memoryChars > 0)), withoutMemory: group(rows.filter((r) => r.memoryChars === 0)) };
  }

  // ---------- Projetos ----------

  private projectColumns() {
    const p = schema.projects;
    return {
      id: p.id,
      name: p.name,
      path: p.path,
      origin: p.origin,
      checkCommand: p.checkCommand,
      autoCheck: p.autoCheck,
      autoApply: p.autoApply,
      createdAt: p.createdAt,
      openedAt: p.openedAt,
      // Nome da tabela por extenso: dentro da subconsulta, uma coluna sem tabela seria a da subconsulta.
      waiting: sql<number>`(select count(*) from operations o where o.project_id = projects.id and o.status = 'aguardando')`,
      sessions: sql<number>`(select count(*) from conversations c where c.project_id = projects.id)`,
    };
  }

  private static project(row: Omit<Project, 'waiting' | 'sessions'> & { waiting: unknown; sessions: unknown }): Project {
    return { ...row, origin: row.origin as ProjectOrigin, waiting: Number(row.waiting), sessions: Number(row.sessions) };
  }

  /** Os projetos, do usado por último para o mais antigo. */
  async listProjects(actor: Actor): Promise<Project[]> {
    const rows = await this.db
      .select(this.projectColumns())
      .from(schema.projects)
      .where(owned(schema.projects, actor))
      .orderBy(desc(schema.projects.openedAt));
    return rows.map(Store.project);
  }

  async getProject(actor: Actor, id: string): Promise<Project | null> {
    const rows = await this.db
      .select(this.projectColumns())
      .from(schema.projects)
      .where(and(owned(schema.projects, actor), eq(schema.projects.id, id)))
      .limit(1);
    return rows[0] ? Store.project(rows[0]) : null;
  }

  async findProjectByPath(actor: Actor, path: string): Promise<Project | null> {
    const rows = await this.db
      .select({ id: schema.projects.id })
      .from(schema.projects)
      .where(and(owned(schema.projects, actor), eq(schema.projects.path, path)))
      .limit(1);
    return rows[0] ? this.getProject(actor, rows[0].id) : null;
  }

  /** Cadastra a pasta como projeto. A mesma pasta duas vezes devolve o projeto que já existe. */
  async createProject(actor: Actor, input: { name: string; path: string; origin: ProjectOrigin }): Promise<Project> {
    const existing = await this.findProjectByPath(actor, input.path);
    if (existing) {
      await this.touchProject(actor, existing.id);
      return (await this.getProject(actor, existing.id))!;
    }
    const now = Date.now();
    const id = randomUUID();
    await this.db.insert(schema.projects).values({
      id,
      workspaceId: actor.workspaceId,
      userId: actor.userId,
      name: input.name,
      path: input.path,
      origin: input.origin,
      createdAt: now,
      updatedAt: now,
      openedAt: now,
    });
    return (await this.getProject(actor, id))!;
  }

  async updateProject(
    actor: Actor,
    id: string,
    patch: { name?: string; checkCommand?: string | null; autoCheck?: boolean; autoApply?: boolean },
  ): Promise<void> {
    const set: Partial<typeof schema.projects.$inferInsert> = { updatedAt: Date.now() };
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.checkCommand !== undefined) set.checkCommand = patch.checkCommand;
    if (patch.autoCheck !== undefined) set.autoCheck = patch.autoCheck;
    if (patch.autoApply !== undefined) set.autoApply = patch.autoApply;
    await this.db.update(schema.projects).set(set).where(and(owned(schema.projects, actor), eq(schema.projects.id, id)));
  }

  /** O projeto foi usado agora: sobe na lista. */
  async touchProject(actor: Actor, id: string): Promise<void> {
    await this.db
      .update(schema.projects)
      .set({ openedAt: Date.now() })
      .where(and(owned(schema.projects, actor), eq(schema.projects.id, id)));
  }

  /** Tira o projeto do forge. A pasta não é tocada; as sessões viram conversas soltas. */
  async deleteProject(actor: Actor, id: string): Promise<void> {
    await this.db
      .update(schema.conversations)
      .set({ projectId: null })
      .where(and(owned(schema.conversations, actor), eq(schema.conversations.projectId, id)));
    await this.db.delete(schema.projects).where(and(owned(schema.projects, actor), eq(schema.projects.id, id)));
  }

  /**
   * Antes dos projetos, havia um único "projeto ativo". Na primeira abertura depois da
   * mudança, ele vira um projeto de verdade e leva junto as conversas que já existiam.
   */
  async adoptLegacyProject(actor: Actor): Promise<void> {
    const legacy = await this.db
      .select({ path: schema.projectSettings.path, checkCommand: schema.projectSettings.checkCommand })
      .from(schema.projectSettings)
      .where(owned(schema.projectSettings, actor))
      .limit(1);
    const row = legacy[0];
    if (!row) return;
    const project = await this.createProject(actor, { name: basename(row.path) || row.path, path: row.path, origin: 'pasta' });
    if (row.checkCommand) await this.updateProject(actor, project.id, { checkCommand: row.checkCommand });
    await this.db
      .update(schema.conversations)
      .set({ projectId: project.id })
      .where(and(owned(schema.conversations, actor), isNull(schema.conversations.projectId)));
    await this.db.delete(schema.projectSettings).where(owned(schema.projectSettings, actor));
  }

  // ---------- Histórico do projeto ----------

  private operationColumns() {
    const o = schema.operations;
    return {
      id: o.id,
      projectId: o.projectId,
      conversationId: o.conversationId,
      kind: o.kind,
      title: o.title,
      branch: o.branch,
      files: o.files,
      check: o.check,
      status: o.status,
      target: o.target,
      note: o.note,
      smartCalls: o.smartCalls,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
      base: o.base,
      tip: o.tip,
      mergeCommit: o.mergeCommit,
      revertCommit: o.revertCommit,
    };
  }

  async addOperation(
    actor: Actor,
    input: {
      projectId: string;
      conversationId?: string | null;
      kind: OperationKind;
      title: string;
      branch: string;
      base: string | null;
      tip: string | null;
      files: number;
      check?: 'passou' | 'falhou' | null;
      note?: string | null;
      smartCalls?: number;
      createdAt?: number;
    },
  ): Promise<OperationRow> {
    const now = Date.now();
    const id = randomUUID();
    await this.db.insert(schema.operations).values({
      id,
      workspaceId: actor.workspaceId,
      userId: actor.userId,
      projectId: input.projectId,
      conversationId: input.conversationId ?? null,
      kind: input.kind,
      title: input.title,
      branch: input.branch,
      base: input.base,
      tip: input.tip,
      files: input.files,
      check: input.check ?? null,
      status: 'aguardando',
      note: input.note ?? null,
      smartCalls: input.smartCalls ?? 0,
      createdAt: input.createdAt ?? now,
      updatedAt: now,
    });
    return (await this.getOperation(actor, id))!;
  }

  async listOperations(actor: Actor, projectId: string): Promise<OperationRow[]> {
    const rows = await this.db
      .select(this.operationColumns())
      .from(schema.operations)
      .where(and(owned(schema.operations, actor), eq(schema.operations.projectId, projectId)))
      .orderBy(desc(schema.operations.createdAt));
    return rows as OperationRow[];
  }

  async getOperation(actor: Actor, id: string): Promise<OperationRow | null> {
    const rows = await this.db
      .select(this.operationColumns())
      .from(schema.operations)
      .where(and(owned(schema.operations, actor), eq(schema.operations.id, id)))
      .limit(1);
    return (rows[0] as OperationRow | undefined) ?? null;
  }

  async updateOperation(
    actor: Actor,
    id: string,
    patch: {
      status?: OperationStatus;
      tip?: string | null;
      target?: string | null;
      mergeCommit?: string | null;
      revertCommit?: string | null;
      note?: string | null;
      files?: number;
      check?: 'passou' | 'falhou' | null;
      smartCalls?: number;
    },
  ): Promise<void> {
    await this.db
      .update(schema.operations)
      .set({ ...patch, updatedAt: Date.now() })
      .where(and(owned(schema.operations, actor), eq(schema.operations.id, id)));
  }

  async getRouting(actor: Actor): Promise<RoutingSettings> {
    const rows = await this.db
      .select({
        fast: schema.routingSettings.fastProvider,
        smart: schema.routingSettings.smartProvider,
        frontend: schema.routingSettings.frontendProvider,
        auto: schema.routingSettings.auto,
        workers: schema.routingSettings.workers,
      })
      .from(schema.routingSettings)
      .where(owned(schema.routingSettings, actor))
      .limit(1);
    const row = rows[0];
    return {
      fast: (row?.fast as ProviderId | null) ?? null,
      smart: (row?.smart as ProviderId | null) ?? null,
      frontend: (row?.frontend as ProviderId | null) ?? null,
      auto: row?.auto ?? true,
      workers: row?.workers ?? 3,
    };
  }

  async saveRouting(actor: Actor, routing: RoutingSettings): Promise<void> {
    const now = Date.now();
    const values = {
      fastProvider: routing.fast,
      smartProvider: routing.smart,
      frontendProvider: routing.frontend,
      auto: routing.auto,
      workers: routing.workers,
      updatedAt: now,
    };
    await this.db
      .insert(schema.routingSettings)
      .values({ workspaceId: actor.workspaceId, userId: actor.userId, ...values })
      .onConflictDoUpdate({ target: [schema.routingSettings.workspaceId, schema.routingSettings.userId], set: values });
  }

  // ---------- Avaliação dos modelos ----------

  async saveHealth(actor: Actor, provider: ProviderId, health: ModelHealth): Promise<void> {
    const values = { ...health, provider };
    await this.db
      .insert(schema.providerHealth)
      .values({ workspaceId: actor.workspaceId, userId: actor.userId, ...values })
      .onConflictDoUpdate({
        target: [schema.providerHealth.workspaceId, schema.providerHealth.userId, schema.providerHealth.provider],
        set: values,
      });
  }

  async listHealth(actor: Actor): Promise<Map<ProviderId, ModelHealth>> {
    const rows = await this.db.select().from(schema.providerHealth).where(owned(schema.providerHealth, actor));
    return new Map(
      rows.map((r) => [
        r.provider as ProviderId,
        { model: r.model, ok: r.ok, latencyMs: r.latencyMs, error: r.error, fatal: r.fatal, checkedAt: r.checkedAt },
      ]),
    );
  }

  async recordUsage(
    actor: Actor,
    usage: { provider: ProviderId; model: string; tier: Tier; outcome: 'answered' | 'failed' | 'escalated' | 'redone'; firstTokenMs?: number | null },
  ): Promise<void> {
    await this.db.insert(schema.modelUsage).values({
      workspaceId: actor.workspaceId,
      userId: actor.userId,
      provider: usage.provider,
      model: usage.model,
      tier: usage.tier,
      outcome: usage.outcome,
      firstTokenMs: usage.firstTokenMs ?? null,
    });
  }

  /** Estatísticas por provedor, considerando só o modelo configurado agora (chave `provider:model`). */
  async usageStats(actor: Actor): Promise<Map<string, ModelStats>> {
    const u = schema.modelUsage;
    const rows = await this.db
      .select({
        provider: u.provider,
        model: u.model,
        answers: sql<number>`sum(case when ${u.outcome} = 'answered' then 1 else 0 end)`,
        failures: sql<number>`sum(case when ${u.outcome} = 'failed' then 1 else 0 end)`,
        escalations: sql<number>`sum(case when ${u.outcome} = 'escalated' then 1 else 0 end)`,
        redone: sql<number>`sum(case when ${u.outcome} = 'redone' then 1 else 0 end)`,
        avgFirstTokenMs: sql<number | null>`avg(${u.firstTokenMs})`,
      })
      .from(u)
      .where(owned(u, actor))
      .groupBy(u.provider, u.model);
    return new Map(
      rows.map((r) => [
        `${r.provider}:${r.model}`,
        {
          answers: Number(r.answers),
          failures: Number(r.failures),
          escalations: Number(r.escalations),
          redone: Number(r.redone),
          avgFirstTokenMs: r.avgFirstTokenMs === null ? null : Math.round(Number(r.avgFirstTokenMs)),
        },
      ]),
    );
  }
}

function owned(table: { workspaceId: SQLiteColumn; userId: SQLiteColumn }, actor: Actor) {
  return and(eq(table.workspaceId, actor.workspaceId), eq(table.userId, actor.userId));
}
