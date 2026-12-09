import { CODEX_DEFAULT_MODEL, LOCAL_AGENT_MODELS, type ModelCatalog, type ModelOption, type ProviderId } from '@vibeforge/shared';

type Fetcher = typeof fetch;

/** Palavras que marcam modelos que não servem para conversa (áudio, imagem, embeddings...). */
const NOT_FOR_CHAT =
  /embed|whisper|tts|audio|speech|transcrib|dall-?e|image|vision-only|moderation|rerank|guard|sora|video|realtime/i;

const chatOnly = (id: string) => !NOT_FOR_CHAT.test(id);

/** IDs publicados na documentação do v0, usados quando não dá para listar pela API. */
const V0_MODELS: ModelOption[] = [
  { id: 'v0-1.5-md', label: 'v0 1.5 md — tarefas do dia a dia e geração de interface' },
  { id: 'v0-1.5-lg', label: 'v0 1.5 lg — raciocínio mais pesado' },
  { id: 'v0-1.0-md', label: 'v0 1.0 md — versão antiga' },
];

/** Ordena: gratuitos primeiro, depois por nome, para o usuário achar rápido. */
function sortModels(models: ModelOption[]): ModelOption[] {
  return models.sort((a, b) => Number(Boolean(b.free)) - Number(Boolean(a.free)) || a.id.localeCompare(b.id));
}

async function getJson(url: string, init: RequestInit, fetcher: Fetcher): Promise<unknown> {
  const response = await fetcher(url, init);
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    throw Object.assign(error, { statusCode: response.status });
  }
  return response.json();
}

/** Formato usado por Groq, OpenAI, Vercel v0 e OpenRouter: { data: [{ id, ... }] }. */
function parseOpenAiList(payload: unknown): ModelOption[] {
  const data = (payload as { data?: Array<Record<string, unknown>> }).data ?? [];
  return data
    .map((m) => {
      const id = String(m.id ?? '');
      const pricing = m.pricing as { prompt?: string; completion?: string } | undefined;
      const free = pricing ? Number(pricing.prompt ?? 1) === 0 && Number(pricing.completion ?? 1) === 0 : undefined;
      return { id, label: typeof m.name === 'string' && m.name ? m.name : id, free };
    })
    .filter((m) => m.id && chatOnly(m.id));
}

/**
 * Lista os modelos que a chave do usuário pode usar, direto no provedor.
 * A chave só viaja para o provedor dono dela, e nunca é registrada em log.
 */
export async function listModels(
  provider: ProviderId,
  apiKey: string,
  options: { fetcher?: Fetcher; signal?: AbortSignal } = {},
): Promise<ModelCatalog> {
  const fetcher = options.fetcher ?? fetch;
  const signal = options.signal ?? AbortSignal.timeout(20_000);
  const bearer = { Authorization: `Bearer ${apiKey}` };

  try {
    switch (provider) {
      case 'claude-code':
        // Agente local: os apelidos são fixos e não dependem de rede.
        return { models: LOCAL_AGENT_MODELS.map((id) => ({ id, label: id })), error: null };

      case 'codex':
        // Os modelos do plano mudam com frequência; "padrao" usa o que o próprio Codex já escolheu.
        return {
          models: [{ id: CODEX_DEFAULT_MODEL, label: 'Padrão do Codex (o modelo que ele já usa)' }],
          error: null,
        };

      case 'gemini': {
        const payload = await getJson(
          `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&key=${encodeURIComponent(apiKey)}`,
          { signal },
          fetcher,
        );
        const models = ((payload as { models?: Array<Record<string, unknown>> }).models ?? [])
          .filter((m) => (m.supportedGenerationMethods as string[] | undefined)?.includes('generateContent'))
          .map((m) => {
            const id = String(m.name ?? '').replace(/^models\//, '');
            return { id, label: typeof m.displayName === 'string' && m.displayName ? m.displayName : id };
          })
          .filter((m) => m.id && chatOnly(m.id));
        return { models: sortModels(models), error: null };
      }

      case 'claude': {
        const payload = await getJson(
          'https://api.anthropic.com/v1/models?limit=1000&lifecycle=active',
          { headers: { ...bearer, 'anthropic-version': '2023-06-01' }, signal },
          fetcher,
        );
        const models = ((payload as { data?: Array<Record<string, unknown>> }).data ?? [])
          .map((m) => ({ id: String(m.id ?? ''), label: String(m.display_name ?? m.id ?? '') }))
          .filter((m) => m.id);
        return { models: sortModels(models), error: null };
      }

      case 'groq':
        return { models: sortModels(parseOpenAiList(await getJson('https://api.groq.com/openai/v1/models', { headers: bearer, signal }, fetcher))), error: null };

      case 'openai':
        return { models: sortModels(parseOpenAiList(await getJson('https://api.openai.com/v1/models', { headers: bearer, signal }, fetcher))), error: null };

      case 'v0': {
        // A documentação do v0 não descreve um endereço de listagem, só os IDs. Tenta listar e,
        // se não existir, usa os IDs documentados em vez de deixar o usuário sem opção.
        try {
          const models = parseOpenAiList(await getJson('https://api.v0.dev/v1/models', { headers: bearer, signal }, fetcher));
          if (models.length > 0) return { models: sortModels(models), error: null };
        } catch (error) {
          const status = Number((error as { statusCode?: unknown })?.statusCode ?? 0);
          // Chave inválida é problema de verdade; endereço inexistente não é.
          if (status === 401 || status === 403) throw error;
        }
        return { models: V0_MODELS.map((m) => ({ ...m })), error: null };
      }

      case 'openrouter': {
        const models = parseOpenAiList(await getJson('https://openrouter.ai/api/v1/models', { headers: bearer, signal }, fetcher));
        // O apelido do roteador gratuito não aparece na lista, mas é o padrão recomendado.
        models.unshift({ id: 'openrouter/free', label: 'Só modelos gratuitos (openrouter/free)', free: true });
        return { models: sortModels(models), error: null };
      }
    }
  } catch (error) {
    return { models: [], error: describeCatalogError(error) };
  }
}

function describeCatalogError(error: unknown): string {
  const status = Number((error as { statusCode?: unknown })?.statusCode ?? 0);
  if (status === 401 || status === 403) return 'A chave foi recusada pelo provedor. Confira se copiou a chave inteira.';
  if (status === 429) return 'O provedor recusou por limite de uso. Tente de novo em instantes.';
  if (status >= 500) return 'O provedor está com problemas agora. Tente de novo em instantes.';
  const message = String((error as { message?: unknown })?.message ?? '');
  if (/abort|timeout/i.test(message)) return 'O provedor demorou demais para responder.';
  return 'Não foi possível buscar a lista. Verifique a sua conexão e a chave.';
}
