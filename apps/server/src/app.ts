import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { CooldownTracker, buildPlan, decideRoute, isSmallTalk, runRoutedChat, type RoutingPlan } from '@vibeforge/core';
import type { LanguageModel } from 'ai';
import { LOCAL_ACTOR, type Store } from '@vibeforge/db';
import {
  createLanguageModel,
  describeProviderError,
  streamChat,
  type ModelConfig,
  type SecretStore,
} from '@vibeforge/providers';
import {
  PROVIDER_IDS,
  PROVIDER_INFO,
  TOKEN_HEADER,
  createConversationSchema,
  providerIdSchema,
  providerSettingsSchema,
  regenerateSchema,
  routingSettingsSchema,
  sendMessageSchema,
  type ChatMessage,
  type ChatStreamEvent,
  type ProviderId,
  type ProviderStatus,
  type RoutingMode,
  type RoutingSettings,
  type SettingsSnapshot,
} from '@vibeforge/shared';
import { CONTENT_SECURITY_POLICY, allowedHosts, tokensMatch } from './security.js';

export const SYSTEM_PROMPT = `Você é o VibeForge, um parceiro de projeto para pessoas que constroem software conversando com IA.
Fale em português do Brasil, de forma simples e direta. Explique decisões técnicas sem jargão desnecessário.
Antes de propor algo grande, faça perguntas curtas para entender o objetivo. Seja honesto sobre riscos e limitações.`;

const HISTORY_LIMIT = 40;
const TOKEN_PLACEHOLDER = '__VIBEFORGE_TOKEN__';

