import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_ACTOR, Store } from '../src/index.js';

let dir: string;
let store: Store;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'vibeforge-db-'));
  store = await Store.open(join(dir, 'state.sqlite'));
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('Store', () => {
  it('cria conversa e guarda mensagens em ordem', async () => {
    const conv = await store.createConversation(LOCAL_ACTOR, 'Meu app');
    await store.addMessage(LOCAL_ACTOR, { conversationId: conv.id, role: 'user', content: 'oi' });
    await store.addMessage(LOCAL_ACTOR, {
      conversationId: conv.id,
      role: 'assistant',
      content: 'olá',
      provider: 'gemini',
      model: 'm',
    });
    const msgs = await store.listMessages(LOCAL_ACTOR, conv.id);
    expect(msgs.map((m) => m.content)).toEqual(['oi', 'olá']);
    expect(msgs[1]?.provider).toBe('gemini');
  });

  it('isola dados por usuário', async () => {
    const other = { workspaceId: 'local', userId: 'outro' };
    await store.db.insert((await import('../src/schema.js')).users).values({
      id: 'outro',
      workspaceId: 'local',
      displayName: 'Outro',
    });
    const conv = await store.createConversation(LOCAL_ACTOR);
    expect(await store.listConversations(other)).toEqual([]);
    expect(await store.getConversation(other, conv.id)).toBeUndefined();
    expect(await store.listMessages(other, conv.id)).toEqual([]);
  });

  it('guarda o roteamento e o nível de cada resposta', async () => {
    expect(await store.getRouting(LOCAL_ACTOR)).toEqual({ fast: null, smart: null, frontend: null, auto: true, workers: 3 });
    await store.saveRouting(LOCAL_ACTOR, { fast: 'groq', smart: 'claude', frontend: null, auto: true, workers: 3 });
    await store.saveRouting(LOCAL_ACTOR, { fast: 'gemini', smart: 'claude', frontend: 'v0', auto: false, workers: 3 });
    expect(await store.getRouting(LOCAL_ACTOR)).toEqual({ fast: 'gemini', smart: 'claude', frontend: 'v0', auto: false, workers: 3 });

    const conv = await store.createConversation(LOCAL_ACTOR);
    const msg = await store.addMessage(LOCAL_ACTOR, {
      conversationId: conv.id,
      role: 'assistant',
      content: 'x',
      tier: 'smart',
      routeReason: 'código na mensagem',
    });
    expect((await store.listMessages(LOCAL_ACTOR, conv.id))[0]).toMatchObject({ tier: 'smart', routeReason: 'código na mensagem' });
    await store.deleteMessage(LOCAL_ACTOR, conv.id, msg.id);
    expect(await store.listMessages(LOCAL_ACTOR, conv.id)).toEqual([]);
  });

  it('guarda saúde e histórico de uso dos modelos', async () => {
    await store.saveHealth(LOCAL_ACTOR, 'groq', { model: 'm', ok: true, latencyMs: 420, error: null, fatal: false, checkedAt: 1 });
    expect((await store.listHealth(LOCAL_ACTOR)).get('groq')).toMatchObject({ ok: true, latencyMs: 420 });

    for (const ms of [200, 400]) await store.recordUsage(LOCAL_ACTOR, { provider: 'groq', model: 'm', tier: 'fast', outcome: 'answered', firstTokenMs: ms });
    await store.recordUsage(LOCAL_ACTOR, { provider: 'groq', model: 'm', tier: 'fast', outcome: 'escalated' });
    await store.recordUsage(LOCAL_ACTOR, { provider: 'groq', model: 'm', tier: 'fast', outcome: 'redone' });
    expect((await store.usageStats(LOCAL_ACTOR)).get('groq:m')).toEqual({
      answers: 2,
      failures: 0,
      escalations: 1,
      redone: 1,
      avgFirstTokenMs: 300,
    });
  });

  it('reabre o mesmo arquivo sem perder dados', async () => {
    const conv = await store.createConversation(LOCAL_ACTOR, 'Persistente');
    store.close();
    store = await Store.open(join(dir, 'state.sqlite'));
    expect((await store.getConversation(LOCAL_ACTOR, conv.id))?.title).toBe('Persistente');
  });
});

