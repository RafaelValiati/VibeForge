import { MockLanguageModelV4 } from 'ai/test';
import { simulateReadableStream } from 'ai';
import { describe, expect, it } from 'vitest';
import {
  EnvOverrideSecretStore,
  MemorySecretStore,
  createLanguageModel,
  describeProviderError,
  streamChat,
} from '../src/index.js';

export function mockModel(chunks: string[]) {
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
              inputTokens: { total: 3, noCache: 3, cacheRead: undefined, cacheWrite: undefined },
              outputTokens: { total: 2, text: 2, reasoning: undefined },
            },
          },
        ],
      }),
    }),
  });
}

describe('streamChat', () => {
  it('entrega os pedaços de texto na ordem', async () => {
    const parts: string[] = [];
    for await (const text of streamChat({ model: mockModel(['Olá', ', ', 'mundo']), history: [{ role: 'user', content: 'oi' }] })) {
      parts.push(text);
    }
    expect(parts.join('')).toBe('Olá, mundo');
  });

  it('lança o erro do provedor em vez de terminar em silêncio', async () => {
    const failing = new MockLanguageModelV4({
      doStream: async () => {
        throw Object.assign(new Error('Unauthorized'), { statusCode: 401 });
      },
    });
    const run = async () => {
      for await (const _ of streamChat({ model: failing, history: [{ role: 'user', content: 'oi' }] })) {
        // consome
      }
    };
    await expect(run()).rejects.toThrow();
  });
});

describe('createLanguageModel', () => {
  it('cria modelos de todos os provedores sem chamar a rede', () => {
    for (const provider of ['gemini', 'groq', 'openrouter', 'claude'] as const) {
      const model = createLanguageModel({ provider, model: 'qualquer-modelo', apiKey: 'chave-falsa' });
      expect(typeof model).toBe('object');
    }
  });
});

describe('describeProviderError', () => {
  it('traduz códigos HTTP sem expor detalhes', () => {
    expect(describeProviderError({ statusCode: 429 })).toMatch(/limite/);
    expect(describeProviderError({ statusCode: 401 })).toMatch(/chave/);
    expect(describeProviderError(new Error('sk-secret vazou'))).not.toMatch(/sk-secret/);
  });
});

describe('segredos', () => {
  it('variável de ambiente tem prioridade só na leitura', async () => {
    const inner = new MemorySecretStore();
    const store = new EnvOverrideSecretStore(inner, { VIBEFORGE_GROQ_API_KEY: 'da-env' });
    await store.set('groq', 'do-cofre');
    expect(await store.get('groq')).toBe('da-env');
    expect(await inner.get('groq')).toBe('do-cofre');
    expect(await store.get('gemini')).toBeNull();
  });
});
