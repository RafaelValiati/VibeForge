import { describe, expect, it, vi } from 'vitest';
import { listModels } from '../src/catalog.js';

type Fetcher = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
const fail = (status: number) => ({ ok: false, status, json: async () => ({}) }) as Response;

describe('listModels', () => {
  it('Gemini: tira o prefixo e deixa só o que conversa', async () => {
    const fetcher = vi.fn<Fetcher>(async () =>
      ok({
        models: [
          { name: 'models/gemini-flash-latest', displayName: 'Gemini Flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/text-embedding-004', displayName: 'Embeddings', supportedGenerationMethods: ['embedContent'] },
          { name: 'models/imagen-4', displayName: 'Imagen', supportedGenerationMethods: ['generateContent'] },
        ],
      }),
    );
    const result = await listModels('gemini', 'chave', { fetcher });
    expect(result.models).toEqual([{ id: 'gemini-flash-latest', label: 'Gemini Flash' }]);
    // A chave vai na URL do Google, e para mais ninguém.
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('generativelanguage.googleapis.com');
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('key=chave');
  });

  it('Claude: usa o nome de exibição e manda a versão da API', async () => {
    const fetcher = vi.fn<Fetcher>(async () => ok({ data: [{ id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5' }] }));
    const result = await listModels('claude', 'sk-ant', { fetcher });
    expect(result.models).toEqual([{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' }]);
    const headers = (fetcher.mock.calls[0]?.[1]?.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer sk-ant');
    expect(headers['anthropic-version']).toBeTruthy();
  });

  it('Groq: lê o formato comum e descarta áudio', async () => {
    const fetcher = vi.fn<Fetcher>(async () => ok({ data: [{ id: 'llama-3.3-70b-versatile' }, { id: 'whisper-large-v3' }] }));
    const result = await listModels('groq', 'gsk', { fetcher });
    expect(result.models.map((m) => m.id)).toEqual(['llama-3.3-70b-versatile']);
  });

  it('OpenRouter: marca os gratuitos e põe eles na frente', async () => {
    const fetcher = vi.fn<Fetcher>(async () =>
      ok({
        data: [
          { id: 'anthropic/claude-sonnet-5-5', name: 'Claude', pricing: { prompt: '0.000003', completion: '0.000015' } },
          { id: 'meta/llama-4:free', name: 'Llama grátis', pricing: { prompt: '0', completion: '0' } },
        ],
      }),
    );
    const result = await listModels('openrouter', 'or', { fetcher });
    expect(result.models[0]?.id).toBe('meta/llama-4:free');
    expect(result.models.some((m) => m.id === 'openrouter/free')).toBe(true);
    expect(result.models.find((m) => m.id === 'anthropic/claude-sonnet-5-5')?.free).toBe(false);
  });

  it('agente local: apelidos fixos, sem rede', async () => {
    const fetcher = vi.fn<Fetcher>();
    const result = await listModels('claude-code', '', { fetcher });
    expect(result.models.map((m) => m.id)).toEqual(['sonnet', 'opus', 'fable']);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('explica a chave recusada em vez de quebrar', async () => {
    const result = await listModels('openai', 'errada', { fetcher: async () => fail(401) });
    expect(result.models).toEqual([]);
    expect(result.error).toMatch(/chave/i);
  });

  it('explica a falta de internet', async () => {
    const result = await listModels('openai', 'k', {
      fetcher: async () => {
        throw new TypeError('fetch failed');
      },
    });
    expect(result.error).toMatch(/conexão|lista/i);
  });
});

describe('casos específicos de cada provedor', () => {
  it('v0: sem endereço de listagem, usa os IDs documentados', async () => {
    const result = await listModels('v0', 'v0-key', { fetcher: async () => fail(404) });
    expect(result.error).toBeNull();
    // Na ordem da documentação: o recomendado primeiro, o antigo por último.
    expect(result.models.map((m) => m.id)).toEqual(['v0-1.5-md', 'v0-1.5-lg', 'v0-1.0-md']);
  });

  it('v0: chave recusada continua sendo erro, não lista falsa', async () => {
    const result = await listModels('v0', 'errada', { fetcher: async () => fail(401) });
    expect(result.models).toEqual([]);
    expect(result.error).toMatch(/chave/i);
  });

  it('v0: quando a listagem existe, ela vence a lista de reserva', async () => {
    const result = await listModels('v0', 'k', { fetcher: async () => ok({ data: [{ id: 'v0-2.0-md' }] }) });
    expect(result.models.map((m) => m.id)).toEqual(['v0-2.0-md']);
  });

  it('OpenRouter: preço "-1" é roteador, não gratuito', async () => {
    const result = await listModels('openrouter', 'or', {
      fetcher: async () => ok({ data: [{ id: 'openrouter/auto', pricing: { prompt: '-1', completion: '-1' } }] }),
    });
    expect(result.models.find((m) => m.id === 'openrouter/auto')?.free).toBe(false);
  });
});
