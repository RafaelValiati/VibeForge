import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Store } from '@vibeforge/db';
import { MemorySecretStore } from '@vibeforge/providers';
import type { ChatStreamEvent } from '@vibeforge/shared';
import type { LocalAgentAdapter } from '@vibeforge/providers';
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
let models: Record<string, MockLanguageModelV4>;
let localAgent: LocalAgentAdapter;
let previousGitConfig: string | undefined;
let codexAgent: LocalAgentAdapter;
let codexCalls: Array<{ model: string }>;
let localCalls: Array<{ model: string; system: string; turns: number }>;
let catalogCalls: Array<{ provider: string; apiKey: string }>;
let openedFolders: string[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'vibeforge-server-'));
  currentProjectId = null;
  openedFolders = [];
  // Identidade do git só para o teste: o resultado não depende da máquina de quem roda.
  previousGitConfig = process.env.GIT_CONFIG_GLOBAL;
  writeFileSync(join(dir, 'gitconfig'), '[user]\n\tname = Rafael\n\temail = r@x\n');
  process.env.GIT_CONFIG_GLOBAL = join(dir, 'gitconfig');
  store = await Store.open(join(dir, 'state.sqlite'));
  secrets = new MemorySecretStore();
  model = streamingModel(['Oi! ', 'Vamos ', 'construir.']);
  models = {};
  localCalls = [];
  codexCalls = [];
  catalogCalls = [];
  codexAgent = {
    detect: async () => ({ installed: true, version: 'codex-cli 0.90.0', problem: null }),
    stream: async function* (options) {
      codexCalls.push({ model: options.model });
      yield 'resposta do GPT';
    },
  };
  localAgent = {
    detect: async () => ({ installed: true, version: '2.1.339 (Claude Code)', problem: null }),
    stream: async function* (options) {
      localCalls.push({ model: options.model, system: options.system, turns: options.history.length });
      yield 'resposta ';
      yield 'do agente local';
    },
  };
  const web = join(dir, 'web');
  mkdirSync(web);
  writeFileSync(join(web, 'index.html'), '<meta name="vibeforge-token" content="__VIBEFORGE_TOKEN__"><div id="root"></div>');
  app = await buildApp({ store, secrets, token: TOKEN, port: PORT, webDist: web, modelFactory: (c) => models[c.provider] ?? model,
    localAgent,
    codexAgent,
    worktreesDir: join(dir, 'worktrees'),
    uploadsDir: join(dir, 'anexos'),
    projectsDir: join(dir, 'VibeForge'),
    tracesDir: join(dir, 'rastros'),
    openFolder: (path) => openedFolders.push(path),
    retryWaitMs: () => 0,
    catalog: async (provider, apiKey) => {
      catalogCalls.push({ provider, apiKey });
      return { models: [{ id: 'modelo-a', label: 'Modelo A' }, { id: 'modelo-b', label: 'Modelo B' }], error: null };
    },
  });
});

afterEach(async () => {
  if (previousGitConfig === undefined) delete process.env.GIT_CONFIG_GLOBAL;
  else process.env.GIT_CONFIG_GLOBAL = previousGitConfig;
  await app.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

async function connectGemini() {
  return app.inject({
    method: 'PUT',
    url: '/api/providers/gemini',
    headers: auth,
    payload: { enabled: true, model: 'modelo-teste', apiKey: 'chave' },
  });
}

async function connectClaude() {
  return app.inject({
    method: 'PUT',
    url: '/api/providers/claude',
    headers: auth,
    payload: { enabled: true, model: 'claude-teste', apiKey: 'sk-ant', paidAcknowledged: true },
  });
}

/** Projeto em que as próximas sessões nascem, como o usuário escolheria na barra lateral. */
let currentProjectId: string | null = null;

/** Cadastra a pasta como projeto e faz as próximas sessões nascerem nele. Vazio: sessões soltas. */
async function useProjectPath(path: string) {
  if (!path) {
    currentProjectId = null;
    return null;
  }
  const res = await app.inject({ method: 'POST', url: '/api/projects', headers: auth, payload: { kind: 'pasta', path } });
  currentProjectId = res.statusCode === 201 ? (res.json().id as string) : null;
  return res;
}

const projectUrl = (suffix = '') => `/api/projects/${currentProjectId}${suffix}`;

async function newConversation() {
  return (
    await app.inject({ method: 'POST', url: '/api/conversations', headers: auth, payload: currentProjectId ? { projectId: currentProjectId } : {} })
  ).json();
}

async function say(conversationId: string, content: string, mode?: string) {
  const res = await app.inject({
    method: 'POST',
    url: `/api/conversations/${conversationId}/messages`,
    headers: auth,
    payload: mode ? { content, mode } : { content },
  });
  return parseEvents(res.body);
}

const textOf = (events: ChatStreamEvent[]) =>
  events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text).join('');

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
    const gemini = res.json().providers.find((p: { id: string }) => p.id === 'gemini');
    expect(gemini).toMatchObject({ hasKey: true, ready: true, model: 'modelo-teste' });
  });
});

describe('provedor pago (Claude)', () => {
  it('só ativa com confirmação explícita de cobrança', async () => {
    const payload = { enabled: true, model: 'claude-teste', apiKey: 'sk-ant-falsa' };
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
    const claude = ok.json().providers.find((p: { id: string }) => p.id === 'claude');
    expect(claude).toMatchObject({ paid: true, ready: true, hasKey: true });
    // pago vira o inteligente automaticamente, nunca o rápido
    expect(ok.json().routing).toEqual({ fast: null, smart: 'claude', frontend: null, auto: true, workers: 3 });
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

describe('roteamento automático', () => {
  beforeEach(async () => {
    await connectGemini();
    await connectClaude();
    models = { gemini: streamingModel(['resposta ', 'rápida']), claude: streamingModel(['resposta ', 'inteligente']) };
  });

  it('configura gratuito como rápido e pago como inteligente sozinho', async () => {
    const res = await app.inject({ url: '/api/settings', headers: auth });
    expect(res.json().routing).toMatchObject({ fast: 'gemini', smart: 'claude', auto: true, workers: 3 });
  });

  it('saudação vai para o rápido, sem instrução de triagem', async () => {
    const conv = await newConversation();
    const events = await say(conv.id, 'oi, tudo bem?');
    expect(textOf(events)).toBe('resposta rápida');
    expect(events.find((e) => e.type === 'route')).toMatchObject({ tier: 'fast', provider: 'gemini', reason: 'mensagem simples' });
    expect(models.claude!.doStreamCalls).toHaveLength(0);
    expect(JSON.stringify(models.gemini!.doStreamCalls[0]?.prompt)).not.toContain('[[ESCALAR]]');
  });

  it('pedido complexo vai direto para o inteligente', async () => {
    const conv = await newConversation();
    const events = await say(conv.id, 'Planeja a arquitetura do meu app de delivery');
    expect(textOf(events)).toBe('resposta inteligente');
    expect(models.gemini!.doStreamCalls).toHaveLength(0);
    const done = events.at(-1) as { message: { tier: string; routeReason: string } };
    expect(done.message).toMatchObject({ tier: 'smart', routeReason: 'pedido de planejamento ou arquitetura' });
  });

  it('o rápido pode pedir ajuda: escala sem mostrar o marcador', async () => {
    models.gemini = streamingModel(['[[ESCALAR]]']);
    const conv = await newConversation();
    const events = await say(conv.id, 'O que você acha da minha ideia de negócio?');
    expect(textOf(events)).toBe('resposta inteligente');
    expect(events.filter((e) => e.type === 'route').map((e) => (e as { tier: string }).tier)).toEqual(['fast', 'smart']);
  });

  it('seletor manual força o nível', async () => {
    const conv = await newConversation();
    const events = await say(conv.id, 'oi', 'smart');
    expect(events.find((e) => e.type === 'route')).toMatchObject({ tier: 'smart', reason: 'você escolheu o inteligente' });
  });

  it('"gerar de novo" troca a resposta pela do inteligente', async () => {
    const conv = await newConversation();
    await say(conv.id, 'oi');
    const res = await app.inject({ method: 'POST', url: `/api/conversations/${conv.id}/regenerate`, headers: auth, payload: {} });
    const events = parseEvents(res.body);
    expect(events[0]).toMatchObject({ type: 'start', userMessage: null });
    expect(textOf(events)).toBe('resposta inteligente');
    const saved = (await app.inject({ url: `/api/conversations/${conv.id}/messages`, headers: auth })).json();
    expect(saved.map((m: { role: string; tier: string | null }) => `${m.role}:${m.tier}`)).toEqual(['user:null', 'assistant:smart']);
  });

  it('não deixa escolher como rápido uma IA que não está conectada', async () => {
    const res = await app.inject({ method: 'PUT', url: '/api/routing', headers: auth, payload: { fast: 'groq', smart: 'claude' } });
    expect(res.statusCode).toBe(400);
  });
});

describe('título da conversa', () => {
  it('ignora saudações e usa a primeira mensagem com conteúdo', async () => {
    await connectGemini();
    const conv = await newConversation();
    await say(conv.id, 'oi, tudo bem?');
    let list = (await app.inject({ url: '/api/conversations', headers: auth })).json();
    expect(list[0].title).toBe('Nova conversa');
    await say(conv.id, 'Quero um site para minha padaria');
    list = (await app.inject({ url: '/api/conversations', headers: auth })).json();
    expect(list[0].title).toBe('Quero um site para minha padaria');
  });
});

function generatingModel(text: string) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: 'text', text }],
      finishReason: { unified: 'stop', raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 1, text: 1, reasoning: undefined },
      },
      warnings: [],
    }),
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: 'text-start', id: 't' },
          { type: 'text-delta', id: 't', delta: text },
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

describe('time automático', () => {
  const settings = async () => (await app.inject({ url: '/api/settings', headers: auth })).json();
  const provider = async (id: string) => (await settings()).providers.find((p: { id: string }) => p.id === id);

  it('teste rápido guarda saúde e tempo; modelo que falha sai do time', async () => {
    await connectGemini();
    await connectClaude();
    models = { gemini: generatingModel('ok') };
    models.claude = new MockLanguageModelV4({
      doGenerate: async () => {
        throw Object.assign(new Error('x'), { statusCode: 401 });
      },
    });
    await app.inject({ method: 'POST', url: '/api/providers/gemini/check', headers: auth });
    const res = await app.inject({ method: 'POST', url: '/api/providers/claude/check', headers: auth });
    const snap = res.json();
    expect(snap.providers.find((p: { id: string }) => p.id === 'gemini').health).toMatchObject({ ok: true });
    expect(snap.providers.find((p: { id: string }) => p.id === 'claude').health).toMatchObject({ ok: false });
    expect(snap.routing).toMatchObject({ fast: 'gemini', smart: null });
    expect(snap.teamNotes.join(' ')).toMatch(/ficou de fora: A chave de API foi recusada/);
  });

  it('registra o histórico de uso e as respostas refeitas', async () => {
    await connectGemini();
    await connectClaude();
    models = { gemini: streamingModel(['oi']), claude: streamingModel(['olá']) };
    const conv = await newConversation();
    await say(conv.id, 'oi');
    await app.inject({ method: 'POST', url: `/api/conversations/${conv.id}/regenerate`, headers: auth, payload: {} });
    expect((await provider('gemini')).stats).toMatchObject({ answers: 1, redone: 1 });
    expect((await provider('claude')).stats).toMatchObject({ answers: 1, redone: 0 });
  });

  it('escolha manual desliga o automático; "montar automaticamente" religa', async () => {
    await connectGemini();
    await connectClaude();
    const manual = await app.inject({
      method: 'PUT',
      url: '/api/routing',
      headers: auth,
      payload: { fast: 'claude', smart: 'gemini', frontend: null },
    });
    expect(manual.json().routing).toEqual({ fast: 'claude', smart: 'gemini', frontend: null, auto: false, workers: 3 });
    const auto = await app.inject({ method: 'POST', url: '/api/team/auto', headers: auth });
    expect(auto.json().routing).toEqual({ fast: 'gemini', smart: 'claude', frontend: null, auto: true, workers: 3 });
  });

  it('pedido de tela vai para o especialista v0', async () => {
    await connectGemini();
    await connectClaude();
    await app.inject({
      method: 'PUT',
      url: '/api/providers/v0',
      headers: auth,
      payload: { enabled: true, model: 'v0-1.5-md', apiKey: 'k', paidAcknowledged: true },
    });
    models = { gemini: streamingModel(['g']), claude: streamingModel(['c']), v0: streamingModel(['<Login />']) };
    expect((await settings()).routing.frontend).toBe('v0');
    const conv = await newConversation();
    const events = await say(conv.id, 'Cria uma tela de login em React com Tailwind');
    expect(events.find((e) => e.type === 'route')).toMatchObject({ tier: 'frontend', provider: 'v0' });
    expect(textOf(events)).toBe('<Login />');
  });
});

