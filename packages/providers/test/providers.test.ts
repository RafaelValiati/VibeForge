import { MockLanguageModelV4 } from 'ai/test';
import { simulateReadableStream } from 'ai';
import { describe, expect, it } from 'vitest';
import {
  EnvOverrideSecretStore,
  checkModel,
  MemorySecretStore,
  createLanguageModel,
  describeProviderError,
  noThinkingOptions,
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
    for await (const chunk of streamChat({ model: mockModel(['Olá', ', ', 'mundo']), history: [{ role: 'user', content: 'oi' }] })) {
      if (chunk.type === 'text') parts.push(chunk.text);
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
    for (const provider of ['gemini', 'groq', 'openrouter', 'claude', 'openai', 'v0'] as const) {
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

describe('checkModel', () => {
  it('confirma o modelo e mede o tempo', async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: 'text', text: 'ok' }],
        finishReason: { unified: 'stop', raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 1, text: 1, reasoning: undefined },
        },
        warnings: [],
      }),
    });
    const result = await checkModel(model);
    expect(result.ok).toBe(true);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(model.doGenerateCalls[0]?.maxOutputTokens).toBe(512);
  });

  it('traduz a falha sem lançar erro', async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw Object.assign(new Error('x'), { statusCode: 401 });
      },
    });
    const result = await checkModel(model);
    expect(result).toMatchObject({ ok: false });
    expect(result.error).toMatch(/chave/);
  });
});

describe('describeProviderError com erro embrulhado', () => {
  /** É assim que o erro chega: o SDK tenta de novo e guarda o original dentro de RetryError. */
  const wrapped = (statusCode: number, message = 'erro') =>
    Object.assign(new Error('Failed after 2 attempts'), {
      reason: 'maxRetriesExceeded',
      lastError: Object.assign(new Error(message), { statusCode }),
      errors: [Object.assign(new Error(message), { statusCode })],
    });

  it('encontra o código HTTP dentro do erro embrulhado', () => {
    expect(describeProviderError(wrapped(404))).toMatch(/não reconheceu esse modelo/);
    expect(describeProviderError(wrapped(401))).toMatch(/chave/);
    expect(describeProviderError(wrapped(429))).toMatch(/limite/);
  });

  it('encontra o código dentro de cause encadeado', () => {
    const error = new Error('falhou', { cause: new Error('dentro', { cause: Object.assign(new Error('x'), { statusCode: 402 }) }) });
    expect(describeProviderError(error)).toMatch(/crédito/);
  });

  it('reconhece modelo inválido mesmo sem código HTTP', () => {
    const error = Object.assign(new Error('models/Flash is not found for API version v1beta'), {});
    expect(describeProviderError(error)).toMatch(/não reconheceu esse modelo/);
  });

  it('reconhece falta de internet', () => {
    expect(describeProviderError(new TypeError('fetch failed'))).toMatch(/conexão/);
  });
});

describe('checkModel com modelo que pensa antes de responder', () => {
  const model = (overrides: Record<string, unknown>) => new MockLanguageModelV4(overrides);
  const usage = {
    inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: 1, reasoning: undefined },
  };

  it('dá orçamento suficiente para o raciocínio', async () => {
    const m = model({
      doGenerate: async () => ({
        content: [{ type: 'text', text: 'ok' }],
        finishReason: { unified: 'stop', raw: undefined },
        usage,
        warnings: [],
      }),
    });
    await checkModel(m);
    expect(m.doGenerateCalls[0]?.maxOutputTokens).toBeGreaterThanOrEqual(256);
  });

  it('resposta vazia conta como sucesso: a chave e o modelo responderam', async () => {
    const m = model({
      doGenerate: async () => ({
        content: [],
        finishReason: { unified: 'length', raw: undefined },
        usage,
        warnings: [],
      }),
    });
    expect(await checkModel(m)).toMatchObject({ ok: true, fatal: false });
  });

  it('separa demora de chave errada', async () => {
    const slow = model({
      doGenerate: async () => {
        throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
      },
    });
    const slowResult = await checkModel(slow);
    expect(slowResult).toMatchObject({ ok: false, fatal: false });
    expect(slowResult.error).toMatch(/demorou demais/);

    const badKey = model({
      doGenerate: async () => {
        throw Object.assign(new Error('Unauthorized'), { statusCode: 401 });
      },
    });
    expect(await checkModel(badKey)).toMatchObject({ ok: false, fatal: true });
  });
});