describe('projetos', () => {
  it('cadastra, lista do mais usado e não duplica a mesma pasta', async () => {
    const a = await store.createProject(LOCAL_ACTOR, { name: 'loja', path: '/p/loja', origin: 'pasta' });
    const b = await store.createProject(LOCAL_ACTOR, { name: 'blog', path: '/p/blog', origin: 'novo' });
    expect((await store.createProject(LOCAL_ACTOR, { name: 'outro nome', path: '/p/loja', origin: 'pasta' })).id).toBe(a.id);
    // Usar a loja de novo põe ela no topo.
    expect((await store.listProjects(LOCAL_ACTOR)).map((p) => p.id)).toEqual([a.id, b.id]);
    await store.touchProject(LOCAL_ACTOR, b.id);
    expect((await store.listProjects(LOCAL_ACTOR))[0]!.id).toBe(b.id);
  });

  it('sessões nascem no projeto e contam na lista', async () => {
    const p = await store.createProject(LOCAL_ACTOR, { name: 'loja', path: '/p/loja', origin: 'pasta' });
    const c = await store.createConversation(LOCAL_ACTOR, 'Carrinho', p.id);
    await store.createConversation(LOCAL_ACTOR, 'Solta');
    expect(c.projectId).toBe(p.id);
    expect((await store.getProject(LOCAL_ACTOR, p.id))!.sessions).toBe(1);
    expect((await store.listConversations(LOCAL_ACTOR)).find((x) => x.title === 'Solta')!.projectId).toBeNull();
  });

  it('tirar o projeto do forge solta as sessões e apaga o histórico, sem mexer em mais nada', async () => {
    const p = await store.createProject(LOCAL_ACTOR, { name: 'loja', path: '/p/loja', origin: 'pasta' });
    const c = await store.createConversation(LOCAL_ACTOR, 'Carrinho', p.id);
    await store.addOperation(LOCAL_ACTOR, { projectId: p.id, kind: 'entrega', title: 't', branch: 'vibeforge/x', base: 'a', tip: 'b', files: 1 });
    await store.deleteProject(LOCAL_ACTOR, p.id);
    expect(await store.getProject(LOCAL_ACTOR, p.id)).toBeNull();
    expect((await store.getConversation(LOCAL_ACTOR, c.id))!.projectId).toBeNull();
    expect(await store.listOperations(LOCAL_ACTOR, p.id)).toEqual([]);
  });

  it('o histórico guarda a entrega e conta o que espera você', async () => {
    const p = await store.createProject(LOCAL_ACTOR, { name: 'loja', path: '/p/loja', origin: 'pasta' });
    const op = await store.addOperation(LOCAL_ACTOR, {
      projectId: p.id,
      kind: 'entrega',
      title: 'Cadastro',
      branch: 'vibeforge/cadastro',
      base: 'aaa',
      tip: 'bbb',
      files: 3,
      check: 'passou',
    });
    expect(op.status).toBe('aguardando');
    expect((await store.getProject(LOCAL_ACTOR, p.id))!.waiting).toBe(1);
    await store.updateOperation(LOCAL_ACTOR, op.id, { status: 'aplicada', target: 'main', mergeCommit: 'ccc' });
    const after = await store.getOperation(LOCAL_ACTOR, op.id);
    expect(after).toMatchObject({ status: 'aplicada', target: 'main', mergeCommit: 'ccc', check: 'passou', files: 3 });
    expect((await store.getProject(LOCAL_ACTOR, p.id))!.waiting).toBe(0);
  });

  it('o projeto ativo de antes vira projeto e leva as conversas que existiam', async () => {
    const schema = await import('../src/schema.js');
    const old = await store.createConversation(LOCAL_ACTOR, 'Antiga');
    await store.db.insert(schema.projectSettings).values({
      workspaceId: 'local',
      userId: 'local',
      path: '/home/rafa/Modded_Teste',
      checkCommand: 'pnpm test',
      updatedAt: Date.now(),
    });
    await store.adoptLegacyProject(LOCAL_ACTOR);
    const [project] = await store.listProjects(LOCAL_ACTOR);
    expect(project).toMatchObject({ name: 'Modded_Teste', path: '/home/rafa/Modded_Teste', checkCommand: 'pnpm test', sessions: 1 });
    expect((await store.getConversation(LOCAL_ACTOR, old.id))!.projectId).toBe(project!.id);
    // Uma vez só: a linha antiga sai.
    await store.adoptLegacyProject(LOCAL_ACTOR);
    expect(await store.listProjects(LOCAL_ACTOR)).toHaveLength(1);
  });

  it('as medidas separam por projeto', async () => {
    const p = await store.createProject(LOCAL_ACTOR, { name: 'loja', path: '/p/loja', origin: 'pasta' });
    const base = { tier: 'smart' as const, memoryChars: 10, inputChars: 100, projectReads: 2, pieces: 0, piecePromptChars: 0 };
    await store.recordMetrics(LOCAL_ACTOR, { ...base, messageId: 'm1', projectId: p.id });
    await store.recordMetrics(LOCAL_ACTOR, { ...base, messageId: 'm2', projectId: null });
    const since = Date.now() - 60_000;
    expect((await store.metricsSummary(LOCAL_ACTOR, since, p.id)).withMemory.responses).toBe(1);
    expect((await store.metricsSummary(LOCAL_ACTOR, since)).withMemory.responses).toBe(2);
  });
});
