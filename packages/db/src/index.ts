import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient, type Client } from '@libsql/client';
import { and, asc, desc, eq } from 'drizzle-orm';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { ChatMessage, Conversation, MessageRole, ProviderId } from '@vibeforge/shared';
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
  provider: ProviderId;
  enabled: boolean;
  model: string;
  active: boolean;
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
    },
  ): Promise<ChatMessage> {
    const message: ChatMessage = {
      id: input.id ?? randomUUID(),
      conversationId: input.conversationId,
      role: input.role,
      content: input.content,
      provider: input.provider ?? null,
      model: input.model ?? null,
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

  // ---------- Provedores ----------

  async listProviderSettings(actor: Actor): Promise<ProviderSettingsRow[]> {
    const rows = await this.db
      .select({
        provider: schema.providerSettings.provider,
        enabled: schema.providerSettings.enabled,
        model: schema.providerSettings.model,
        active: schema.providerSettings.active,
      })
      .from(schema.providerSettings)
      .where(owned(schema.providerSettings, actor));
    return rows as ProviderSettingsRow[];
  }

  /** Salva a configuração. Se `active` for verdadeiro, este passa a ser o único provedor ativo do usuário. */
  async saveProviderSettings(actor: Actor, row: ProviderSettingsRow): Promise<void> {
    const now = Date.now();
    const upsert = this.db
      .insert(schema.providerSettings)
      .values({ ...row, workspaceId: actor.workspaceId, userId: actor.userId, updatedAt: now })
      .onConflictDoUpdate({
        target: [
          schema.providerSettings.workspaceId,
          schema.providerSettings.userId,
          schema.providerSettings.provider,
        ],
        set: { enabled: row.enabled, model: row.model, active: row.active, updatedAt: now },
      });
    if (row.active) {
      await this.db.batch([
        this.db
          .update(schema.providerSettings)
          .set({ active: false, updatedAt: now })
          .where(owned(schema.providerSettings, actor)),
        upsert,
      ]);
    } else {
      await upsert;
    }
  }
}

function owned(table: { workspaceId: SQLiteColumn; userId: SQLiteColumn }, actor: Actor) {
  return and(eq(table.workspaceId, actor.workspaceId), eq(table.userId, actor.userId));
}
