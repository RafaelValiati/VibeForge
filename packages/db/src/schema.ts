import { sql } from 'drizzle-orm';
import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

// Toda tabela de dados do usuário carrega workspace_id e user_id desde o início,
// para que uma futura versão com várias contas não exija reescrever o esquema.

const createdAt = () =>
  integer('created_at', { mode: 'number' }).notNull().default(sql`(unixepoch('subsec') * 1000)`);

export const workspaces = sqliteTable('workspaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id),
  displayName: text('display_name').notNull(),
  createdAt: createdAt(),
});

export const conversations = sqliteTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    title: text('title').notNull(),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [index('conversations_by_user').on(t.workspaceId, t.userId, t.updatedAt)],
);

export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['user', 'assistant'] }).notNull(),
    content: text('content').notNull(),
    provider: text('provider'),
    model: text('model'),
    tier: text('tier', { enum: ['fast', 'smart', 'frontend'] }),
    routeReason: text('route_reason'),
    createdAt: createdAt(),
  },
  (t) => [index('messages_by_conversation').on(t.conversationId, t.createdAt)],
);

/** Configuração de cada provedor por usuário. A chave de API NÃO fica aqui: vai para o cofre do sistema. */
export const providerSettings = sqliteTable(
  'provider_settings',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    provider: text('provider').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
    /** O modelo principal: é ele que responde quando não há motivo para trocar. */
    model: text('model').notNull(),
    /** Os outros modelos liberados nesta IA, em JSON. O orquestrador troca entre eles por tarefa. */
    extraModels: text('extra_models').notNull().default('[]'),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId, t.provider] })],
);

/** Qual provedor responde em cada nível (rápido e inteligente), por usuário. */
export const routingSettings = sqliteTable(
  'routing_settings',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    fastProvider: text('fast_provider'),
    smartProvider: text('smart_provider'),
    frontendProvider: text('frontend_provider'),
    /** Verdadeiro: o time é remontado automaticamente quando as IAs mudam. */
    auto: integer('auto', { mode: 'boolean' }).notNull().default(true),
    /** Quantas IAs executam pedaços ao mesmo tempo. */
    workers: integer('workers').notNull().default(3),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);

/** Resultado do último teste rápido de cada provedor (chave e modelo funcionando, tempo de resposta). */
export const providerHealth = sqliteTable(
  'provider_health',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    ok: integer('ok', { mode: 'boolean' }).notNull(),
    /** Falha definitiva (chave ou modelo errados), que tira a IA do time. */
    fatal: integer('fatal', { mode: 'boolean' }).notNull().default(false),
    latencyMs: integer('latency_ms').notNull(),
    error: text('error'),
    checkedAt: integer('checked_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId, t.provider] })],
);

/** Histórico de uso de cada modelo: base para o time se ajustar sozinho. Não guarda conteúdo de mensagens. */
export const modelUsage = sqliteTable(
  'model_usage',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    tier: text('tier').notNull(),
    outcome: text('outcome', { enum: ['answered', 'failed', 'escalated', 'redone'] }).notNull(),
    firstTokenMs: integer('first_token_ms'),
    createdAt: createdAt(),
  },
  (t) => [index('usage_by_model').on(t.workspaceId, t.userId, t.provider, t.model)],
);

/** A pasta do projeto em que a equipe trabalha. Um projeto ativo por usuário. */
export const projectSettings = sqliteTable(
  'project_settings',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    path: text('path').notNull(),
    /** Comando que confere o trabalho da equipe antes da revisão. Null: verificação desligada. */
    checkCommand: text('check_command'),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);