describe('agente local (Claude Code no computador)', () => {
  const settings = async () => (await app.inject({ url: '/api/settings', headers: auth })).json();

  async function connectLocal(model = 'sonnet') {
    return app.inject({ method: 'PUT', url: '/api/providers/claude-code', headers: auth, payload: { enabled: true, model } });
  }

  it('conecta sem chave de API e sem aviso de cobrança', async () => {
    const res = await connectLocal();
    expect(res.statusCode).toBe(200);
    const local = res.json().providers.find((p: { id: string }) => p.id === 'claude-code');
    expect(local).toMatchObject({ kind: 'local', paid: false, hasKey: false, ready: true });
    expect(local.local).toMatchObject({ installed: true, problem: null });
    // Nenhuma credencial foi pedida nem guardada.
    expect(await secrets.get('claude-code')).toBeNull();
  });

  it('recusa um modelo que não existe no programa', async () => {
    const res = await connectLocal('gpt-5');
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/sonnet/);
  });

  it('vira o inteligente e responde pelo programa local', async () => {
    await connectGemini();
    await connectLocal();
    expect((await settings()).routing).toMatchObject({ fast: 'gemini', smart: 'claude-code' });

    const conv = await newConversation();
    const events = await say(conv.id, 'Planeja a arquitetura do meu app de delivery');
    expect(textOf(events)).toBe('resposta do agente local');
    expect(events.find((e) => e.type === 'route')).toMatchObject({ tier: 'smart', provider: 'claude-code' });
    expect(localCalls[0]).toMatchObject({ model: 'sonnet' });
    expect(localCalls[0]?.system).toContain('VibeForge');
  });

  it('quando o programa não está instalado, não entra no time e explica por quê', async () => {
    localAgent.detect = async () => ({ installed: false, version: null, problem: 'O Claude Code não foi encontrado neste computador.' });
    await connectLocal();
    const snap = await settings();
    const local = snap.providers.find((p: { id: string }) => p.id === 'claude-code');
    expect(local).toMatchObject({ ready: false });
    expect(local.local.problem).toMatch(/não foi encontrado/i);
    expect(snap.routing.smart).toBeNull();
  });

  it('se o login expirou, avisa e passa a vez para outra IA', async () => {
    await connectGemini();
    await connectLocal();
    localAgent.stream = async function* () {
      throw Object.assign(new Error('Authentication error'), { friendly: 'O Claude Code não está logado. Abra o terminal, rode: claude, entre com a sua conta do Claude e tente de novo.' });
    };
    const conv = await newConversation();
    const events = await say(conv.id, 'Planeja a arquitetura do meu app');
    // Cai para a IA de API configurada, em vez de simplesmente falhar.
    expect(events.filter((e) => e.type === 'route').map((e) => (e as { provider: string }).provider)).toEqual([
      'claude-code',
      'gemini',
    ]);
    expect(events.some((e) => e.type === 'notice')).toBe(true);
  });

  it('o teste rápido só confere o programa, sem gastar a assinatura', async () => {
    await connectLocal();
    const res = await app.inject({ method: 'POST', url: '/api/providers/claude-code/check', headers: auth });
    expect(res.statusCode).toBe(200);
    const local = res.json().providers.find((p: { id: string }) => p.id === 'claude-code');
    expect(local.health).toMatchObject({ ok: true });
    expect(localCalls).toHaveLength(0);
  });
});

describe('lista de modelos', () => {
  it('usa a chave já salva e devolve os modelos', async () => {
    await connectGemini();
    const res = await app.inject({ method: 'POST', url: '/api/providers/gemini/models', headers: auth, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json().models.map((m: { id: string }) => m.id)).toEqual(['modelo-a', 'modelo-b']);
    expect(catalogCalls).toEqual([{ provider: 'gemini', apiKey: 'chave' }]);
  });

  it('aceita uma chave ainda não salva, para ver a lista antes de conectar', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/providers/openai/models',
      headers: auth,
      payload: { apiKey: 'sk-nova' },
    });
    expect(res.statusCode).toBe(200);
    expect(catalogCalls).toEqual([{ provider: 'openai', apiKey: 'sk-nova' }]);
  });

  it('pede a chave quando não há nenhuma', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/providers/groq/models', headers: auth, payload: {} });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/chave/i);
  });

  it('o agente local responde sem precisar de chave', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/providers/claude-code/models', headers: auth, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(catalogCalls[0]).toMatchObject({ provider: 'claude-code' });
  });

  it('exige o token como todo o resto da API', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/providers/gemini/models', headers: { host: HOST }, payload: {} });
    expect(res.statusCode).toBe(401);
  });
});

describe('corpo vazio', () => {
  it('aceita POST sem corpo nas rotas que não precisam de dados', async () => {
    await connectGemini();
    const res = await app.inject({
      method: 'POST',
      url: '/api/providers/gemini/check',
      headers: { ...auth, 'content-type': 'application/json' },
      payload: '',
    });
    expect(res.statusCode).toBe(200);
  });
});

describe('modelo que pensa', () => {
  it('manda o aviso de raciocínio para a tela antes do texto', async () => {
    await connectGemini();
    models.gemini = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'reasoning-start', id: 'r' });
            controller.enqueue({ type: 'text-start', id: 't' });
            controller.enqueue({ type: 'text-delta', id: 't', delta: 'oi' });
            controller.enqueue({ type: 'text-end', id: 't' });
            controller.close();
          },
        }),
      }),
    });
    const conv = await newConversation();
    const events = await say(conv.id, 'oi');
    const kinds = events.map((e) => e.type);
    expect(kinds).toContain('thinking');
    expect(kinds.indexOf('thinking')).toBeLessThan(kinds.indexOf('delta'));
    expect(textOf(events)).toBe('oi');
  });
});

describe('recuperação depois de uma falha', () => {
  it('responde a pergunta que ficou sem resposta, sem duplicar a mensagem', async () => {
    await connectGemini();
    // A resposta falha: a pergunta fica órfã na conversa.
    models.gemini = new MockLanguageModelV4({
      doStream: async () => {
        throw Object.assign(new Error('503'), { statusCode: 503 });
      },
    });
    const conv = await newConversation();
    const falhou = await say(conv.id, 'oi');
    expect(falhou.at(-1)?.type).toBe('error');
    let saved = (await app.inject({ url: `/api/conversations/${conv.id}/messages`, headers: auth })).json();
    expect(saved.map((m: { role: string }) => m.role)).toEqual(['user']);

    // "Tentar de novo" responde aquela mesma pergunta.
    models.gemini = streamingModel(['agora vai']);
    const res = await app.inject({ method: 'POST', url: `/api/conversations/${conv.id}/regenerate`, headers: auth, payload: {} });
    const events = parseEvents(res.body);
    expect(textOf(events)).toBe('agora vai');
    saved = (await app.inject({ url: `/api/conversations/${conv.id}/messages`, headers: auth })).json();
    expect(saved.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
    expect(saved.filter((m: { content: string }) => m.content === 'oi')).toHaveLength(1);
  });
});

describe('o nível rápido é mesmo rápido', () => {
  beforeEach(async () => {
    // Nome real: a opção de não raciocinar só vale para as linhas Flash e Lite.
    await app.inject({
      method: 'PUT',
      url: '/api/providers/gemini',
      headers: auth,
      payload: { enabled: true, model: 'gemini-3.8-flash', apiKey: 'chave' },
    });
    await connectClaude();
    models = { gemini: streamingModel(['oi']), claude: streamingModel(['plano']) };
  });

  it('pede ao modelo rápido para não raciocinar, e ao inteligente não', async () => {
    const conv = await newConversation();
    await say(conv.id, 'oi');
    expect(models.gemini!.doStreamCalls[0]?.providerOptions).toEqual({
      google: { thinkingConfig: { thinkingBudget: 0 } },
    });

    await say(conv.id, 'Planeja a arquitetura do meu app');
    expect(models.claude!.doStreamCalls[0]?.providerOptions).toBeUndefined();
  });

  it('manda menos histórico e instrução mais curta no rápido', async () => {
    const conv = await newConversation();
    for (let i = 0; i < 12; i++) await say(conv.id, `mensagem ${i}`);
    const last = models.gemini!.doStreamCalls.at(-1)!;
    const prompt = JSON.stringify(last.prompt);
    // Só o fim da conversa entra: as primeiras mensagens ficam de fora.
    expect(prompt).not.toContain('mensagem 0');
    expect(prompt).toContain('mensagem 11');
    // A instrução longa fica para o inteligente.
    expect(prompt).not.toContain('Seja honesto sobre riscos');
  });

  it('a lista marca quais modelos respondem na hora', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/providers/gemini/models', headers: auth, payload: {} });
    expect(res.json().models.every((m: { fast?: boolean }) => typeof m.fast === 'boolean')).toBe(true);
  });
});

describe('vários modelos por IA', () => {
  it('guarda os modelos extras e devolve o principal na frente', async () => {
    await app.inject({
      method: 'PUT',
      url: '/api/providers/groq',
      headers: auth,
      payload: {
        enabled: true,
        model: 'llama-3.1-8b-instant',
        extraModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
        apiKey: 'chave',
      },
    });
    const res = await app.inject({ method: 'GET', url: '/api/settings', headers: auth });
    const groq = res.json().providers.find((p: { id: string }) => p.id === 'groq');
    // O principal vem primeiro e não se repete entre os extras.
    expect(groq.models).toEqual(['llama-3.1-8b-instant', 'llama-3.3-70b-versatile']);
  });

  it('sem extras, a IA fica só com o modelo principal', async () => {
    await connectGemini();
    const res = await app.inject({ method: 'GET', url: '/api/settings', headers: auth });
    const gemini = res.json().providers.find((p: { id: string }) => p.id === 'gemini');
    expect(gemini.models).toEqual(['modelo-teste']);
  });
});

