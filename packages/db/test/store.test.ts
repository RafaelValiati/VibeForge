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
