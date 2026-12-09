import { sql } from 'drizzle-orm';
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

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

/**
 * Um projeto: uma pasta com git em que a equipe trabalha. Cada um tem as suas sessões,
 * a sua memória (no arquivo dentro da pasta), a sua verificação e o seu histórico.
 */
export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    name: text('name').notNull(),
    path: text('path').notNull(),
    /** Como o projeto chegou: pasta escolhida, cópia arrastada, clone do GitHub ou criado do zero. */
    origin: text('origin', { enum: ['pasta', 'copia', 'github', 'novo'] }).notNull().default('pasta'),
    /** Comando que confere o trabalho da equipe antes da revisão. Null: verificação desligada. */
    checkCommand: text('check_command'),
    /** Sem comando escolhido, usa sozinho uma checagem que só confere tipos (não executa o projeto). */
    autoCheck: integer('auto_check', { mode: 'boolean' }).notNull().default(true),
    /** Entrega que passa em tudo entra sozinha na branch do usuário (com desfazer). */
    autoApply: integer('auto_apply', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
    /** Última vez que uma sessão do projeto foi usada: ordena a lista. */
    openedAt: integer('opened_at', { mode: 'number' }).notNull(),
  },
  (t) => [uniqueIndex('projects_by_path').on(t.workspaceId, t.userId, t.path)],
);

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
    /** Null: conversa solta, sem projeto. */
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    index('conversations_by_user').on(t.workspaceId, t.userId, t.updatedAt),
    index('conversations_by_project').on(t.projectId, t.updatedAt),
  ],
);

/**
 * O que a equipe fez num projeto: cada entrega numa branch, e o que aconteceu com ela
 * depois (aplicada, desfeita, descartada). É o histórico que aparece na tela do projeto.
 */
export const operations = sqliteTable(
  'operations',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id').references(() => conversations.id, { onDelete: 'set null' }),
    /** entrega: trabalho da equipe; memoria: só a memória; antiga: branch do forge achada sem registro. */
    kind: text('kind', { enum: ['entrega', 'memoria', 'antiga'] }).notNull(),
    title: text('title').notNull(),
    branch: text('branch'),
    /** De onde a branch partiu e onde ela termina: é daqui que sai o "ver mudanças". */
    base: text('base'),
    tip: text('tip'),
    files: integer('files').notNull().default(0),
    check: text('check', { enum: ['passou', 'falhou'] }),
    status: text('status', { enum: ['aguardando', 'aplicada', 'desfeita', 'descartada'] }).notNull(),
    /** Branch do usuário em que a entrega foi aplicada, e os commits de aplicar e desfazer. */
    target: text('target'),
    mergeCommit: text('merge_commit'),
    revertCommit: text('revert_commit'),
    /** Uma frase sobre o que aconteceu por último, em linguagem simples. */
    note: text('note'),
    /** Quantas vezes o Claude (o Inteligente) foi chamado para esta entrega. */
    smartCalls: integer('smart_calls').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [index('operations_by_project').on(t.projectId, t.createdAt)],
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

/**
 * "Lembra que..." e "esquece..." ditos no chat, esperando a próxima entrega:
 * a memória só muda dentro de uma branch, nunca direto na pasta do usuário.
 */
export const memoryPending = sqliteTable(
  'memory_pending',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    /** Pasta do projeto: cada projeto tem a sua fila. */
    projectPath: text('project_path').notNull(),
    kind: text('kind', { enum: ['remember', 'forget'] }).notNull(),
    text: text('text').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('memory_pending_by_project').on(t.workspaceId, t.userId, t.projectPath)],
);

/** Medidas de cada resposta, para saber se a memória economiza de verdade (Etapa 0 do plano). */
export const responseMetrics = sqliteTable(
  'response_metrics',
  {
    messageId: text('message_id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    tier: text('tier', { enum: ['fast', 'smart', 'frontend'] }).notNull(),
    /** Caracteres de memória que foram junto com a mensagem (0: sem memória). */
    memoryChars: integer('memory_chars').notNull().default(0),
    /** Caracteres de instrução e histórico enviados ao modelo que respondeu. */
    inputChars: integer('input_chars').notNull().default(0),
    /** Arquivos que o Claude abriu ou procurou no projeto para responder. */
    projectReads: integer('project_reads').notNull().default(0),
    pieces: integer('pieces').notNull().default(0),
    /** Tamanho médio da instrução de cada pedaço, quando houve divisão. */
    piecePromptChars: integer('piece_prompt_chars').notNull().default(0),
    regenerated: integer('regenerated', { mode: 'boolean' }).notNull().default(false),
    /** Projeto da sessão, para cada projeto ter a sua conta. */
    projectId: text('project_id'),
    createdAt: createdAt(),
  },
  (t) => [index('response_metrics_by_time').on(t.workspaceId, t.userId, t.createdAt)],
);

/** Arquivos e imagens anexados no chat. O conteúdo fica em disco; aqui vai só a ficha. */
export const attachments = sqliteTable(
  'attachments',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    /** Null enquanto o anexo ainda não foi enviado em nenhuma mensagem. */
    messageId: text('message_id').references(() => messages.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['image', 'text'] }).notNull(),
    mime: text('mime').notNull(),
    ext: text('ext').notNull(),
    bytes: integer('bytes').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('attachments_by_message').on(t.messageId)],
);