export interface AppOptions {
  store: Store;
  secrets: SecretStore;
  token: string;
  port: number;
  /** Pasta com a interface compilada. Ausente = só API (modo desenvolvimento). */
  webDist?: string;
  /** Permite trocar a criação do modelo nos testes. */
  modelFactory?: (config: ModelConfig) => LanguageModel;
  logger?: boolean;
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const { store, secrets, token } = options;
  const makeModel = options.modelFactory ?? createLanguageModel;
  const hosts = allowedHosts(options.port);
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 256 * 1024 });
  const cooldowns = new CooldownTracker();

  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', 'no-store');
    if (!hosts.has(request.headers.host ?? '')) {
      return reply.code(403).send({ error: 'Host não permitido.' });
    }
    if (request.url.startsWith('/api/')) {
      const received = request.headers[TOKEN_HEADER];
      if (!tokensMatch(token, typeof received === 'string' ? received : undefined)) {
        return reply.code(401).send({ error: 'Token ausente ou inválido.' });
      }
    }
  });

  app.setErrorHandler((error, _request, reply) => {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(error);
    reply.code(status).send({ error: status >= 500 ? 'Erro interno.' : 'Requisição inválida.' });
  });

  // ---------- Saúde ----------

  app.get('/api/health', async () => ({ ok: true, version: '0.1.0' }));

  // ---------- Provedores e roteamento ----------

  async function providerStatuses(): Promise<ProviderStatus[]> {
    const rows = await store.listProviderSettings(LOCAL_ACTOR);
    return Promise.all(
      PROVIDER_IDS.map(async (id) => {
        const row = rows.find((r) => r.provider === id);
        const enabled = row?.enabled ?? false;
        const hasKey = Boolean(await secrets.get(id).catch(() => null));
        return { id, ...PROVIDER_INFO[id], enabled, model: row?.model ?? null, hasKey, ready: enabled && hasKey };
      }),
    );
  }

  /** Remove do roteamento provedores que deixaram de estar prontos e preenche níveis vazios automaticamente. */
  async function settingsSnapshot(): Promise<SettingsSnapshot> {
    const providers = await providerStatuses();
    const ready = providers.filter((p) => p.ready);
    const current = await store.getRouting(LOCAL_ACTOR);
    const isReady = (id: ProviderId | null) => (id && ready.some((p) => p.id === id) ? id : null);
    const routing: RoutingSettings = { fast: isReady(current.fast), smart: isReady(current.smart) };
    if (!routing.fast) routing.fast = ready.find((p) => !p.paid && p.id !== routing.smart)?.id ?? null;
    if (!routing.smart) routing.smart = ready.find((p) => p.paid && p.id !== routing.fast)?.id ?? null;
    if (routing.fast !== current.fast || routing.smart !== current.smart) await store.saveRouting(LOCAL_ACTOR, routing);
    return { providers, routing };
  }

  app.get('/api/settings', async () => settingsSnapshot());

  app.put<{ Params: { id: string } }>('/api/providers/:id', async (request, reply) => {
    const id = providerIdSchema.safeParse(request.params.id);
    const body = providerSettingsSchema.safeParse(request.body);
    if (!id.success || !body.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    const { apiKey, enabled, model, paidAcknowledged } = body.data;
    if (enabled && PROVIDER_INFO[id.data].paid && paidAcknowledged !== true) {
      return reply.code(400).send({
        error: `${PROVIDER_INFO[id.data].label} é cobrado por uso. Confirme que entende a cobrança antes de ativar.`,
      });
    }
    try {
      if (apiKey === '') await secrets.delete(id.data);
      else if (apiKey) await secrets.set(id.data, apiKey);
    } catch {
      return reply.code(500).send({ error: 'Não foi possível acessar o cofre de senhas do sistema.' });
    }
    await store.saveProviderSettings(LOCAL_ACTOR, { provider: id.data, enabled, model });
    return settingsSnapshot();
  });

  app.put('/api/routing', async (request, reply) => {
    const body = routingSettingsSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    const ready = (await providerStatuses()).filter((p) => p.ready).map((p) => p.id);
    const { fast, smart } = body.data;
    if ((fast && !ready.includes(fast)) || (smart && !ready.includes(smart))) {
      return reply.code(400).send({ error: 'Escolha só IAs conectadas e ativas.' });
    }
    if (fast && fast === smart) return reply.code(400).send({ error: 'Use IAs diferentes para o rápido e o inteligente.' });
    await store.saveRouting(LOCAL_ACTOR, { fast, smart });
    return settingsSnapshot();
  });

  // ---------- Conversas ----------

  app.get('/api/conversations', async () => store.listConversations(LOCAL_ACTOR));

  app.post('/api/conversations', async (request, reply) => {
    const body = createConversationSchema.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    return reply.code(201).send(await store.createConversation(LOCAL_ACTOR, body.data.title || undefined));
  });

  app.get<{ Params: { id: string } }>('/api/conversations/:id/messages', async (request, reply) => {
    if (!(await store.getConversation(LOCAL_ACTOR, request.params.id))) {
      return reply.code(404).send({ error: 'Conversa não encontrada.' });
    }
    return store.listMessages(LOCAL_ACTOR, request.params.id);
  });

  /** Monta o plano de tentativas com as chaves atuais. Null quando não há nenhuma IA pronta. */
  async function currentPlan() {
    const { providers, routing } = await settingsSnapshot();
    const rows = providers.filter((p) => p.ready && p.model);
    const plan = buildPlan(
      routing,
      rows.map((p) => ({ id: p.id, model: p.model!, label: p.label, paid: p.paid })),
    );
    return plan.available.fast || plan.available.smart ? plan : null;
  }

  /**
   * Gera a resposta da IA para o histórico dado e transmite tudo como Server-Sent Events.
   * Usado tanto para mensagens novas quanto para "gerar de novo".
   */
  async function respond(
    request: FastifyRequest,
    reply: FastifyReply,
    args: {
      conversationId: string;
      history: ChatMessage[];
      question: string;
      mode: RoutingMode;
      plan: RoutingPlan;
      userMessage: ChatMessage | null;
      replacedMessageId: string | null;
    },
  ) {
    const abort = new AbortController();
    // Se o usuário clicar em parar (ou fechar a aba), a conexão cai e a chamada ao modelo é cancelada.
    reply.raw.on('close', () => {
      if (!reply.raw.writableFinished) abort.abort();
    });
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Content-Type-Options': 'nosniff',
    });
    const send = (event: ChatStreamEvent) => reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);

    const assistantMessageId = randomUUID();
    send({ type: 'start', userMessage: args.userMessage, assistantMessageId, replacedMessageId: args.replacedMessageId });

    const previousAnswer = [...args.history].reverse().find((m) => m.role === 'assistant');
    const decision = decideRoute({
      text: args.question,
      mode: args.mode,
      available: args.plan.available,
      previous: previousAnswer ? { tier: previousAnswer.tier, createdAt: previousAnswer.createdAt } : null,
    });
    const turns = args.history.slice(-HISTORY_LIMIT).map((m) => ({ role: m.role, content: m.content }));

    try {
      const run = runRoutedChat({
        decision,
        plan: args.plan,
        systemPrompt: SYSTEM_PROMPT,
        signal: abort.signal,
        cooldowns,
        describeError: describeProviderError,
        stream: async function* (candidate, req) {
          const apiKey = await secrets.get(candidate.provider);
          if (!apiKey) throw Object.assign(new Error('sem chave'), { statusCode: 401 });
          const model = makeModel({ provider: candidate.provider, model: candidate.model, apiKey });
          yield* streamChat({ model, system: req.system, history: turns, abortSignal: req.signal });
        },
      });
      let step = await run.next();
      while (!step.done) {
        const event = step.value;
        if (event.type === 'route') {
          send({ type: 'route', tier: event.candidate.tier, provider: event.candidate.provider, model: event.candidate.model, reason: event.reason });
        } else {
          send(event);
        }
        step = await run.next();
      }
      const { text, candidate, reason } = step.value;
      if (args.replacedMessageId) await store.deleteMessage(LOCAL_ACTOR, args.conversationId, args.replacedMessageId);
      const message = await store.addMessage(LOCAL_ACTOR, {
        id: assistantMessageId,
        conversationId: args.conversationId,
        role: 'assistant',
        content: text,
        provider: candidate.provider,
        model: candidate.model,
        tier: candidate.tier,
        routeReason: reason,
      });
      send({ type: 'done', message });
    } catch (error) {
      app.log.warn('falha ao obter resposta dos provedores');
      if (!abort.signal.aborted) send({ type: 'error', message: describeProviderError(error) });
    } finally {
      reply.raw.end();
    }
  }

  /** Envia uma mensagem e transmite a resposta. */
  app.post<{ Params: { id: string } }>('/api/conversations/:id/messages', async (request, reply) => {
    const conversation = await store.getConversation(LOCAL_ACTOR, request.params.id);
    if (!conversation) return reply.code(404).send({ error: 'Conversa não encontrada.' });
    const body = sendMessageSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Mensagem vazia ou longa demais.' });
    const plan = await currentPlan();
    if (!plan) return reply.code(409).send({ error: 'Nenhuma IA conectada. Abra as configurações e conecte um provedor.' });

    const userMessage = await store.addMessage(LOCAL_ACTOR, {
      conversationId: conversation.id,
      role: 'user',
      content: body.data.content,
    });
    // O título vem da primeira mensagem com conteúdo, não de um "oi".
    if (conversation.title === 'Nova conversa' && !isSmallTalk(body.data.content)) {
      await store.renameConversation(LOCAL_ACTOR, conversation.id, titleFrom(body.data.content));
    }
    const history = await store.listMessages(LOCAL_ACTOR, conversation.id);
    await respond(request, reply, {
      conversationId: conversation.id,
      history,
      question: body.data.content,
      mode: body.data.mode,
      plan,
      userMessage,
      replacedMessageId: null,
    });
  });

  /** Gera de novo a última resposta, por padrão com o modelo inteligente. A anterior só some se a nova der certo. */
  app.post<{ Params: { id: string } }>('/api/conversations/:id/regenerate', async (request, reply) => {
    const conversation = await store.getConversation(LOCAL_ACTOR, request.params.id);
    if (!conversation) return reply.code(404).send({ error: 'Conversa não encontrada.' });
    const body = regenerateSchema.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    const plan = await currentPlan();
    if (!plan) return reply.code(409).send({ error: 'Nenhuma IA conectada. Abra as configurações e conecte um provedor.' });

    const messages = await store.listMessages(LOCAL_ACTOR, conversation.id);
    const last = messages.at(-1);
    const question = messages.at(-2);
    if (last?.role !== 'assistant' || question?.role !== 'user') {
      return reply.code(409).send({ error: 'Não há resposta para gerar de novo.' });
    }
    await respond(request, reply, {
      conversationId: conversation.id,
      history: messages.slice(0, -1),
      question: question.content,
      mode: body.data.mode,
      plan,
      userMessage: null,
      replacedMessageId: last.id,
    });
  });

  // ---------- Interface ----------

  const webDist = options.webDist;
  if (webDist && existsSync(join(webDist, 'index.html'))) {
    const indexHtml = readFileSync(join(webDist, 'index.html'), 'utf8').replace(TOKEN_PLACEHOLDER, token);
    await app.register(fastifyStatic, { root: webDist, index: false, wildcard: false, cacheControl: false });
    const sendIndex = (_req: unknown, reply: import('fastify').FastifyReply) =>
      reply.header('Content-Security-Policy', CONTENT_SECURITY_POLICY).type('text/html; charset=utf-8').send(indexHtml);
    app.get('/', sendIndex);
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/')) return sendIndex(request, reply);
      return reply.code(404).send({ error: 'Não encontrado.' });
    });
  }

  return app;
}

function titleFrom(content: string): string {
  const line = content.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 57)}...` : line;
}
