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

  it('mantém um único provedor ativo', async () => {
    await store.saveProviderSettings(LOCAL_ACTOR, { provider: 'gemini', enabled: true, model: 'a', active: true });
    await store.saveProviderSettings(LOCAL_ACTOR, { provider: 'groq', enabled: true, model: 'b', active: true });
    const rows = await store.listProviderSettings(LOCAL_ACTOR);
    expect(rows.filter((r) => r.active).map((r) => r.provider)).toEqual(['groq']);
  });

  it('reabre o mesmo arquivo sem perder dados', async () => {
    const conv = await store.createConversation(LOCAL_ACTOR, 'Persistente');
    store.close();
    store = await Store.open(join(dir, 'state.sqlite'));
    expect((await store.getConversation(LOCAL_ACTOR, conv.id))?.title).toBe('Persistente');
  });
});