describe('GPT pela assinatura (Codex)', () => {
  const connectCodex = (model = 'padrao') =>
    app.inject({ method: 'PUT', url: '/api/providers/codex', headers: auth, payload: { enabled: true, model } });

  it('conecta sem chave de API e aparece pronto', async () => {
    const res = await connectCodex();
    expect(res.statusCode).toBe(200);
    const codex = res.json().providers.find((p: { id: string }) => p.id === 'codex');
    expect(codex).toMatchObject({ ready: true, kind: 'local', paid: false, hasKey: false });
    expect(codex.local).toMatchObject({ installed: true });
  });

  it('aceita "padrao" e um ID de modelo, e recusa o que poderia virar comando', async () => {
    expect((await connectCodex('padrao')).statusCode).toBe(200);
    expect((await connectCodex('gpt-5.5')).statusCode).toBe(200);
    const bad = await connectCodex('gpt & del *');
    expect(bad.statusCode).toBe(400);
  });

  it('o Claude continua aceitando só os apelidos dele', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/providers/claude-code',
      headers: auth,
      payload: { enabled: true, model: 'padrao' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('com as duas assinaturas, o Claude fica de inteligente e o GPT de reserva', async () => {
    await connectCodex();
    const res = await app.inject({
      method: 'PUT',
      url: '/api/providers/claude-code',
      headers: auth,
      payload: { enabled: true, model: 'sonnet' },
    });
    expect(res.json().routing.smart).toBe('claude-code');
  });

  it('as duas assinaturas não esperam uma pela outra', async () => {
    let releaseClaude = () => {};
    const claudeBlocked = new Promise<void>((resolve) => (releaseClaude = resolve));
    localAgent.stream = async function* () {
      await claudeBlocked;
      yield 'claude';
    };
    await connectCodex();
    await app.inject({
      method: 'PUT',
      url: '/api/providers/claude-code',
      headers: auth,
      payload: { enabled: true, model: 'sonnet' },
    });
    // Força cada conversa numa assinatura: o Claude no inteligente, o GPT no lugar do rápido.
    await app.inject({ method: 'PUT', url: '/api/routing', headers: auth, payload: { fast: 'codex', smart: 'claude-code' } });

    const a = (await newConversation()).id;
    const b = (await newConversation()).id;
    const slow = say(a, 'planeje a arquitetura completa do sistema de pagamentos', 'smart');
    const quick = await say(b, 'oi', 'fast');
    // O GPT respondeu enquanto o Claude ainda estava ocupado.
    expect(textOf(quick)).toContain('resposta do GPT');
    releaseClaude();
    await slow;
  });
});

describe('divisão de tarefas', () => {
  const plan = JSON.stringify({
    pedacos: [
      { titulo: 'Tabela de usuários', instrucao: 'Escreva o SQL da tabela users', peso: 'leve' },
      { titulo: 'Rota de cadastro', instrucao: 'Escreva a rota POST /users em Fastify', peso: 'media' },
    ],
  });

  /** Claude pela assinatura como orquestrador: na primeira chamada responde `first`, depois revisa. */
  function orchestrator(first: string, review = 'Cadastro completo, revisado.') {
    const calls: Array<{ system: string; last: string }> = [];
    localAgent.stream = async function* (options) {
      calls.push({ system: options.system, last: options.history.at(-1)?.content ?? '' });
      yield calls.length === 1 ? first : review;
    };
    return calls;
  }

  async function setup() {
    await app.inject({
      method: 'PUT',
      url: '/api/providers/groq',
      headers: auth,
      payload: { enabled: true, model: 'llama-3.1-8b-instant', apiKey: 'chave' },
    });
    await app.inject({
      method: 'PUT',
      url: '/api/providers/gemini',
      headers: auth,
      payload: { enabled: true, model: 'gemini-3.8-flash', apiKey: 'chave' },
    });
    await app.inject({
      method: 'PUT',
      url: '/api/providers/claude-code',
      headers: auth,
      payload: { enabled: true, model: 'sonnet' },
    });
    models.groq = streamingModel(['CREATE TABLE users (id int);']);
    models.gemini = streamingModel(['app.post("/users", handler);']);
    return (await newConversation()).id as string;
  }

  it('o Claude divide, Groq e Gemini executam ao mesmo tempo, o Claude revisa', async () => {
    const calls = orchestrator(`[[DIVIDIR]]${plan}`);
    const id = await setup();
    const events = await say(id, 'implemente o cadastro de usuários com banco e rota', 'smart');

    // A tela recebe os pedaços e acompanha cada um até ficar pronto.
    const team = events.find((e) => e.type === 'team');
    expect(team).toMatchObject({ pieces: [{ title: 'Tabela de usuários' }, { title: 'Rota de cadastro' }] });
    const done = events.filter((e) => e.type === 'piece' && e.piece.status === 'done');
    expect(done).toHaveLength(2);
    expect(new Set(done.map((e) => (e as { piece: { label: string } }).piece.label))).toEqual(new Set(['Groq', 'Google Gemini']));

    // O plano nunca aparece como texto; a resposta final é a revisão.
    expect(textOf(events)).toBe('Cadastro completo, revisado.');
    expect(textOf(events)).not.toContain('DIVIDIR');

    // A revisão recebeu o trabalho dos dois executores.
    expect(calls).toHaveLength(2);
    expect(calls[0]!.system).toContain('DIVISÃO DE TRABALHO');
    expect(calls[1]!.last).toContain('CREATE TABLE users');
    expect(calls[1]!.last).toContain('app.post("/users"');
    expect(calls[1]!.system).not.toContain('DIVISÃO DE TRABALHO');

    const final = events.find((e) => e.type === 'done') as { message: { content: string; routeReason: string } };
    expect(final.message.content).toBe('Cadastro completo, revisado.');
    expect(final.message.routeReason).toMatch(/a equipe dividiu em 2 pedaços/);
  });

  it('sem divisão, o Claude responde direto, como sempre', async () => {
    orchestrator('Resposta direta do Claude.');
    const id = await setup();
    const events = await say(id, 'explique a diferença entre REST e GraphQL em detalhes', 'smart');
    expect(textOf(events)).toBe('Resposta direta do Claude.');
    expect(events.some((e) => e.type === 'team')).toBe(false);
  });

  it('plano quebrado: avisa e o Claude responde sozinho', async () => {
    const calls = orchestrator('[[DIVIDIR]]{"pedacos": [ {"titulo": "só isso"', 'Fiz eu mesmo.');
    const id = await setup();
    const events = await say(id, 'implemente o cadastro de usuários', 'smart');
    expect(events.some((e) => e.type === 'notice' && /plano veio incompleto/.test(e.message))).toBe(true);
    expect(textOf(events)).toBe('Fiz eu mesmo.');
    // Na segunda chamada ele não pode dividir de novo.
    expect(calls[1]!.system).not.toContain('DIVISÃO DE TRABALHO');
  });

  it('executor que falha passa o pedaço para outro', async () => {
    orchestrator(`[[DIVIDIR]]${plan}`);
    const id = await setup();
    models.groq = new MockLanguageModelV4({
      doStream: async () => {
        throw Object.assign(new Error('caiu'), { statusCode: 500 });
      },
    });
    const events = await say(id, 'implemente o cadastro de usuários', 'smart');
    expect(events.some((e) => e.type === 'piece' && e.piece.status === 'retry')).toBe(true);
    // Os dois pedaços terminaram, mesmo com o Groq fora.
    expect(events.filter((e) => e.type === 'piece' && e.piece.status === 'done')).toHaveLength(2);
    expect(textOf(events)).toBe('Cadastro completo, revisado.');
  });

  it('se ninguém consegue um pedaço, a revisão faz ele', async () => {
    const calls = orchestrator(`[[DIVIDIR]]${plan}`);
    const id = await setup();
    const broken = () =>
      new MockLanguageModelV4({
        doStream: async () => {
          throw Object.assign(new Error('caiu'), { statusCode: 500 });
        },
      });
    models.groq = broken();
    models.gemini = broken();
    const events = await say(id, 'implemente o cadastro de usuários', 'smart');
    expect(events.filter((e) => e.type === 'piece' && e.piece.status === 'failed')).toHaveLength(2);
    expect(calls[1]!.last).toMatch(/Faça você mesmo/);
    expect(textOf(events)).toBe('Cadastro completo, revisado.');
  });

  it('sem executores, nem oferece a divisão', async () => {
    const calls = orchestrator('Sozinho.');
    await app.inject({
      method: 'PUT',
      url: '/api/providers/claude-code',
      headers: auth,
      payload: { enabled: true, model: 'sonnet' },
    });
    const id = (await newConversation()).id as string;
    await say(id, 'implemente o cadastro', 'smart');
    expect(calls[0]!.system).not.toContain('DIVISÃO DE TRABALHO');
  });

  it('IA cobrada por requisição nunca vira executora', async () => {
    const calls = orchestrator('ok');
    await setup();
    await app.inject({
      method: 'PUT',
      url: '/api/providers/openai',
      headers: auth,
      payload: { enabled: true, model: 'gpt-5', apiKey: 'chave', paidAcknowledged: true },
    });
    const id = (await newConversation()).id as string;
    await say(id, 'implemente o cadastro', 'smart');
    expect(calls[0]!.system).toContain('Groq');
    expect(calls[0]!.system).not.toMatch(/executores mais baratos \([^)]*OpenAI/);
  });
});

describe('modo projeto', () => {
  let repo: string;
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();

  beforeEach(() => {
    repo = join(dir, 'meu-app');
    mkdirSync(join(repo, 'src'), { recursive: true });
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Rafael');
    git('config', 'user.email', 'r@x');
    writeFileSync(join(repo, 'src', 'app.ts'), 'export const rotas = [];\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'inicio');
  });

  const useProject = useProjectPath;

  it('uma subpasta vira o projeto do repositório inteiro, com a branch na tela do projeto', async () => {
    const res = (await useProject(join(repo, 'src')))!;
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ name: 'meu-app', origin: 'pasta', sessions: 0, waiting: 0 });
    const overview = (await app.inject({ url: projectUrl(), headers: auth })).json();
    expect(overview.status).toMatchObject({ name: 'meu-app', branch: 'main', uncommitted: 0, error: null });
  });

  it('recusa pasta que não é repositório git', async () => {
    const res = (await useProject(dir))!;
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/não é um repositório git/);
  });

  describe('a equipe escreve os arquivos', () => {
    const plan = JSON.stringify({
      pedacos: [
        { titulo: 'Tabela', instrucao: 'Crie o schema', peso: 'leve', escrever: ['db/schema.sql'] },
        { titulo: 'Rota', instrucao: 'Crie a rota e registre', peso: 'media', ler: ['src/app.ts'], escrever: ['src/rota.ts'] },
      ],
    });
    const fence = '```';

    async function setupTeam(review: string) {
      const calls: Array<{ system: string; last: string; projectDir?: string }> = [];
      localAgent.stream = async function* (options) {
        calls.push({ system: options.system, last: options.history.at(-1)?.content ?? '', projectDir: options.projectDir });
        yield calls.length === 1 ? `[[DIVIDIR]]${plan}` : review;
      };
      for (const [id, model] of [
        ['groq', 'llama-3.1-8b-instant'],
        ['gemini', 'gemini-3.8-flash'],
      ] as const) {
        await app.inject({ method: 'PUT', url: `/api/providers/${id}`, headers: auth, payload: { enabled: true, model, apiKey: 'chave' } });
      }
      await app.inject({ method: 'PUT', url: '/api/providers/claude-code', headers: auth, payload: { enabled: true, model: 'sonnet' } });
      await useProject(repo);
      return calls;
    }

    const workerSays = (files: Record<string, string>) =>
      streamingModel([
        Object.entries(files)
          .map(([path, content]) => `${fence}ts arquivo=${path}\n${content}\n${fence}`)
          .join('\n') + '\nFeito.',
      ]);

    it('grava numa branch nova, com a correção da revisão, e não toca na pasta do usuário', async () => {
      const calls = await setupTeam(
        `Pronto: tabela e rota criadas.\n\n${fence}ts arquivo=src/rota.ts\nexport const rota = 'revisada';\n${fence}`,
      );
      // Cada IA recebe um pedaço diferente; quem pega qual depende da ordem, então as duas sabem fazer os dois.
      const both = { 'db/schema.sql': 'CREATE TABLE users (id int);', 'src/rota.ts': "export const rota = 'equipe';" };
      models.groq = workerSays(both);
      models.gemini = workerSays(both);
      writeFileSync(join(repo, 'rascunho.txt'), 'trabalho do Rafael\n');

      const id = (await newConversation()).id as string;
      const events = await say(id, 'crie o cadastro de usuários', 'smart');

      // O orquestrador planejou e revisou lendo o projeto.
      expect(calls[0]!.projectDir).toBe(execFileSync('realpath', [repo], { encoding: 'utf8' }).trim());
      expect(calls[0]!.system).toContain('MODO PROJETO');
      expect(calls[0]!.system).toContain('src/app.ts');

      const final = events.find((e) => e.type === 'done') as { message: { content: string } };
      const branch = /branch `(vibeforge\/[^`]+)`/.exec(final.message.content)?.[1];
      expect(branch).toBeTruthy();

      // A correção da revisão venceu a versão da equipe.
      expect(git('show', `${branch}:src/rota.ts`)).toBe("export const rota = 'revisada';");
      expect(git('show', `${branch}:db/schema.sql`)).toBe('CREATE TABLE users (id int);');

      // A pasta do usuário ficou como estava.
      expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
      expect(existsSync(join(repo, 'src', 'rota.ts'))).toBe(false);
      expect(readFileSync(join(repo, 'rascunho.txt'), 'utf8')).toBe('trabalho do Rafael\n');
      expect(git('worktree', 'list').split('\n')).toHaveLength(1);

      // A tela mostrou quantos arquivos cada pedaço escreveu.
      const done = events.filter((e) => e.type === 'piece' && e.piece.status === 'done') as Array<{ piece: { files: number } }>;
      expect(done.every((e) => e.piece.files === 2)).toBe(true);
    });

    it('o executor recebe o arquivo atual para ler', async () => {
      await setupTeam('ok');
      const prompts: string[] = [];
      const capture = new MockLanguageModelV4({
        doStream: async (call) => {
          prompts.push(JSON.stringify(call.prompt));
          return (workerSays({ 'src/rota.ts': 'x', 'db/schema.sql': 'y' }) as unknown as { doStream: (c: unknown) => unknown }).doStream(call) as never;
        },
      });
      models.groq = capture;
      models.gemini = capture;
      const id = (await newConversation()).id as string;
      await say(id, 'crie o cadastro', 'smart');
      expect(prompts.some((p) => p.includes('export const rotas = [];'))).toBe(true);
    });

    it('executor que não devolve arquivo nenhum passa o pedaço para outra IA', async () => {
      await setupTeam('ok');
      models.groq = streamingModel(['Desculpe, não consigo.']);
      models.gemini = workerSays({ 'db/schema.sql': 'a', 'src/rota.ts': 'b' });
      const id = (await newConversation()).id as string;
      const events = await say(id, 'crie o cadastro', 'smart');
      expect(events.some((e) => e.type === 'piece' && e.piece.status === 'retry')).toBe(true);
      expect(events.filter((e) => e.type === 'piece' && e.piece.status === 'done')).toHaveLength(2);
    });

    it('dois pedaços no mesmo arquivo: a revisão é avisada do conflito', async () => {
      const calls = await setupTeam('ok');
      models.groq = workerSays({ 'src/comum.ts': 'versão groq', 'db/schema.sql': 'a', 'src/rota.ts': 'b' });
      models.gemini = workerSays({ 'src/comum.ts': 'versão gemini', 'db/schema.sql': 'a', 'src/rota.ts': 'b' });
      const id = (await newConversation()).id as string;
      await say(id, 'crie o cadastro', 'smart');
      expect(calls[1]!.last).toMatch(/CONFLITOS/);
      expect(calls[1]!.last).toContain('src/comum.ts');
    });

    it('a entrega entra no histórico do projeto, e dá para ver, aplicar e desfazer', async () => {
      await setupTeam('Revisado.');
      const both = { 'db/schema.sql': 'CREATE TABLE users (id int);', 'src/rota.ts': "export const rota = 'equipe';" };
      models.groq = workerSays(both);
      models.gemini = workerSays(both);
      const id = (await newConversation()).id as string;
      await say(id, 'crie o cadastro de usuários', 'smart');

      const ops = (await app.inject({ url: projectUrl('/operations'), headers: auth })).json();
      expect(ops).toHaveLength(1);
      expect(ops[0]).toMatchObject({ kind: 'entrega', status: 'aguardando', conversationId: id, files: 2, title: 'crie o cadastro de usuários' });
      expect((await app.inject({ url: projectUrl(), headers: auth })).json().project.waiting).toBe(1);

      const diff = (await app.inject({ url: projectUrl(`/operations/${ops[0].id}/diff`), headers: auth })).json();
      expect(diff.files.map((f: { path: string }) => f.path)).toEqual(expect.arrayContaining(['db/schema.sql', 'src/rota.ts']));
      expect(diff.files.find((f: { path: string }) => f.path === 'src/rota.ts')).toMatchObject({ status: 'novo', added: 1 });

      // Aplicar: o trabalho chega na pasta do usuário, num merge que dá para desfazer.
      const applied = await app.inject({ method: 'POST', url: projectUrl(`/operations/${ops[0].id}/apply`), headers: auth, payload: {} });
      expect(applied.statusCode).toBe(200);
      expect(applied.json().operation).toMatchObject({ status: 'aplicada', target: 'main' });
      expect(applied.json().overview.project.waiting).toBe(0);
      expect(readFileSync(join(repo, 'src', 'rota.ts'), 'utf8')).toContain("'equipe'");
      expect(git('branch', '--list', 'vibeforge/*')).toBe('');
      // Ver mudanças continua funcionando depois que a branch saiu.
      expect((await app.inject({ url: projectUrl(`/operations/${ops[0].id}/diff`), headers: auth })).json().totalFiles).toBeGreaterThanOrEqual(2);

      const undone = await app.inject({ method: 'POST', url: projectUrl(`/operations/${ops[0].id}/undo`), headers: auth, payload: {} });
      expect(undone.json().operation.status).toBe('desfeita');
      expect(existsSync(join(repo, 'src', 'rota.ts'))).toBe(false);
      expect(git('status', '--porcelain', '--untracked-files=no')).toBe('');
    });

    it('aplicar com arquivo seu sem commit é recusado, e descartar apaga a branch', async () => {
      await setupTeam('Revisado.');
      const both = { 'db/schema.sql': 'a', 'src/rota.ts': 'b' };
      models.groq = workerSays(both);
      models.gemini = workerSays(both);
      await say((await newConversation()).id as string, 'crie o cadastro', 'smart');
      const [op] = (await app.inject({ url: projectUrl('/operations'), headers: auth })).json();

      writeFileSync(join(repo, 'src', 'app.ts'), 'mexi e não salvei\n');
      const refused = await app.inject({ method: 'POST', url: projectUrl(`/operations/${op.id}/apply`), headers: auth, payload: {} });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error).toMatch(/não mexe no que você ainda não salvou/);
      expect(readFileSync(join(repo, 'src', 'app.ts'), 'utf8')).toBe('mexi e não salvei\n');

      const discarded = await app.inject({ method: 'POST', url: projectUrl(`/operations/${op.id}/discard`), headers: auth, payload: {} });
      expect(discarded.json().operation.status).toBe('descartada');
      expect(git('branch', '--list', 'vibeforge/*')).toBe('');
      // Descartada não volta: aplicar agora é recusado.
      expect((await app.inject({ method: 'POST', url: projectUrl(`/operations/${op.id}/apply`), headers: auth, payload: {} })).statusCode).toBe(409);
    });

    it('o rápido pede ajuda: o inteligente entra com a pasta do projeto', async () => {
      const calls = await setupTeam('Li os arquivos.');
      localAgent.stream = async function* (options) {
        calls.push({ system: options.system, last: options.history.at(-1)?.content ?? '', projectDir: options.projectDir });
        yield 'Li os arquivos.';
      };
      // O rápido devolve só o marcador de escalada, como faz na triagem.
      models.groq = streamingModel(['[[ESCALAR]]']);
      models.gemini = streamingModel(['[[ESCALAR]]']);

      const id = (await newConversation()).id as string;
      const events = await say(id, 'e agora vc consegue ver o projeto?', 'auto');

      // A escalada aconteceu de verdade: o rápido respondeu primeiro e só então o inteligente entrou.
      expect(events.some((e) => e.type === 'route' && e.tier === 'smart' && /pediu ajuda ao inteligente/.test(e.reason ?? ''))).toBe(true);
      // Era aqui que ele caía na pasta do próprio VibeForge e dizia que não via nada.
      expect(calls[0]!.projectDir).toBe(execFileSync('realpath', [repo], { encoding: 'utf8' }).trim());
      expect(calls[0]!.system).toContain('MODO PROJETO');
    });

    it('sem projeto, nada é gravado e ninguém recebe a pasta', async () => {
      const calls = await setupTeam('Resposta no chat.');
      await useProject('');
      models.groq = workerSays({ 'src/x.ts': 'x' });
      models.gemini = workerSays({ 'src/y.ts': 'y' });
      const id = (await newConversation()).id as string;
      const events = await say(id, 'crie o cadastro', 'smart');
      expect(calls[0]!.projectDir).toBeUndefined();
      expect(calls[0]!.system).not.toContain('MODO PROJETO');
      expect(git('branch', '--list', 'vibeforge/*')).toBe('');
      expect(textOf(events)).toBe('Resposta no chat.');
    });
  });
});

describe('ponto de partida, apagar e verificação', () => {
  let repo: string;
  const fence = '```';
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();

  beforeEach(() => {
    repo = join(dir, 'app-verif');
    mkdirSync(join(repo, 'src'), { recursive: true });
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Rafael');
    git('config', 'user.email', 'r@x');
    writeFileSync(join(repo, 'src', 'app.ts'), 'export const versao = 1;\n');
    writeFileSync(join(repo, 'LEGADO.md'), 'antigo\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'inicio');
  });

  const plan = JSON.stringify({
    pedacos: [
      { titulo: 'Rota', instrucao: 'Crie a rota', peso: 'media', ler: ['src/app.ts'], escrever: ['src/rota.ts'] },
      { titulo: 'Limpeza', instrucao: 'Apague o LEGADO.md', peso: 'leve', escrever: ['LEGADO.md'] },
    ],
  });
  const block = (path: string, content: string) => `${fence}ts arquivo=${path}\n${content}\n${fence}`;
  const erase = (path: string) => `${fence}apagar arquivo=${path}\n${fence}`;

  /** Executor falso: devolve `team` no trabalho normal e `fix` quando recebe um pedido de conserto. */
  const worker = (team: string, fix?: string, prompts: string[] = []) =>
    new MockLanguageModelV4({
      doStream: async (call) => {
        const text = JSON.stringify(call.prompt);
        prompts.push(text);
        const answer = fix && text.includes('a verificação falhou') ? fix : team;
        return (streamingModel([answer]) as unknown as { doStream: (c: unknown) => unknown }).doStream(call) as never;
      },
    });

  async function setup(review = 'Revisado.') {
    const calls: Array<{ last: string }> = [];
    localAgent.stream = async function* (options) {
      calls.push({ last: options.history.at(-1)?.content ?? '' });
      yield calls.length === 1 ? `[[DIVIDIR]]${plan}` : review;
    };
    for (const [id, model] of [
      ['groq', 'llama-3.1-8b-instant'],
      ['gemini', 'gemini-3.8-flash'],
    ] as const) {
      await app.inject({ method: 'PUT', url: `/api/providers/${id}`, headers: auth, payload: { enabled: true, model, apiKey: 'chave' } });
    }
    await app.inject({ method: 'PUT', url: '/api/providers/claude-code', headers: auth, payload: { enabled: true, model: 'sonnet' } });
    await useProjectPath(repo);
    return calls;
  }
  const both = (rota: string) => `${block('src/rota.ts', rota)}\n${erase('LEGADO.md')}`;
  const ask = async () => say((await newConversation()).id as string, 'crie a rota e limpe o legado', 'smart');
  const finalText = (events: ChatStreamEvent[]) => (events.find((e) => e.type === 'done') as { message: { content: string } }).message.content;
  const branchOf = (text: string) => /branch `(vibeforge\/[^`]+)`/.exec(text)![1]!;
  const useCheck = (command: string) => app.inject({ method: 'PATCH', url: projectUrl(), headers: auth, payload: { checkCommand: command } });

  it('as mudanças sem commit entram como ponto de partida, e a pasta continua igual', async () => {
    await setup();
    writeFileSync(join(repo, 'src', 'app.ts'), 'export const versao = 2; // sem commit\n');
    const prompts: string[] = [];
    models.groq = worker(both("export const rota = 'r';"), undefined, prompts);
    models.gemini = worker(both("export const rota = 'r';"), undefined, prompts);

    const events = await ask();
    const text = finalText(events);
    const branch = branchOf(text);

    expect(events.some((e) => e.type === 'notice' && /1 mudança sua sem commit entra/.test(e.message))).toBe(true);
    expect(prompts.some((p) => p.includes('versao = 2; // sem commit'))).toBe(true);
    expect(git('show', `${branch}:src/app.ts`)).toBe('export const versao = 2; // sem commit');
    expect(text).toMatch(/cópia da sua mudança sem commit: faça o commit dela antes de aplicar/);
    expect(text).toMatch(/\*\*Aplicar\*\*/);
    // A pasta do usuário: a mudança continua lá, sem commit, e nada mais.
    expect(git('status', '--porcelain')).toBe('M src/app.ts');
    expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
  });

  it('a equipe apaga arquivos, e a entrega mostra o que foi apagado', async () => {
    await setup();
    models.groq = worker(both("export const rota = 'r';"));
    models.gemini = worker(both("export const rota = 'r';"));
    const text = finalText(await ask());
    const branch = branchOf(text);
    expect(git('ls-tree', '-r', '--name-only', branch)).not.toContain('LEGADO.md');
    expect(text).toContain('`LEGADO.md` (apagado)');
    expect(existsSync(join(repo, 'LEGADO.md'))).toBe(true);
  });

  it('resposta cortada no meio não vira arquivo: outro executor refaz o pedaço', async () => {
    await setup();
    const cut = `${fence}ts arquivo=src/rota.ts\nexport const rota = 'pela met`;
    const good = both("export const rota = 'inteira';");
    // Quem pegar primeiro devolve cortado; a segunda tentativa (na outra IA) vem inteira.
    let first = true;
    const flaky = () =>
      new MockLanguageModelV4({
        doStream: async (call) => {
          const answer = first ? cut : good;
          first = false;
          return (streamingModel([answer]) as unknown as { doStream: (c: unknown) => unknown }).doStream(call) as never;
        },
      });
    models.groq = flaky();
    models.gemini = worker(good);
    const events = await ask();
    expect(events.some((e) => e.type === 'piece' && e.piece.status === 'retry' && /cortado/.test(e.piece.error ?? ''))).toBe(true);
    const branch = branchOf(finalText(events));
    expect(git('show', `${branch}:src/rota.ts`)).toBe("export const rota = 'inteira';");
  });

  it('executor devolve trocas num arquivo que já existe, e o forge aplica', async () => {
    await setup();
    const troca = `${fence}trocar arquivo=src/app.ts\n<<<<<<< PROCURAR\nexport const versao = 1;\n=======\nexport const versao = 2;\n>>>>>>> FIM\n${fence}`;
    // Cada pedaço devolve só o seu: a rota troca uma linha do app.ts, a limpeza apaga o legado.
    const byPiece = () =>
      new MockLanguageModelV4({
        doStream: async (call) => {
          const answer = JSON.stringify(call.prompt).includes('Crie a rota') ? troca : erase('LEGADO.md');
          return (streamingModel([answer]) as unknown as { doStream: (c: unknown) => unknown }).doStream(call) as never;
        },
      });
    models.groq = byPiece();
    models.gemini = byPiece();
    const branch = branchOf(finalText(await ask()));
    expect(git('show', `${branch}:src/app.ts`)).toBe('export const versao = 2;');
  });

  it('arquivo grande que volta pela metade é recusado antes da revisão', async () => {
    const big = Array.from({ length: 100 }, (_, i) => `export const v${i} = ${i};`).join('\n');
    writeFileSync(join(repo, 'src', 'rota.ts'), `${big}\n`);
    git('add', '-A');
    git('commit', '-q', '-m', 'rota grande');
    await setup();
    const half = both(big.split('\n').slice(0, 30).join('\n'));
    models.groq = worker(half);
    models.gemini = worker(half);
    const events = await ask();
    expect(events.some((e) => e.type === 'piece' && /encolheu de 101 para 31 linhas/.test(e.piece.error ?? ''))).toBe(true);
    // A revisão é avisada de que o pedaço falhou, e a pasta segue intacta.
    expect(readFileSync(join(repo, 'src', 'rota.ts'), 'utf8')).toBe(`${big}\n`);
  });

  it('a revisão manda um pedaço de volta com a crítica, a equipe refaz na mesma cópia, e as chamadas são contadas', async () => {
    const calls: string[] = [];
    localAgent.stream = async function* (options) {
      const last = options.history.at(-1)?.content ?? '';
      calls.push(last);
      if (calls.length === 1) yield `[[DIVIDIR]]${plan}`;
      else if (calls.length === 2)
        yield `[[DIVIDIR]]${JSON.stringify({ pedacos: [{ titulo: 'Rota', instrucao: 'Refaça: a rota precisa se chamar rotaNova', pronto: 'exporta rotaNova', escrever: ['src/rota.ts'] }] })}`;
      else yield 'Agora sim.';
    };
    for (const [id, model] of [
      ['groq', 'llama-3.1-8b-instant'],
      ['gemini', 'gemini-3.8-flash'],
    ] as const) {
      await app.inject({ method: 'PUT', url: `/api/providers/${id}`, headers: auth, payload: { enabled: true, model, apiKey: 'chave' } });
    }
    await app.inject({ method: 'PUT', url: '/api/providers/claude-code', headers: auth, payload: { enabled: true, model: 'sonnet' } });
    await useProjectPath(repo);
    const prompts: string[] = [];
    const answer = (text: string) => (text.includes('rotaNova') ? block('src/rota.ts', 'export const rotaNova = 1;') : both("export const rota = 'velha';"));
    const smart = () =>
      new MockLanguageModelV4({
        doStream: async (call) => {
          const text = JSON.stringify(call.prompt);
          prompts.push(text);
          return (streamingModel([answer(text)]) as unknown as { doStream: (c: unknown) => unknown }).doStream(call) as never;
        },
      });
    models.groq = smart();
    models.gemini = smart();
    const events = await ask();
    expect(events.some((e) => e.type === 'notice' && /mandou 1 pedaço de volta/.test(e.message))).toBe(true);
    // Na volta, o executor viu o arquivo como a equipe tinha deixado.
    expect(prompts.some((p) => p.includes('rotaNova') && p.includes("rota = 'velha'"))).toBe(true);
    const text = finalText(events);
    expect(git('show', `${branchOf(text)}:src/rota.ts`)).toBe('export const rotaNova = 1;');
    // Plano, revisão, revisão de novo.
    expect(text).toContain('Chamadas do Inteligente nesta entrega: 3');
    // A revisão leu o diff, não as respostas inteiras dos executores.
    expect(calls[1]).toContain('O QUE A EQUIPE MUDOU NO PROJETO');
    const [op] = (await app.inject({ url: projectUrl('/operations'), headers: auth })).json();
    expect(op.smartCalls).toBe(3);
  });

  it('com "aplicar sozinho" ligado e tudo passando, a entrega entra na branch do usuário', async () => {
    await setup();
    await app.inject({ method: 'PATCH', url: projectUrl(), headers: auth, payload: { checkCommand: 'git --version', autoApply: true } });
    models.groq = worker(both("export const rota = 'r';"));
    models.gemini = worker(both("export const rota = 'r';"));
    const text = finalText(await ask());
    expect(text).toMatch(/\*\*Aplicada sozinha\*\* na branch `main`/);
    expect(readFileSync(join(repo, 'src', 'rota.ts'), 'utf8')).toBe("export const rota = 'r';\n");
    const [op] = (await app.inject({ url: projectUrl('/operations'), headers: auth })).json();
    expect(op.status).toBe('aplicada');
  });

  it('"aplicar sozinho" não aplica sem verificação que passou', async () => {
    await setup();
    await app.inject({ method: 'PATCH', url: projectUrl(), headers: auth, payload: { autoApply: true } });
    models.groq = worker(both("export const rota = 'r';"));
    models.gemini = worker(both("export const rota = 'r';"));
    expect(finalText(await ask())).toMatch(/Não apliquei sozinho/);
    expect(existsSync(join(repo, 'src', 'rota.ts'))).toBe(false);
  });

  it('Consertar: o Claude devolve trocas e elas entram como mais um commit na mesma branch', async () => {
    await setup();
    models.groq = worker(both("export const rota = 'quebrada';"));
    models.gemini = worker(both("export const rota = 'quebrada';"));
    const branch = branchOf(finalText(await ask()));
    const [op] = (await app.inject({ url: projectUrl('/operations'), headers: auth })).json();
    let seen = '';
    localAgent.stream = async function* (options) {
      seen = options.history.at(-1)?.content ?? '';
      yield `Troquei o valor.\n${fence}trocar arquivo=src/rota.ts\n<<<<<<< PROCURAR\nexport const rota = 'quebrada';\n=======\nexport const rota = 'certa';\n>>>>>>> FIM\n${fence}`;
    };
    const res = await app.inject({ method: 'POST', url: projectUrl(`/operations/${op.id}/fix`), headers: auth, payload: { note: 'o valor está errado' } });
    expect(res.statusCode).toBe(200);
    expect(seen).toContain('o valor está errado');
    expect(seen).toContain("+export const rota = 'quebrada';");
    expect(git('show', `${branch}:src/rota.ts`)).toBe("export const rota = 'certa';");
    expect(res.json().operation).toMatchObject({ status: 'aguardando', smartCalls: op.smartCalls + 1, note: expect.stringMatching(/Consertada por/) });
  });

  it('a checagem só de tipos liga sozinha; script que executa outra coisa não', async () => {
    await useProjectPath(repo);
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { check: 'tsc --noEmit' } }));
    expect((await app.inject({ url: projectUrl(), headers: auth })).json().status.autoCheckCommand).toBe('npm run check');
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { check: 'node apaga-tudo.js' } }));
    expect((await app.inject({ url: projectUrl(), headers: auth })).json().status.autoCheckCommand).toBeNull();
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { check: 'tsc --noEmit' } }));
    await app.inject({ method: 'PATCH', url: projectUrl(), headers: auth, payload: { autoCheck: false } });
    expect((await app.inject({ url: projectUrl(), headers: auth })).json().status.autoCheckCommand).toBeNull();
  });

  it('o rastro guarda o fluxo inteiro e aponta onde a equipe errou', async () => {
    await setup();
    const cut = `${fence}ts arquivo=src/rota.ts\nexport const rota = 'pela met`;
    let first = true;
    const flaky = new MockLanguageModelV4({
      doStream: async (call) => {
        const answer = first ? cut : both("export const rota = 'inteira';");
        first = false;
        return (streamingModel([answer]) as unknown as { doStream: (c: unknown) => unknown }).doStream(call) as never;
      },
    });
    models.groq = flaky;
    models.gemini = worker(both("export const rota = 'inteira';"));
    await ask();

    const list = (await app.inject({ url: '/api/traces', headers: auth })).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ status: 'ok', meta: { kind: 'resposta', question: 'crie a rota e limpe o legado', projectName: 'app-verif' } });
    const file = (await app.inject({ url: `/api/traces/${list[0].id}`, headers: auth })).json();
    const kinds = new Set(file.events.map((e: { kind: string }) => e.kind));
    for (const k of ['inicio', 'ia', 'pedaco', 'checagem', 'juntar', 'fim']) expect(kinds.has(k)).toBe(true);
    // As chamadas guardam o que entrou e o que saiu.
    const workerCall = file.events.find((e: { kind: string; tier?: string }) => e.kind === 'ia' && e.tier === 'worker');
    expect(workerCall.input).toContain('Arquivos que você deve escrever');
    // O plano e a revisão contam como chamadas do Claude.
    expect(file.diagnosis.totals.smartCalls).toBe(2);
    expect(file.diagnosis.totals.workerCalls).toBeGreaterThanOrEqual(3);
    // O corte virou um problema apontado, com o que mudar.
    expect(file.diagnosis.problems).toContainEqual(expect.objectContaining({ text: expect.stringMatching(/refeitos por: cortado/), tip: expect.stringMatching(/pedaço precisa ser menor/) }));
    expect(file.diagnosis.problems).toContainEqual(expect.objectContaining({ text: expect.stringMatching(/Nenhuma verificação rodou/) }));
  });

  it('sem comando, a entrega avisa que a verificação está desligada', async () => {
    await setup();
    models.groq = worker(both('x'));
    models.gemini = worker(both('x'));
    expect(finalText(await ask())).toMatch(/Ligue a verificação na tela do projeto/);
  });

  it('verificação que passa vai para a revisão e para a entrega', async () => {
    const calls = await setup();
    await useCheck('test -f src/rota.ts && test ! -f LEGADO.md');
    models.groq = worker(both('x'));
    models.gemini = worker(both('x'));
    const events = await ask();
    expect(events.some((e) => e.type === 'notice' && e.message === 'A verificação passou.')).toBe(true);
    expect(calls[1]!.last).toMatch(/passou\. Não quebre/);
    expect(finalText(events)).toMatch(/\*\*Verificação passou\*\*/);
  });

  it('verificação que falha: a equipe grátis conserta antes da revisão do Claude', async () => {
    const calls = await setup();
    await useCheck('grep -q consertado src/rota.ts');
    const prompts: string[] = [];
    const fixed = block('src/rota.ts', "export const rota = 'consertado';");
    models.groq = worker(both('quebrado'), fixed, prompts);
    models.gemini = worker(both('quebrado'), fixed, prompts);

    const events = await ask();

    expect(events.some((e) => e.type === 'notice' && /está consertando \(1 de 2\)/.test(e.message))).toBe(true);
    // O conserto recebeu o comando e o arquivo como estava.
    expect(prompts.some((p) => p.includes('grep -q consertado src/rota.ts') && p.includes('quebrado'))).toBe(true);
    // O Claude só revisou depois de a verificação passar.
    expect(calls[1]!.last).toMatch(/passou depois de 1 conserto/);
    const text = finalText(events);
    expect(text).toMatch(/Verificação passou\*\* \(`grep -q consertado src\/rota\.ts`\), depois de 1 conserto/);
    expect(git('show', `${branchOf(text)}:src/rota.ts`)).toBe("export const rota = 'consertado';");
  });

  it('se ninguém conserta, a revisão vê a falha e a entrega avisa', async () => {
    const calls = await setup();
    await useCheck('grep -q consertado src/rota.ts');
    models.groq = worker(both('quebrado'), block('src/rota.ts', 'ainda quebrado'));
    models.gemini = worker(both('quebrado'), block('src/rota.ts', 'ainda quebrado'));
    const events = await ask();
    expect(calls[1]!.last).toMatch(/FALHOU mesmo depois de 2 conserto/);
    expect(finalText(events)).toMatch(/\*\*A verificação falhou\*\*/);
  });

  it('a correção da revisão é conferida de novo antes da entrega', async () => {
    await setup(`Consertei.\n\n${block('src/rota.ts', "export const rota = 'consertado';")}`);
    await useCheck('grep -q consertado src/rota.ts');
    models.groq = worker(both('quebrado'), block('src/rota.ts', 'ainda quebrado'));
    models.gemini = worker(both('quebrado'), block('src/rota.ts', 'ainda quebrado'));
    const events = await ask();
    expect(events.some((e) => e.type === 'notice' && /Conferindo as correções da revisão/.test(e.message))).toBe(true);
    expect(finalText(events)).toMatch(/\*\*Verificação passou\*\*/);
  });

  it('a verificação é de cada projeto', async () => {
    await useProjectPath(repo);
    const on = await useCheck('pnpm test');
    expect(on.json().project.checkCommand).toBe('pnpm test');
    const first = currentProjectId;
    // Cadastrar a mesma pasta de novo devolve o mesmo projeto, com o comando.
    expect((await useProjectPath(repo))!.json()).toMatchObject({ id: first, checkCommand: 'pnpm test' });
    const outro = join(dir, 'outro');
    mkdirSync(outro);
    execFileSync('git', ['init', '-q'], { cwd: outro });
    execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '--allow-empty', '-m', 'i'], { cwd: outro });
    expect((await useProjectPath(outro))!.json().checkCommand).toBeNull();
    // Vazio desliga.
    expect((await useCheck('')).json().project.checkCommand).toBeNull();
  });
});

