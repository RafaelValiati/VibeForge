import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient, type Client } from '@libsql/client';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { ChatMessage, Conversation, MessageRole, ModelHealth, ModelStats, ProviderId, RoutingSettings, Tier } from '@vibeforge/shared';
import * as schema from './schema.js';

export { schema };

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/** Quem está agindo. Hoje sempre o usuário local; no futuro, uma conta autenticada. */
export interface Actor {
  workspaceId: string;
  userId: string;
}

export const LOCAL_ACTOR: Actor = { workspaceId: 'local', userId: 'local' };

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

  async getConversation(actor: Actor, id: string): Promise<Conversation | undefined> {
    const rows = await this.db
      .select(conversationColumns)
      .from(schema.conversations)
      .where(and(owned(schema.conversations, actor), eq(schema.conversations.id, id)))
      .limit(1);
    return rows[0];
  }

  async createConversation(actor: Actor, title = 'Nova conversa'): Promise<Conversation> {
    const now = Date.now();
    const row = { id: randomUUID(), title, createdAt: now, updatedAt: now };
    await this.db
      .insert(schema.conversations)
      .values({ ...row, workspaceId: actor.workspaceId, userId: actor.userId });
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
    return rows as ChatMessage[];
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
    };
    await this.db.batch([
      this.db
        .insert(schema.messages)
        .values({ ...message, workspaceId: actor.workspaceId, userId: actor.userId }),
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

  // ---------- Projeto ----------

  async getProjectPath(actor: Actor): Promise<string | null> {
    return (await this.getProject(actor))?.path ?? null;
  }

  async getProject(actor: Actor): Promise<{ path: string; checkCommand: string | null } | null> {
    const rows = await this.db
      .select({ path: schema.projectSettings.path, checkCommand: schema.projectSettings.checkCommand })
      .from(schema.projectSettings)
      .where(owned(schema.projectSettings, actor))
      .limit(1);
    return rows[0] ?? null;
  }

  /** Liga (com um comando) ou desliga (null) a verificação do projeto ativo. */
  async saveCheckCommand(actor: Actor, command: string | null): Promise<void> {
    await this.db
      .update(schema.projectSettings)
      .set({ checkCommand: command, updatedAt: Date.now() })
      .where(owned(schema.projectSettings, actor));
  }

  async saveProjectPath(actor: Actor, path: string | null): Promise<void> {
    if (path === null) {
      await this.db.delete(schema.projectSettings).where(owned(schema.projectSettings, actor));
      return;
    }
    const now = Date.now();
    // Outra pasta desliga a verificação: o comando era do projeto anterior.
    const same = (await this.getProject(actor))?.path === path;
    await this.db
      .insert(schema.projectSettings)
      .values({ workspaceId: actor.workspaceId, userId: actor.userId, path, updatedAt: now })
      .onConflictDoUpdate({
        target: [schema.projectSettings.workspaceId, schema.projectSettings.userId],
        set: same ? { updatedAt: now } : { path, checkCommand: null, updatedAt: now },
      });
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