describe('modelo que pensa antes de escrever', () => {
  type StreamPart = Parameters<ReadableStreamDefaultController<never>['enqueue']>[0];
  const streamOf = (parts: unknown[], neverEnd = false) =>
    new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream({
          start(controller) {
            for (const part of parts) controller.enqueue(part as StreamPart);
            if (!neverEnd) controller.close();
          },
        }),
      }),
    });

  it('avisa que está raciocinando antes de qualquer texto', async () => {
    const model = streamOf([
      { type: 'reasoning-start', id: 'r' },
      { type: 'reasoning-delta', id: 'r', delta: 'hmm' },
      { type: 'reasoning-end', id: 'r' },
      { type: 'text-start', id: 't' },
      { type: 'text-delta', id: 't', delta: 'pronto' },
      { type: 'text-end', id: 't' },
    ]);
    const kinds: string[] = [];
    for await (const chunk of streamChat({ model, history: [{ role: 'user', content: 'oi' }] })) {
      kinds.push(chunk.type);
    }
    // O aviso chega antes do texto: a tela não fica muda.
    expect(kinds).toEqual(['thinking', 'text']);
  });

  it('desiste quando o provedor para de responder no meio', async () => {
    const model = streamOf([{ type: 'text-start', id: 't' }], true);
    const run = async () => {
      for await (const _ of streamChat({
        model,
        history: [{ role: 'user', content: 'oi' }],
        stallMs: 300,
        thinkingMs: 10_000,
      })) {
        // consome
      }
    };
    await expect(run()).rejects.toThrow(/parou de responder/);
  });

  it('desiste quando pensa sem nunca escrever', async () => {
    const model = streamOf([{ type: 'reasoning-start', id: 'r' }], true);
    const run = async () => {
      for await (const chunk of streamChat({
        model,
        history: [{ role: 'user', content: 'oi' }],
        stallMs: 10_000,
        thinkingMs: 300,
      })) {
        void chunk;
      }
    };
    await expect(run()).rejects.toThrow(/pensando/);
  });
});

describe('nível rápido sem raciocínio', () => {
  it('pede ao Gemini para não pensar e ao GPT o menor esforço', () => {
    expect(noThinkingOptions('gemini', 'gemini-3.8-flash')).toEqual({ google: { thinkingConfig: { thinkingBudget: 0 } } });
    expect(noThinkingOptions('gemini', 'gemini-3.1-flash-lite')).toBeTruthy();
    // As linhas Pro sempre pensam: pedir para desligar só geraria erro.
    expect(noThinkingOptions('gemini', 'gemini-3.1-pro')).toBeUndefined();
    expect(noThinkingOptions('openai', 'gpt-5-mini')).toEqual({ openai: { reasoningEffort: 'minimal' } });
    expect(noThinkingOptions('groq', 'llama-3.3-70b-versatile')).toBeUndefined();
  });

  it('repassa a opção ao provedor', async () => {
    const model = mockModel(['ok']);
    for await (const _ of streamChat({
      model,
      history: [{ role: 'user', content: 'oi' }],
      providerOptions: noThinkingOptions('gemini', 'gemini-3.8-flash'),
    })) {
      void _;
    }
    expect(model.doStreamCalls[0]?.providerOptions).toEqual({ google: { thinkingConfig: { thinkingBudget: 0 } } });
  });

  it('se o modelo não aceitar desligar o raciocínio, responde mesmo assim', async () => {
    let call = 0;
    const model = new MockLanguageModelV4({
      doStream: async () => {
        call += 1;
        if (call === 1) {
          throw Object.assign(new Error('thinkingBudget is not supported for this model'), { statusCode: 400 });
        }
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: 'text-start', id: 't' },
              { type: 'text-delta', id: 't', delta: 'respondi' },
              { type: 'text-end', id: 't' },
            ],
          }),
        };
      },
    });
    const parts: string[] = [];
    for await (const chunk of streamChat({
      model,
      history: [{ role: 'user', content: 'oi' }],
      providerOptions: noThinkingOptions('gemini', 'gemini-3.8-flash'),
    })) {
      if (chunk.type === 'text') parts.push(chunk.text);
    }
    expect(parts.join('')).toBe('respondi');
    expect(call).toBe(2);
    expect(model.doStreamCalls[1]?.providerOptions).toBeUndefined();
  });
});