describe('memória do projeto', () => {
  let repo: string;
  const fence = '```';
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();

  beforeEach(() => {
    repo = join(dir, 'app-memoria');
    mkdirSync(join(repo, 'src'), { recursive: true });
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Rafael');
    git('config', 'user.email', 'r@x');
    writeFileSync(join(repo, 'src', 'app.ts'), 'export const app = 1;\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'inicio');
  });

  const useProject = () => useProjectPath(repo);
  const textOfLast = (events: ChatStreamEvent[]) => (events.find((e) => e.type === 'done') as { message: { content: string } }).message.content;

  /** Claude pela assinatura guardando o que recebeu; Groq e Gemini prontos como equipe. */
  async function team(answers: string[] = []) {
    const calls: Array<{ system: string; last: string }> = [];
    localAgent.stream = async function* (options) {
      calls.push({ system: options.system, last: options.history.at(-1)?.content ?? '' });
      options.onToolUse?.('Read');
      options.onToolUse?.('Grep');
      options.onToolUse?.('Bash');
      yield answers[calls.length - 1] ?? 'ok';
    };
    for (const [id, model] of [
      ['groq', 'llama-3.1-8b-instant'],
      ['gemini', 'gemini-3.8-flash'],
    ] as const) {
      await app.inject({ method: 'PUT', url: `/api/providers/${id}`, headers: auth, payload: { enabled: true, model, apiKey: 'chave' } });
    }
    await app.inject({ method: 'PUT', url: '/api/providers/claude-code', headers: auth, payload: { enabled: true, model: 'sonnet' } });
    return calls;
  }

  it('"lembra que" numa conversa solta explica onde a memória fica, sem chamar IA', async () => {
    let called = false;
    localAgent.stream = async function* () {
      called = true;
      yield 'x';
    };
    const id = (await newConversation()).id as string;
    const events = await say(id, 'lembra que a gente sempre usa pnpm');
    expect(textOf(events)).toMatch(/não está em nenhum projeto/);
    expect(called).toBe(false);
    expect((events.find((e) => e.type === 'done') as { message: { provider: null } }).message.provider).toBeNull();
  });

  it('"lembra que" vale já na próxima resposta do Inteligente, e o Rápido não recebe memória', async () => {
    const calls = await team(['Usando pnpm, claro.']);
    await useProject();
    const id = (await newConversation()).id as string;

    const ack = await say(id, 'lembra que a gente sempre usa pnpm');
    expect(textOf(ack)).toMatch(/Anotado como fixo: “a gente sempre usa pnpm”/);
    const view = (await app.inject({ method: 'GET', url: projectUrl('/memory'), headers: auth })).json();
    expect(view.pending).toMatchObject([{ kind: 'remember', text: 'a gente sempre usa pnpm' }]);

    await say(id, 'como eu instalo as dependências do projeto inteiro?', 'smart');
    expect(calls[0]!.system).toContain('MEMÓRIA DO PROJETO');
    expect(calls[0]!.system).toContain('a gente sempre usa pnpm');

    const prompts: string[] = [];
    // O rápido alterna entre as gratuitas: as duas ficam de olho.
    const capture = new MockLanguageModelV4({
      doStream: async (call) => {
        prompts.push(JSON.stringify(call.prompt));
        return (streamingModel(['oi!']) as unknown as { doStream: (c: unknown) => unknown }).doStream(call) as never;
      },
    });
    models.groq = capture;
    models.gemini = capture;
    await say(id, 'oi', 'fast');
    expect(prompts.length).toBeGreaterThan(0);
    expect(prompts.join('')).not.toContain('MEMÓRIA DO PROJETO');
  });

  it('o arquivo da pasta vale na hora, e só entra o que interessa ao pedido', async () => {
    const calls = await team();
    mkdirSync(join(repo, '.vibeforge'));
    writeFileSync(
      join(repo, '.vibeforge', 'memoria.md'),
      '## Básico\n- Stack: Fastify e React.\n\n## Decisões\n- Pagamentos pelo Stripe, por causa do Pix.\n- Autenticação por sessão em cookie.\n',
    );
    await useProject();
    const id = (await newConversation()).id as string;
    await say(id, 'quero mudar o fluxo de pagamentos para aceitar boleto', 'smart');
    expect(calls[0]!.system).toContain('Stack: Fastify e React.');
    expect(calls[0]!.system).toContain('Pagamentos pelo Stripe');
    expect(calls[0]!.system).not.toContain('sessão em cookie');
  });

  it('avisa quando uma anotação pode ter ficado velha', async () => {
    const calls = await team();
    const head = git('rev-parse', 'HEAD').slice(0, 7);
    mkdirSync(join(repo, '.vibeforge'));
    writeFileSync(join(repo, '.vibeforge', 'memoria.md'), `## Decisões\n- O app exporta uma constante só. (arquivos: src/app.ts; commit: ${head})\n`);
    writeFileSync(join(repo, 'src', 'app.ts'), `${Array.from({ length: 60 }, (_, i) => `export const c${i} = ${i};`).join('\n')}\n`);
    await useProject();
    const id = (await newConversation()).id as string;
    await say(id, 'o que o app exporta hoje?', 'smart');
    expect(calls[0]!.system).toMatch(/O app exporta uma constante só\. \(pode estar desatualizada/);
  });

  it('"esquece" ambíguo não apaga nada; preciso apaga e vale na hora', async () => {
    const calls = await team();
    mkdirSync(join(repo, '.vibeforge'));
    writeFileSync(join(repo, '.vibeforge', 'memoria.md'), '## Padrões\n- Sempre pnpm, nunca npm.\n- Como rodar: pnpm dev\n');
    await useProject();
    const id = (await newConversation()).id as string;
    expect(textOf(await say(id, 'esquece pnpm'))).toMatch(/Achei 2 anotações com isso e não apaguei nenhuma/);
    expect(textOf(await say(id, 'esquece que é sempre pnpm'))).toMatch(/Esquecido: “Sempre pnpm, nunca npm\.”/);
    await say(id, 'como rodar o projeto em desenvolvimento?', 'smart');
    expect(calls[0]!.system).not.toContain('Sempre pnpm');
    expect(calls[0]!.system).toContain('Como rodar: pnpm dev');
  });

  it('a entrega da equipe atualiza a memória num commit à parte, com o commit do trabalho', async () => {
    const plan = JSON.stringify({
      pedacos: [
        { titulo: 'Rota', instrucao: 'Crie a rota', peso: 'media', escrever: ['src/rota.ts'] },
        { titulo: 'Schema', instrucao: 'Crie o schema', peso: 'leve', escrever: ['db/schema.sql'] },
      ],
    });
    await team([`[[DIVIDIR]]${plan}`, 'Pronto.']);
    await useProject();
    const id0 = (await newConversation()).id as string;
    await say(id0, 'lembra que o banco é SQLite');

    const files = `${fence}ts arquivo=src/rota.ts\nexport const rota = 1;\n${fence}\n${fence}sql arquivo=db/schema.sql\nCREATE TABLE u(id int);\n${fence}`;
    const ops = JSON.stringify({
      adicionar: [
        { secao: 'decisoes', texto: 'Rotas novas ficam em src/rota.ts.', arquivos: ['src/rota.ts'] },
        { secao: 'andamento', texto: 'Feito: cadastro de usuários.' },
      ],
      remover: [],
    });
    const memoryAware = new MockLanguageModelV4({
      doStream: async (call) => {
        const answer = JSON.stringify(call.prompt).includes('Você mantém a memória') ? ops : files;
        return (streamingModel([answer]) as unknown as { doStream: (c: unknown) => unknown }).doStream(call) as never;
      },
    });
    models.groq = memoryAware;
    models.gemini = memoryAware;

    const id = (await newConversation()).id as string;
    const text = textOfLast(await say(id, 'crie o cadastro de usuários', 'smart'));
    const branch = /branch `(vibeforge\/[^`]+)`/.exec(text)![1]!;

    expect(text).toMatch(/\*\*Memória atualizada\*\* num commit à parte, na mesma branch: 2 anotações novas, 1 pedido seu do chat/);
    const [memoryCommit, workCommit] = git('log', '--format=%h %s', '-2', branch).split('\n');
    expect(memoryCommit).toMatch(/VibeForge: memória do projeto/);
    const workSha = workCommit!.split(' ')[0]!;

    const memory = git('show', `${branch}:.vibeforge/memoria.md`);
    expect(memory).toContain('[fixo]');
    expect(memory).toContain('o banco é SQLite');
    expect(memory).toContain(`Rotas novas ficam em src/rota.ts. (arquivos: src/rota.ts; commit: ${workSha.slice(0, 7)})`);
    expect(memory).toContain('Feito: cadastro de usuários.');
    expect(git('show', `${branch}:CLAUDE.md`)).toContain('vibeforge:memoria:inicio');
    expect(git('show', `${branch}:AGENTS.md`)).toContain('.vibeforge/memoria.md');

    // A fila do chat foi gravada e esvaziou; a pasta do usuário não ganhou nada.
    expect((await app.inject({ method: 'GET', url: projectUrl('/memory'), headers: auth })).json().pending).toEqual([]);
    expect(existsSync(join(repo, '.vibeforge'))).toBe(false);
    expect(existsSync(join(repo, 'CLAUDE.md'))).toBe(false);
  });

  it('o executor recebe as decisões ligadas aos arquivos do pedaço dele', async () => {
    const plan = JSON.stringify({
      pedacos: [
        { titulo: 'Pagamento', instrucao: 'Ajuste o checkout', peso: 'media', escrever: ['src/pagamento.ts'] },
        { titulo: 'Texto', instrucao: 'Ajuste o README', peso: 'leve', escrever: ['README.md'] },
      ],
    });
    await team([`[[DIVIDIR]]${plan}`, 'Pronto.']);
    mkdirSync(join(repo, '.vibeforge'));
    writeFileSync(
      join(repo, '.vibeforge', 'memoria.md'),
      '## Decisões\n- O checkout usa centavos inteiros, nunca float. (arquivos: src/pagamento.ts)\n',
    );
    await useProject();
    const prompts: string[] = [];
    const capture = new MockLanguageModelV4({
      doStream: async (call) => {
        prompts.push(JSON.stringify(call.prompt));
        return (
          streamingModel([`${fence}ts arquivo=src/pagamento.ts\nx\n${fence}\n${fence}md arquivo=README.md\ny\n${fence}`]) as unknown as {
            doStream: (c: unknown) => unknown;
          }
        ).doStream(call) as never;
      },
    });
    models.groq = capture;
    models.gemini = capture;
    const id = (await newConversation()).id as string;
    await say(id, 'ajuste o pagamento e o texto', 'smart');
    const checkout = prompts.find((p) => p.includes('Ajuste o checkout'))!;
    const readme = prompts.find((p) => p.includes('Ajuste o README'))!;
    expect(checkout).toContain('centavos inteiros');
    expect(readme).not.toContain('centavos inteiros');
  });

  it('salvar agora grava a fila numa branch só da memória', async () => {
    await team();
    await useProject();
    const id = (await newConversation()).id as string;
    await say(id, 'lembra que o deploy é na Vercel');
    const res = await app.inject({ method: 'POST', url: projectUrl('/memory/save'), headers: auth, payload: {} });
    const branch = res.json().branch as string;
    expect(branch).toMatch(/^vibeforge\/.*memoria-do-projeto/);
    expect(git('show', `${branch}:.vibeforge/memoria.md`)).toContain('o deploy é na Vercel');
    expect(res.json().overview.status.memory.pending).toBe(0);
    expect(existsSync(join(repo, '.vibeforge'))).toBe(false);
  });

  it('mede leituras, memória e "Gerar de novo"', async () => {
    await team(['primeira', 'segunda']);
    await useProject();
    const id = (await newConversation()).id as string;
    await say(id, 'lembra que a gente sempre usa pnpm');
    await say(id, 'explique a arquitetura do projeto em detalhes', 'smart');
    await app.inject({ method: 'POST', url: `/api/conversations/${id}/regenerate`, headers: auth, payload: { mode: 'smart' } });
    const metrics = (await app.inject({ method: 'GET', url: projectUrl('/metrics'), headers: auth })).json();
    expect(metrics.withMemory.responses).toBe(2);
    // Read e Grep contam como leitura do projeto; Bash não.
    expect(metrics.withMemory.avgProjectReads).toBe(2);
    expect(metrics.withMemory.avgMemoryChars).toBeGreaterThan(0);
    expect(metrics.withMemory.regenerateRate).toBe(0.5);
  });
});

describe('mapa do projeto', () => {
  let repo: string;
  const fence = '```';
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();

  beforeEach(() => {
    repo = join(dir, 'app-mapa');
    mkdirSync(join(repo, 'src', 'pagamentos'), { recursive: true });
    mkdirSync(join(repo, 'src', 'auth'), { recursive: true });
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Rafael');
    git('config', 'user.email', 'r@x');
    writeFileSync(join(repo, 'src', 'pagamentos', 'stripe.ts'), 'export function cobrarCartao() {}\nexport function gerarPix() {}\n');
    writeFileSync(join(repo, 'src', 'auth', 'sessao.ts'), 'export function criarSessao() {}\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'inicio');
  });

  const responder = (answer: (prompt: string) => string, prompts: string[] = []) =>
    new MockLanguageModelV4({
      doStream: async (call) => {
        const text = JSON.stringify(call.prompt);
        prompts.push(text);
        return (streamingModel([answer(text)]) as unknown as { doStream: (c: unknown) => unknown }).doStream(call) as never;
      },
    });

  async function setup(answers: string[] = []) {
    const calls: Array<{ system: string }> = [];
    localAgent.stream = async function* (options) {
      calls.push({ system: options.system });
      yield answers[calls.length - 1] ?? 'ok';
    };
    for (const [id, model] of [
      ['groq', 'llama-3.1-8b-instant'],
      ['gemini', 'gemini-3.8-flash'],
    ] as const) {
      await app.inject({ method: 'PUT', url: `/api/providers/${id}`, headers: auth, payload: { enabled: true, model, apiKey: 'chave' } });
    }
    await app.inject({ method: 'PUT', url: '/api/providers/claude-code', headers: auth, payload: { enabled: true, model: 'sonnet' } });
    await useProjectPath(repo);
    return calls;
  }

  it('o Inteligente recebe o mapa, com a pasta do pedido primeiro e o que ela exporta', async () => {
    const calls = await setup();
    // Arquivo novo, ainda sem commit: o mapa lê a pasta como ela está.
    writeFileSync(join(repo, 'src', 'pagamentos', 'boleto.ts'), 'export function emitirBoleto() {}\n');
    const id = (await newConversation()).id as string;
    await say(id, 'quero aceitar boleto nos pagamentos', 'smart');
    const system = calls[0]!.system;
    expect(system).toContain('MAPA DO PROJETO');
    const lines = system.slice(system.indexOf('MAPA DO PROJETO')).split('\n');
    expect(lines[1]).toMatch(/^- src\/pagamentos\/ \(2 arquivos\):.*emitirBoleto/);
    expect(system).toContain('src/auth/');
  });

  it('o Rápido não recebe o mapa', async () => {
    await setup();
    const prompts: string[] = [];
    models.groq = responder(() => 'oi!', prompts);
    models.gemini = responder(() => 'oi!', prompts);
    const id = (await newConversation()).id as string;
    await say(id, 'oi', 'fast');
    expect(prompts.join('')).not.toContain('MAPA DO PROJETO');
  });

  it('"Montar mapa" escreve uma frase por pasta numa branch só da memória', async () => {
    await setup();
    const prompts: string[] = [];
    const json = JSON.stringify({
      pastas: [
        { pasta: 'src/pagamentos/', descricao: 'Cobrança por cartão e Pix.' },
        { pasta: 'src/auth/', descricao: 'Sessão do usuário.' },
      ],
    });
    models.groq = responder(() => json, prompts);
    models.gemini = responder(() => json, prompts);

    const res = await app.inject({ method: 'POST', url: projectUrl('/memory/map'), headers: auth, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json().message).toMatch(/2 pastas descritas/);
    // A IA viu os arquivos e as funções de cada pasta.
    expect(prompts[0]).toContain('cobrarCartao');
    const memory = git('show', `${res.json().branch}:.vibeforge/memoria.md`);
    expect(memory).toContain('## Mapa');
    expect(memory).toContain('- src/pagamentos/: Cobrança por cartão e Pix.');
    expect(existsSync(join(repo, '.vibeforge'))).toBe(false);
  });

  it('se uma IA grátis falha, a outra escreve o mapa', async () => {
    await setup();
    const json = JSON.stringify({ pastas: [{ pasta: 'src/pagamentos/', descricao: 'Cobrança por cartão e Pix.' }] });
    models.gemini = new MockLanguageModelV4({
      doStream: async () => {
        throw new Error('429 cota do dia esgotada');
      },
    });
    models.groq = responder(() => json);

    const res = await app.inject({ method: 'POST', url: projectUrl('/memory/map'), headers: auth, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json().message).toMatch(/pasta descrita/);
    // O motivo da falha aparece, em vez de sumir.
    expect(res.json().message).toMatch(/cota do dia/);
    expect(git('show', `${res.json().branch}:.vibeforge/memoria.md`)).toContain('- src/pagamentos/: Cobrança por cartão e Pix.');
  });

  it('nenhuma IA grátis responde: diz o motivo, não só que não deu', async () => {
    await setup();
    const quebrado = new MockLanguageModelV4({
      doStream: async () => {
        throw new Error('sem internet');
      },
    });
    models.gemini = quebrado;
    models.groq = quebrado;

    const res = await app.inject({ method: 'POST', url: projectUrl('/memory/map'), headers: auth, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json().message).toMatch(/Nenhuma pasta foi descrita/);
    expect(res.json().message).toMatch(/sem internet/);
    // Sem frase nenhuma, não nasce branch para o usuário mesclar à toa.
    expect(res.json().branch).toBeNull();
  });

  it('sem IA grátis conectada, explica quem escreve o mapa', async () => {
    localAgent.stream = async function* () {
      yield 'ok';
    };
    await app.inject({ method: 'PUT', url: '/api/providers/claude-code', headers: auth, payload: { enabled: true, model: 'sonnet' } });
    await useProjectPath(repo);
    const res = await app.inject({ method: 'POST', url: projectUrl('/memory/map'), headers: auth, payload: {} });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/Groq ou o Gemini/);
  });

  it('a pasta nova de uma entrega ganha frase no mapa, no commit da memória', async () => {
    const plan = JSON.stringify({
      pedacos: [
        { titulo: 'Boleto', instrucao: 'Crie o boleto', peso: 'media', escrever: ['src/boleto/emitir.ts'] },
        { titulo: 'Doc', instrucao: 'Documente', peso: 'leve', escrever: ['docs/boleto.md'] },
      ],
    });
    await setup([`[[DIVIDIR]]${plan}`, 'Pronto.']);
    const files = `${fence}ts arquivo=src/boleto/emitir.ts\nexport function emitir() {}\n${fence}\n${fence}md arquivo=docs/boleto.md\n# Boleto\n${fence}`;
    const answer = (prompt: string) => {
      if (prompt.includes('Descreva cada pasta')) {
        return JSON.stringify({ pastas: [{ pasta: 'src/boleto/', descricao: 'Emissão de boleto.' }, { pasta: 'docs/', descricao: 'Documentação.' }] });
      }
      if (prompt.includes('Você mantém a memória')) {
        return JSON.stringify({ adicionar: [{ secao: 'andamento', texto: 'Feito: boleto.' }], remover: [] });
      }
      return files;
    };
    models.groq = responder(answer);
    models.gemini = responder(answer);
    const id = (await newConversation()).id as string;
    const done = (await say(id, 'crie o boleto', 'smart')).find((e) => e.type === 'done') as { message: { content: string } };
    const branch = /branch `(vibeforge\/[^`]+)`/.exec(done.message.content)![1]!;
    const memory = git('show', `${branch}:.vibeforge/memoria.md`);
    expect(memory).toContain('- src/boleto/: Emissão de boleto.');
    expect(memory).toContain('Feito: boleto.');
    // Pastas que a entrega não tocou não entram por esse caminho.
    expect(memory).not.toContain('src/auth/:');
  });
});

describe('cada IA sabe o seu papel, e o time aparece ao vivo', () => {
  async function connect() {
    for (const [id, model] of [
      ['groq', 'llama-3.1-8b-instant'],
      ['gemini', 'gemini-3.8-flash'],
    ] as const) {
      await app.inject({ method: 'PUT', url: `/api/providers/${id}`, headers: auth, payload: { enabled: true, model, apiKey: 'chave' } });
    }
    await app.inject({ method: 'PUT', url: '/api/providers/claude-code', headers: auth, payload: { enabled: true, model: 'sonnet' } });
  }

  it('o Claude sabe que é o Inteligente e quem está no time', async () => {
    const systems: string[] = [];
    localAgent.stream = async function* (options) {
      systems.push(options.system);
      yield 'ok';
    };
    await connect();
    const id = (await newConversation()).id as string;
    await say(id, 'planeje a arquitetura do sistema de pagamentos', 'smart');
    expect(systems[0]).toMatch(/Você é o Inteligente do time do VibeForge: planeja, decide e revisa\./);
    expect(systems[0]).toMatch(/Rápido \((Groq e Google Gemini|Google Gemini e Groq), alternando\)/);
    expect(systems[0]).toMatch(/executa pedaços em paralelo: .*Groq.*Google Gemini|executa pedaços em paralelo: .*Google Gemini.*Groq/);
  });

  it('o Rápido sabe que o complexo vai para o Inteligente', async () => {
    const prompts: string[] = [];
    const capture = new MockLanguageModelV4({
      doStream: async (call) => {
        prompts.push(JSON.stringify(call.prompt));
        return (streamingModel(['oi!']) as unknown as { doStream: (c: unknown) => unknown }).doStream(call) as never;
      },
    });
    models.groq = capture;
    models.gemini = capture;
    await connect();
    const id = (await newConversation()).id as string;
    await say(id, 'oi', 'fast');
    expect(prompts[0]).toMatch(/Você é o Rápido do time do VibeForge/);
    expect(prompts[0]).toMatch(/Inteligente \(Claude pela assinatura\)/);
  });

  it('o painel mostra o rodízio do Rápido, quem é o próximo, e alterna a cada mensagem', async () => {
    await connect();
    const live = async () => (await app.inject({ method: 'GET', url: '/api/team/live', headers: auth })).json();
    const before = await live();
    expect(before.fastPool.map((f: { label: string }) => f.label).sort()).toEqual(['Google Gemini', 'Groq']);
    expect(before.fastPool.every((f: { inRotation: boolean }) => f.inRotation)).toBe(true);
    const firstNext = before.fastPool.find((f: { next: boolean }) => f.next).label;
    // Olhar o painel não gasta a vez.
    expect((await live()).fastPool.find((f: { next: boolean }) => f.next).label).toBe(firstNext);
    const id = (await newConversation()).id as string;
    await say(id, 'oi', 'fast');
    expect((await live()).fastPool.find((f: { next: boolean }) => f.next).label).not.toBe(firstNext);
    expect(before.smart.label).toBe('Claude pela assinatura');
  });

  it('quem está trabalhando aparece enquanto trabalha e some quando termina', async () => {
    let release = () => {};
    const blocked = new Promise<void>((r) => (release = r));
    localAgent.stream = async function* () {
      await blocked;
      yield 'pronto';
    };
    await connect();
    const id = (await newConversation()).id as string;
    const pending = say(id, 'planeje a arquitetura completa', 'smart');
    await new Promise((r) => setTimeout(r, 50));
    const during = (await app.inject({ method: 'GET', url: '/api/team/live', headers: auth })).json();
    expect(during.active).toMatchObject([{ role: 'inteligente', label: 'Claude pela assinatura', model: 'sonnet' }]);
    release();
    await pending;
    const after = (await app.inject({ method: 'GET', url: '/api/team/live', headers: auth })).json();
    expect(after.active).toEqual([]);
  });
});

describe('escolher a pasta e criar o git', () => {
  let base: string;
  const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

  beforeEach(() => {
    base = join(dir, 'escolher');
    mkdirSync(join(base, 'com-git', 'src'), { recursive: true });
    mkdirSync(join(base, 'sem-git', 'src'), { recursive: true });
    writeFileSync(join(base, 'sem-git', 'src', 'app.ts'), 'export const app = 1;\n');
    writeFileSync(join(base, 'sem-git', 'package.json'), '{"name":"meu"}');
    sh(join(base, 'com-git'), 'init', '-q', '-b', 'main');
    writeFileSync(join(base, 'com-git', 'a.txt'), 'a');
    sh(join(base, 'com-git'), 'add', '-A');
    sh(join(base, 'com-git'), 'commit', '-q', '-m', 'i');
  });

  const folders = async (path?: string) =>
    (await app.inject({ method: 'GET', url: `/api/folders${path ? `?path=${encodeURIComponent(path)}` : ''}`, headers: auth })).json();

  it('lista as subpastas e marca quais já são repositório', async () => {
    const listing = await folders(base);
    expect(listing.entries.map((e: { name: string; isRepo: boolean }) => [e.name, e.isRepo])).toEqual([
      ['com-git', true],
      ['sem-git', false],
    ]);
    expect(listing.isRepo).toBe(false);
    expect(listing.parent).toBe(dir);
  });

  it('dentro de um repositório, diz que dá para usar a pasta', async () => {
    expect((await folders(join(base, 'com-git'))).isRepo).toBe(true);
  });

  const createFrom = (path: string, init = false) =>
    app.inject({ method: 'POST', url: '/api/projects', headers: auth, payload: { kind: 'pasta', path, init } });

  it('pasta sem git: só vira projeto quando a pessoa pede para criar o git', async () => {
    expect((await createFrom(join(base, 'sem-git'))).json().error).toMatch(/não é um repositório git/);
    const res = await createFrom(join(base, 'sem-git'), true);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ name: 'sem-git', origin: 'pasta' });
    expect(sh(join(base, 'sem-git'), 'log', '--format=%s', '-1')).toBe('Primeiro commit');
    expect(readFileSync(join(base, 'sem-git', '.gitignore'), 'utf8')).toContain('node_modules/');
  });

  it('pasta que já é repositório entra direto, sem recriar o git', async () => {
    const res = await createFrom(join(base, 'com-git'), true);
    expect(res.statusCode).toBe(201);
    expect(sh(join(base, 'com-git'), 'rev-list', '--count', 'HEAD')).toBe('1');
  });
});

describe('anexos', () => {
  // PNG de 1x1 pixel, de verdade.
  const PNG = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082',
    'hex',
  );
  const upload = (bytes: Buffer, name: string) =>
    app.inject({
      method: 'POST',
      url: `/api/uploads?name=${encodeURIComponent(name)}`,
      headers: { ...auth, 'content-type': 'application/octet-stream' },
      payload: bytes,
    });
  const send = async (id: string, content: string, attachmentIds: string[], mode = 'auto') => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${id}/messages`,
      headers: auth,
      payload: { content, mode, attachmentIds },
    });
    return parseEvents(res.body);
  };

  async function connectAll() {
    for (const [pid, m] of [
      ['groq', 'llama-3.1-8b-instant'],
      ['gemini', 'gemini-3.8-flash'],
    ] as const) {
      await app.inject({ method: 'PUT', url: `/api/providers/${pid}`, headers: auth, payload: { enabled: true, model: m, apiKey: 'chave' } });
    }
    await app.inject({ method: 'PUT', url: '/api/providers/claude-code', headers: auth, payload: { enabled: true, model: 'sonnet' } });
  }

  it('aceita imagem pelo conteúdo e devolve a ficha', async () => {
    const res = await upload(PNG, 'tela.png');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: 'tela.png', kind: 'image', mime: 'image/png', bytes: PNG.length });
  });

  it('o nome não decide o tipo: um .png que é texto vira texto, e binário é recusado', async () => {
    expect((await upload(Buffer.from('não sou imagem'), 'falso.png')).json()).toMatchObject({ kind: 'text' });
    const bin = await upload(Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe]), 'programa.exe');
    expect(bin.statusCode).toBe(415);
    expect(bin.json().error).toMatch(/não é uma imagem/);
  });

  it('limpa o nome e recusa arquivo vazio', async () => {
    expect((await upload(Buffer.from('x'), '../../etc/<senha>.txt')).json().name).toBe('senha.txt');
    expect((await upload(Buffer.alloc(0), 'vazio.txt')).statusCode).toBe(400);
  });

  it('texto acima do limite é recusado com o motivo', async () => {
    const res = await upload(Buffer.from('a'.repeat(200 * 1024 + 1)), 'grande.txt');
    expect(res.statusCode).toBe(413);
  });

  it('serve o anexo para a miniatura só com o token', async () => {
    const { id } = (await upload(PNG, 'tela.png')).json();
    const ok = await app.inject({ method: 'GET', url: `/api/uploads/${id}`, headers: auth });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['content-type']).toBe('image/png');
    expect(ok.rawPayload.equals(PNG)).toBe(true);
    const sem = await app.inject({ method: 'GET', url: `/api/uploads/${id}`, headers: { host: auth.host } });
    expect(sem.statusCode).toBe(401);
  });

  it('a política de conteúdo deixa a tela mostrar a imagem buscada com o token', async () => {
    const res = await app.inject({ method: 'GET', url: '/', headers: { host: auth.host } });
    expect(String(res.headers['content-security-policy'])).toContain("img-src 'self' data: blob:");
  });

  it('imagem vai para o Inteligente mesmo num "oi", e o Claude recebe o caminho e a permissão de ler', async () => {
    const calls: Array<{ last: string; readDirs?: string[]; images?: string[] }> = [];
    localAgent.stream = async function* (options) {
      calls.push({ last: options.history.at(-1)?.content ?? '', readDirs: options.readDirs, images: options.images });
      yield 'Vi a tela.';
    };
    await connectAll();
    const { id: att } = (await upload(PNG, 'erro.png')).json();
    const conv = (await newConversation()).id as string;
    const events = await send(conv, 'oi', [att]);

    expect(events.find((e) => e.type === 'route')).toMatchObject({ tier: 'smart', reason: 'imagem anexada' });
    expect(calls[0]!.last).toMatch(/Imagens anexadas nesta mensagem/);
    expect(calls[0]!.last).toMatch(new RegExp(`erro\\.png: .*${att}\\.png`));
    expect(calls[0]!.readDirs).toEqual([join(dir, 'anexos')]);
    expect(calls[0]!.images).toEqual([join(dir, 'anexos', `${att}.png`)]);
    expect(textOf(events)).toBe('Vi a tela.');
  });

  it('modelo de API recebe a imagem como imagem', async () => {
    const prompts: unknown[] = [];
    models.gemini = new MockLanguageModelV4({
      doStream: async (call) => {
        prompts.push(call.prompt);
        return (streamingModel(['Vi.']) as unknown as { doStream: (c: unknown) => unknown }).doStream(call) as never;
      },
    });
    await app.inject({ method: 'PUT', url: '/api/providers/gemini', headers: auth, payload: { enabled: true, model: 'gemini-3.8-flash', apiKey: 'chave' } });
    const { id: att } = (await upload(PNG, 'tela.png')).json();
    const conv = (await newConversation()).id as string;
    await send(conv, 'o que tem nessa tela?', [att], 'smart');
    const user = (prompts[0] as Array<{ role: string; content: Array<{ type: string; mediaType?: string; text?: string }> }>).find((m) => m.role === 'user')!;
    expect(user.content.some((p) => p.type === 'text' && p.text === 'o que tem nessa tela?')).toBe(true);
    expect(user.content.some((p) => p.type === 'file' && p.mediaType === 'image/png')).toBe(true);
  });

  it('arquivo de texto vai dentro da mensagem, e mensagem só com anexo é aceita', async () => {
    const prompts: string[] = [];
    const capture = new MockLanguageModelV4({
      doStream: async (call) => {
        prompts.push(JSON.stringify(call.prompt));
        return (streamingModel(['ok']) as unknown as { doStream: (c: unknown) => unknown }).doStream(call) as never;
      },
    });
    models.groq = capture;
    models.gemini = capture;
    await connectAll();
    const { id: att } = (await upload(Buffer.from('ERRO: conexão recusada na porta 5432'), 'log.txt')).json();
    const conv = (await newConversation()).id as string;
    const events = await send(conv, '', [att], 'fast');
    expect(events.some((e) => e.type === 'done')).toBe(true);
    expect(prompts.join('')).toContain('conexão recusada na porta 5432');
    expect(prompts.join('')).toContain('anexo=log.txt');
  });

  it('a mensagem guarda os anexos, e um anexo não vai em duas mensagens', async () => {
    await connectAll();
    localAgent.stream = async function* () {
      yield 'ok';
    };
    const { id: att } = (await upload(PNG, 'tela.png')).json();
    const conv = (await newConversation()).id as string;
    await send(conv, 'veja', [att], 'smart');
    await send(conv, 'de novo', [att], 'smart');
    const list = (await app.inject({ method: 'GET', url: `/api/conversations/${conv}/messages`, headers: auth })).json();
    const users = list.filter((m: { role: string }) => m.role === 'user');
    expect(users[0].attachments).toMatchObject([{ id: att, name: 'tela.png', kind: 'image' }]);
    expect(users[1].attachments).toEqual([]);
  });

  it('mensagem sem texto e sem anexo é recusada', async () => {
    await connectAll();
    const conv = (await newConversation()).id as string;
    const res = await app.inject({ method: 'POST', url: `/api/conversations/${conv}/messages`, headers: auth, payload: { content: '  ' } });
    expect(res.statusCode).toBe(400);
  });

  it('anexo que nunca foi enviado sai do disco no próximo início', async () => {
    const { id: att } = (await upload(PNG, 'esquecido.png')).json();
    const { id: used } = (await upload(PNG, 'usado.png')).json();
    await connectAll();
    localAgent.stream = async function* () {
      yield 'ok';
    };
    await send((await newConversation()).id as string, 'veja', [used], 'smart');
    expect(existsSync(join(dir, 'anexos', `${att}.png`))).toBe(true);

    // Dois dias depois, o VibeForge abre de novo.
    await app.close();
    const later = Date.now() + 2 * 24 * 60 * 60 * 1000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    try {
      app = await buildApp({ store, secrets, token: TOKEN, port: PORT, webDist: join(dir, 'web'), uploadsDir: join(dir, 'anexos'), localAgent });
      await app.ready();
    } finally {
      clock.mockRestore();
    }
    expect(existsSync(join(dir, 'anexos', `${att}.png`))).toBe(false);
    // O que foi enviado numa mensagem fica.
    expect(existsSync(join(dir, 'anexos', `${used}.png`))).toBe(true);
  });
});

