import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store } from '@vibeforge/db';
import { MemorySecretStore } from '@vibeforge/providers';
import type { ChatStreamEvent } from '@vibeforge/shared';
import { buildApp } from '../src/app.js';

const PORT = 4317;
const TOKEN = 'token-de-teste';
const HOST = `127.0.0.1:${PORT}`;
const auth = { host: HOST, 'x-vibeforge-token': TOKEN };

function streamingModel(chunks: string[]) {
  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: 'text-start', id: 't' },
          ...chunks.map((delta) => ({ type: 'text-delta' as const, id: 't', delta })),
          { type: 'text-end', id: 't' },
          {
            type: 'finish',
            finishReason: { unified: 'stop', raw: undefined },
            usage: {
              inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
              outputTokens: { total: 1, text: 1, reasoning: undefined },
            },
          },
        ],
      }),
    }),
  });
}

function parseEvents(body: string): ChatStreamEvent[] {
  return body
    .split('\n\n')
    .filter((block) => block.startsWith('data: '))
    .map((block) => JSON.parse(block.slice(6)) as ChatStreamEvent);
}

let dir: string;
let store: Store;
let secrets: MemorySecretStore;
let app: FastifyInstance;
let model: MockLanguageModelV4;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'vibeforge-server-'));
  store = await Store.open(join(dir, 'state.sqlite'));
  secrets = new MemorySecretStore();
  model = streamingModel(['Oi! ', 'Vamos ', 'construir.']);
  const web = join(dir, 'web');
  mkdirSync(web);
  writeFileSync(join(web, 'index.html'), '<meta name="vibeforge-token" content="__VIBEFORGE_TOKEN__"><div id="root"></div>');
  app = await buildApp({ store, secrets, token: TOKEN, port: PORT, webDist: web, modelFactory: () => model });
});

afterEach(async () => {
  await app.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

async function connectGemini() {
  return app.inject({
    method: 'PUT',
    url: '/api/providers/gemini',
    headers: auth,
    payload: { enabled: true, model: 'modelo-teste', apiKey: 'chave', active: true },
  });
}

describe('segurança', () => {
  it('recusa Host diferente do endereço local (DNS rebinding)', async () => {
    const res = await app.inject({ url: '/api/health', headers: { host: 'evil.example:4317', 'x-vibeforge-token': TOKEN } });
    expect(res.statusCode).toBe(403);
  });

  it('recusa a API sem token ou com token errado', async () => {
    expect((await app.inject({ url: '/api/health', headers: { host: HOST } })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/health', headers: { host: HOST, 'x-vibeforge-token': 'x' } })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/health', headers: auth })).statusCode).toBe(200);
  });

  it('entrega a página com o token e CSP rígida', async () => {
    const res = await app.inject({ url: '/', headers: { host: HOST } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain(`content="${TOKEN}"`);
    expect(res.headers['content-security-policy']).toContain("script-src 'self'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
  });

  it('nunca devolve a chave de API', async () => {
    const res = await connectGemini();
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('chave');
    const gemini = res.json().find((p: { id: string }) => p.id === 'gemini');
    expect(gemini).toMatchObject({ hasKey: true, active: true, model: 'modelo-teste' });
  });
});

describe('provedor pago (Claude)', () => {
  it('só ativa com confirmação explícita de cobrança', async () => {
    const payload = { enabled: true, model: 'claude-teste', apiKey: 'sk-ant-falsa', active: true };
    const refused = await app.inject({ method: 'PUT', url: '/api/providers/claude', headers: auth, payload });
    expect(refused.statusCode).toBe(400);
    expect(await secrets.get('claude')).toBeNull();

    const ok = await app.inject({
      method: 'PUT',
      url: '/api/providers/claude',
      headers: auth,
      payload: { ...payload, paidAcknowledged: true },
    });
    expect(ok.statusCode).toBe(200);
    const claude = ok.json().find((p: { id: string }) => p.id === 'claude');
    expect(claude).toMatchObject({ paid: true, active: true, hasKey: true });
  });

  it('permite salvar desativado sem confirmação', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/providers/claude',
      headers: auth,
      payload: { enabled: false, model: 'claude-teste' },
    });
    expect(res.statusCode).toBe(200);
  });
});

describe('conversa', () => {
  it('exige um provedor conectado antes de conversar', async () => {
    const conv = (await app.inject({ method: 'POST', url: '/api/conversations', headers: auth, payload: {} })).json();
    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conv.id}/messages`,
      headers: auth,
      payload: { content: 'oi' },
    });
    expect(res.statusCode).toBe(409);
  });

  it('transmite a resposta e salva as duas mensagens', async () => {
    await connectGemini();
    const conv = (await app.inject({ method: 'POST', url: '/api/conversations', headers: auth, payload: {} })).json();
    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conv.id}/messages`,
      headers: auth,
      payload: { content: 'Quero criar um app de receitas' },
    });
    expect(res.headers['content-type']).toContain('text/event-stream');
    const events = parseEvents(res.body);
    expect(events[0]?.type).toBe('start');
    expect(events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text).join('')).toBe(
      'Oi! Vamos construir.',
    );
    expect(events.at(-1)?.type).toBe('done');

    const saved = (await app.inject({ url: `/api/conversations/${conv.id}/messages`, headers: auth })).json();
    expect(saved.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
    expect(saved[1]).toMatchObject({ content: 'Oi! Vamos construir.', provider: 'gemini' });

    const list = (await app.inject({ url: '/api/conversations', headers: auth })).json();
    expect(list[0].title).toBe('Quero criar um app de receitas');

    const call = model.doStreamCalls[0];
    expect(JSON.stringify(call?.prompt)).toContain('VibeForge');
  });

  it('envia erro amigável quando o provedor falha e não salva resposta vazia', async () => {
    await connectGemini();
    model = new MockLanguageModelV4({
      doStream: async () => {
        throw Object.assign(new Error('limite'), { statusCode: 429 });
      },
    });
    const conv = (await app.inject({ method: 'POST', url: '/api/conversations', headers: auth, payload: {} })).json();
    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${conv.id}/messages`,
      headers: auth,
      payload: { content: 'oi' },
    });
    const last = parseEvents(res.body).at(-1);
    expect(last).toMatchObject({ type: 'error' });
    expect((last as { message: string }).message).toMatch(/limite de uso/);
    const saved = (await app.inject({ url: `/api/conversations/${conv.id}/messages`, headers: auth })).json();
    expect(saved.map((m: { role: string }) => m.role)).toEqual(['user']);
  });

  it('responde 404 para conversa inexistente', async () => {
    await connectGemini();
    const res = await app.inject({ url: '/api/conversations/nao-existe/messages', headers: auth });
    expect(res.statusCode).toBe(404);
  });
});
