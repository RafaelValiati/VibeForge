import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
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
  sendMessageSchema,
  type ChatStreamEvent,
  type ProviderStatus,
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

  // ---------- Provedores ----------

  async function providerStatuses(): Promise<ProviderStatus[]> {
    const rows = await store.listProviderSettings(LOCAL_ACTOR);
    return Promise.all(
      PROVIDER_IDS.map(async (id) => {
        const row = rows.find((r) => r.provider === id);
        return {
          id,
          ...PROVIDER_INFO[id],
          enabled: row?.enabled ?? false,
          model: row?.model ?? null,
          active: row?.active ?? false,
          hasKey: Boolean(await secrets.get(id).catch(() => null)),
        };
      }),
    );
  }

  app.get('/api/providers', async () => providerStatuses());

  app.put<{ Params: { id: string } }>('/api/providers/:id', async (request, reply) => {
    const id = providerIdSchema.safeParse(request.params.id);
    const body = providerSettingsSchema.safeParse(request.body);
    if (!id.success || !body.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    const { apiKey, enabled, model, active, paidAcknowledged } = body.data;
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
    await store.saveProviderSettings(LOCAL_ACTOR, {
      provider: id.data,
      enabled,
      model,
      active: Boolean(active && enabled),
    });
    return providerStatuses();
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

  /** Envia uma mensagem e transmite a resposta como Server-Sent Events. */
  app.post<{ Params: { id: string } }>('/api/conversations/:id/messages', async (request, reply) => {
    const conversation = await store.getConversation(LOCAL_ACTOR, request.params.id);
    if (!conversation) return reply.code(404).send({ error: 'Conversa não encontrada.' });
    const body = sendMessageSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Mensagem vazia ou longa demais.' });

    const active = (await store.listProviderSettings(LOCAL_ACTOR)).find((r) => r.active && r.enabled);
    if (!active) {
      return reply.code(409).send({ error: 'Nenhuma IA conectada. Abra as configurações e conecte um provedor.' });
    }
    const apiKey = await secrets.get(active.provider).catch(() => null);
    if (!apiKey) {
      return reply.code(409).send({ error: `Falta a chave de API do ${PROVIDER_INFO[active.provider].label}.` });
    }

    const userMessage = await store.addMessage(LOCAL_ACTOR, {
      conversationId: conversation.id,
      role: 'user',
      content: body.data.content,
    });
    if (conversation.title === 'Nova conversa') {
      await store.renameConversation(LOCAL_ACTOR, conversation.id, titleFrom(body.data.content));
    }
    const history = (await store.listMessages(LOCAL_ACTOR, conversation.id)).slice(-HISTORY_LIMIT);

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
    send({ type: 'start', userMessage, assistantMessageId });
    let text = '';
    try {
      const model = makeModel({ provider: active.provider, model: active.model, apiKey });
      for await (const delta of streamChat({
        model,
        system: SYSTEM_PROMPT,
        history: history.map((m) => ({ role: m.role, content: m.content })),
        abortSignal: abort.signal,
      })) {
        text += delta;
        send({ type: 'delta', text: delta });
      }
      if (!text.trim()) throw new Error('Resposta vazia do provedor.');
      const message = await store.addMessage(LOCAL_ACTOR, {
        id: assistantMessageId,
        conversationId: conversation.id,
        role: 'assistant',
        content: text,
        provider: active.provider,
        model: active.model,
      });
      send({ type: 'done', message });
    } catch (error) {
      app.log.warn({ provider: active.provider }, 'falha ao obter resposta do provedor');
      if (!abort.signal.aborted) send({ type: 'error', message: describeProviderError(error) });
    } finally {
      reply.raw.end();
    }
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