describe('projetos', () => {
  const sh = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();
  const makeRepo = (name: string) => {
    const root = join(dir, name);
    mkdirSync(join(root, 'src'), { recursive: true });
    sh(root, 'init', '-q', '-b', 'main');
    sh(root, 'config', 'user.name', 'Rafael');
    sh(root, 'config', 'user.email', 'r@x');
    writeFileSync(join(root, 'src', 'app.ts'), `export const nome = '${name}';\n`);
    sh(root, 'add', '-A');
    sh(root, 'commit', '-q', '-m', 'inicio');
    return root;
  };
  const real = (path: string) => execFileSync('realpath', [path], { encoding: 'utf8' }).trim();
  const create = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/projects', headers: auth, payload });

  it('cada sessão trabalha na pasta do seu projeto, e a conversa solta não vê pasta nenhuma', async () => {
    const dirs: Array<string | undefined> = [];
    localAgent.stream = async function* (options) {
      dirs.push(options.projectDir);
      yield 'ok';
    };
    await app.inject({ method: 'PUT', url: '/api/providers/claude-code', headers: auth, payload: { enabled: true, model: 'sonnet' } });
    const loja = (await create({ kind: 'pasta', path: makeRepo('loja') })).json();
    const blog = (await create({ kind: 'pasta', path: makeRepo('blog') })).json();
    const conv = async (projectId?: string) =>
      (await app.inject({ method: 'POST', url: '/api/conversations', headers: auth, payload: projectId ? { projectId } : {} })).json();
    const a = await conv(loja.id);
    const b = await conv(blog.id);
    const solta = await conv();
    expect([a.projectId, b.projectId, solta.projectId]).toEqual([loja.id, blog.id, null]);

    await say(a.id, 'o que tem no projeto?', 'smart');
    await say(b.id, 'o que tem no projeto?', 'smart');
    await say(solta.id, 'o que tem no projeto?', 'smart');
    expect(dirs).toEqual([real(join(dir, 'loja')), real(join(dir, 'blog')), undefined]);

    // A lista mostra as sessões de cada um, e quem foi usado por último vem primeiro.
    const list = (await app.inject({ url: '/api/projects', headers: auth })).json();
    expect(list.map((p: { name: string; sessions: number }) => [p.name, p.sessions])).toEqual([
      ['blog', 1],
      ['loja', 1],
    ]);
  });

  it('a sessão muda de projeto, ou vira solta', async () => {
    const loja = (await create({ kind: 'pasta', path: makeRepo('loja') })).json();
    const c = (await app.inject({ method: 'POST', url: '/api/conversations', headers: auth, payload: {} })).json();
    const move = (projectId: string | null) => app.inject({ method: 'PATCH', url: `/api/conversations/${c.id}`, headers: auth, payload: { projectId } });
    expect((await move(loja.id)).json().projectId).toBe(loja.id);
    expect((await move(null)).json().projectId).toBeNull();
    expect((await move('00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
  });

  it('do zero: cria a pasta em ~/VibeForge com git, e renomear não mexe na pasta', async () => {
    const res = await create({ kind: 'novo', name: 'Loja da Rafa' });
    expect(res.statusCode).toBe(201);
    const project = res.json();
    expect(project).toMatchObject({ name: 'Loja da Rafa', origin: 'novo' });
    expect(project.path).toBe(real(join(dir, 'VibeForge', 'loja-da-rafa')));
    const overview = (await app.inject({ url: `/api/projects/${project.id}`, headers: auth })).json();
    expect(overview.status).toMatchObject({ branch: 'main', error: null });
    const renamed = await app.inject({ method: 'PATCH', url: `/api/projects/${project.id}`, headers: auth, payload: { name: 'Loja' } });
    expect(renamed.json().project.name).toBe('Loja');
    expect(existsSync(project.path)).toBe(true);
  });

  it('GitHub: só endereço https, com explicação', async () => {
    const res = await create({ kind: 'github', url: 'file:///etc' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/https/);
  });

  it('pasta arrastada: chega arquivo por arquivo, pula dependências e vira projeto com git', async () => {
    const started = await app.inject({ method: 'POST', url: '/api/projects/import', headers: auth, payload: { name: 'Regional Progression' } });
    expect(started.statusCode).toBe(201);
    const { id } = started.json();
    const put = (path: string, body: string) =>
      app.inject({
        method: 'PUT',
        url: `/api/projects/import/${id}?path=${encodeURIComponent(path)}`,
        headers: { ...auth, 'content-type': 'application/octet-stream' },
        payload: Buffer.from(body),
      });
    expect((await put('src/main.cpp', 'int main(){}')).json()).toEqual({ ok: true });
    expect((await put('RegionalProgression.sln', 'sln')).json()).toEqual({ ok: true });
    expect((await put('node_modules/x.js', 'x')).json()).toEqual({ ok: true, skipped: true });
    expect((await put('../../fora.txt', 'x')).json()).toMatchObject({ ok: false });
    const done = await app.inject({ method: 'POST', url: `/api/projects/import/${id}/finish`, headers: auth, payload: {} });
    expect(done.statusCode).toBe(201);
    const body = done.json();
    expect(body).toMatchObject({ files: 2, skipped: 1, project: { name: 'Regional Progression', origin: 'copia' } });
    expect(readFileSync(join(body.project.path, 'src', 'main.cpp'), 'utf8')).toBe('int main(){}');
    expect(sh(body.project.path, 'log', '--format=%s', '-1')).toBe('Primeiro commit');
    expect(existsSync(join(dir, 'fora.txt'))).toBe(false);
    // Terminada, a cópia fecha.
    expect((await put('outro.txt', 'x')).statusCode).toBe(404);
  });

  it('arquivo grande da pasta arrastada passa do limite dos anexos (10 MB), até 50 MB', async () => {
    const { id } = (await app.inject({ method: 'POST', url: '/api/projects/import', headers: auth, payload: { name: 'Jogo' } })).json();
    const res = await app.inject({
      method: 'PUT',
      url: `/api/projects/import/${id}?path=assets%2Fmundo.bin`,
      headers: { ...auth, 'content-type': 'application/octet-stream' },
      payload: Buffer.alloc(12 * 1024 * 1024, 1),
    });
    expect(res.json()).toEqual({ ok: true });
    // Arquivo vazio também é arquivo (um __init__.py, por exemplo).
    const empty = await app.inject({
      method: 'PUT',
      url: `/api/projects/import/${id}?path=pkg%2F__init__.py`,
      headers: { ...auth, 'content-type': 'application/octet-stream' },
      payload: Buffer.alloc(0),
    });
    expect(empty.json()).toEqual({ ok: true });
  });

  it('tirar o projeto do forge solta as sessões e não apaga a pasta', async () => {
    const root = makeRepo('loja');
    const project = (await create({ kind: 'pasta', path: root })).json();
    const c = (await app.inject({ method: 'POST', url: '/api/conversations', headers: auth, payload: { projectId: project.id } })).json();
    expect((await app.inject({ method: 'DELETE', url: `/api/projects/${project.id}`, headers: auth })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/projects', headers: auth })).json()).toEqual([]);
    const conversations = (await app.inject({ url: '/api/conversations', headers: auth })).json();
    expect(conversations.find((x: { id: string }) => x.id === c.id).projectId).toBeNull();
    expect(existsSync(join(root, 'src', 'app.ts'))).toBe(true);
  });

  it('abrir a pasta chama o gerenciador de arquivos com o caminho do projeto', async () => {
    const project = (await create({ kind: 'pasta', path: makeRepo('loja') })).json();
    await app.inject({ method: 'POST', url: `/api/projects/${project.id}/open-folder`, headers: auth, payload: {} });
    expect(openedFolders).toEqual([project.path]);
  });

  it('branch do forge sem registro aparece no histórico, e merge feito pelo terminal conta como aplicada', async () => {
    const root = makeRepo('loja');
    const project = (await create({ kind: 'pasta', path: root })).json();
    sh(root, 'checkout', '-q', '-b', 'vibeforge/20261209-1010-memoria-do-projeto');
    writeFileSync(join(root, 'nota.md'), 'x');
    sh(root, 'add', '-A');
    sh(root, 'commit', '-q', '-m', 'VibeForge: memória do projeto');
    sh(root, 'checkout', '-q', 'main');
    const ops = async () => (await app.inject({ url: `/api/projects/${project.id}/operations`, headers: auth })).json();
    const [found] = await ops();
    expect(found).toMatchObject({ kind: 'antiga', title: 'memória do projeto', status: 'aguardando', files: 1, branch: 'vibeforge/20261209-1010-memoria-do-projeto' });
    // Uma vez só, mesmo listando de novo.
    expect(await ops()).toHaveLength(1);
    sh(root, 'merge', '-q', '--no-ff', '-m', 'merge manual', 'vibeforge/20261209-1010-memoria-do-projeto');
    expect((await ops())[0]).toMatchObject({ status: 'aplicada', note: expect.stringMatching(/fora do VibeForge/) });
  });

  it('"Salvar memória agora" entra no histórico como entrega de memória', async () => {
    const root = makeRepo('loja');
    currentProjectId = (await create({ kind: 'pasta', path: root })).json().id;
    await app.inject({ method: 'PUT', url: '/api/providers/claude-code', headers: auth, payload: { enabled: true, model: 'sonnet' } });
    await say((await newConversation()).id as string, 'lembra que a gente usa pnpm');
    const saved = await app.inject({ method: 'POST', url: projectUrl('/memory/save'), headers: auth, payload: {} });
    expect(saved.json().branch).toMatch(/^vibeforge\//);
    const [op] = (await app.inject({ url: projectUrl('/operations'), headers: auth })).json();
    expect(op).toMatchObject({ kind: 'memoria', title: 'Memória do projeto', status: 'aguardando' });
  });
});
