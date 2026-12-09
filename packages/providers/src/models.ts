import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import { createOpenAI } from '@ai-sdk/openai';
import { createVercel } from '@ai-sdk/vercel';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { generateText, streamText, type LanguageModel, type ModelMessage } from 'ai';
import type { ProviderId } from '@vibeforge/shared';

export interface ModelConfig {
  provider: ProviderId;
  model: string;
  apiKey: string;
}

/** Cria o modelo de linguagem de um provedor. Nenhuma chamada de rede acontece aqui. */
export function createLanguageModel({ provider, model, apiKey }: ModelConfig): LanguageModel {
  switch (provider) {
    case 'gemini':
      return createGoogle({ apiKey })(model);
    case 'groq':
      return createGroq({ apiKey })(model);
    case 'openrouter':
      return createOpenRouter({ apiKey, compatibility: 'strict' }).chat(model);
    case 'claude':
      // Chave de API da plataforma da Anthropic (cobrança por uso). Nunca o login da assinatura do Claude.
      return createAnthropic({ apiKey })(model);
    case 'openai':
      // Chave de API da plataforma da OpenAI. A assinatura do ChatGPT não vale aqui.
      return createOpenAI({ apiKey })(model);
    case 'v0':
      return createVercel({ apiKey })(model);
    case 'claude-code':
    case 'codex':
      // Programas de assinatura: rodam por processo, não por chave de API. Veja local-agent.ts e codex-agent.ts.
      throw new Error('O agente local não usa chave de API.');
  }
}

/** Uma imagem anexada, já lida do disco. */
export interface TurnImage {
  data: Uint8Array;
  mime: string;
  name: string;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
  /** Imagens anexadas nesta mensagem (só no papel de quem pergunta). */
  images?: TurnImage[];
}

/**
 * Opções que pedem ao provedor para não raciocinar antes de responder.
 * É o que faz o nível Rápido ser realmente rápido: sem isto, modelos como o
 * Gemini 3.x pensam alguns segundos até escrever a primeira palavra.
 */
export function noThinkingOptions(provider: ProviderId, model: string): Record<string, Record<string, unknown>> | undefined {
  const id = model.toLowerCase();
  switch (provider) {
    case 'gemini':
      // Só as linhas Flash e Lite deixam desligar o raciocínio; as Pro sempre pensam.
      return /flash|lite/.test(id) ? { google: { thinkingConfig: { thinkingBudget: 0 } } } : undefined;
    case 'openai':
      return /mini|nano|^gpt-[45]/.test(id) ? { openai: { reasoningEffort: 'minimal' } } : undefined;
    default:
      return undefined;
  }
}

/** O provedor recusou justamente a opção de desligar o raciocínio? Então vale repetir sem ela. */
function rejectedThinkingOption(error: unknown): boolean {
  if (findStatus(error) !== 400) return false;
  return /thinking|reasoning|budget|thought/i.test(collectMessages(error));
}

export interface StreamChatOptions {
  model: LanguageModel;
  system?: string;
  history: ChatTurn[];
  maxOutputTokens?: number;
  abortSignal?: AbortSignal;
  /** Tempo sem nenhum sinal do provedor antes de desistir. */
  stallMs?: number;
  /** Tempo pensando sem produzir texto antes de desistir. */
  thinkingMs?: number;
  /** Pedido ao provedor para não raciocinar. Usado no nível Rápido. */
  providerOptions?: Record<string, Record<string, unknown>>;
}

/**
 * Transmite a resposta do modelo pedaço a pedaço.
 * Erros do provedor (chave inválida, cota, rede) são lançados, nunca engolidos.
 */
/** Texto da resposta, ou o aviso de que o modelo está raciocinando antes de escrever. */
export type ChatChunk = { type: 'text'; text: string } | { type: 'thinking' };

export async function* streamChat(options: StreamChatOptions): AsyncGenerator<ChatChunk> {
  const messages: ModelMessage[] = options.history.map((turn) =>
    turn.role === 'user' && turn.images && turn.images.length > 0
      ? {
          role: 'user',
          content: [
            ...(turn.content ? [{ type: 'text' as const, text: turn.content }] : []),
            ...turn.images.map((image) => ({ type: 'image' as const, image: image.data, mediaType: image.mime })),
          ],
        }
      : { role: turn.role, content: turn.content },
  );

  // Sem isto, um provedor que para de responder deixa a conversa pendurada para sempre.
  const stallMs = options.stallMs ?? 60_000;
  const thinkingMs = options.thinkingMs ?? 150_000;
  const watchdog = new AbortController();
  const signals = [watchdog.signal, options.abortSignal].filter(Boolean) as AbortSignal[];
  let giveUp: string | null = null;
  let lastSignal = Date.now();
  const startedAt = Date.now();
  let sawText = false;

  const timer = setInterval(() => {
    if (Date.now() - lastSignal > stallMs) {
      giveUp = 'O provedor parou de responder no meio do caminho.';
      watchdog.abort();
    } else if (!sawText && Date.now() - startedAt > thinkingMs) {
      giveUp = 'O modelo passou muito tempo pensando e não escreveu nada. Tente um modelo mais leve.';
      watchdog.abort();
    }
  }, 1000);

  let providerOptions = options.providerOptions;
  let sawAnything = false;

  try {
    const start = () =>
      streamText({
        model: options.model,
        system: options.system,
        messages,
        maxOutputTokens: options.maxOutputTokens ?? 4096,
        maxRetries: 1,
        abortSignal: AbortSignal.any(signals),
        ...(providerOptions ? { providerOptions: providerOptions as never } : {}),
      });

    const result = start();
    for await (const part of result.fullStream) {
      lastSignal = Date.now();
      if (part.type === 'text-delta') {
        sawText = true;
        sawAnything = true;
        yield { type: 'text', text: part.text };
      } else if (part.type === 'reasoning-start') {
        // O modelo está raciocinando: ainda não há texto, mas ele não travou.
        sawAnything = true;
        yield { type: 'thinking' };
      } else if (part.type === 'error') {
        throw part.error instanceof Error ? part.error : new Error(String(part.error));
      } else if (part.type === 'abort') {
        throw new Error(giveUp ?? 'Resposta interrompida.');
      }
    }
    if (giveUp) throw new Error(giveUp);
  } catch (error) {
    if (giveUp) throw new Error(giveUp);
    // Recusa da opção pode aparecer só ao puxar o fluxo: repete limpo, sem nada entregue ainda.
    if (providerOptions && !sawAnything && rejectedThinkingOption(error)) {
      yield* streamChat({ ...options, providerOptions: undefined });
      return;
    }
    throw error;
  } finally {
    clearInterval(timer);
  }
}

/**
 * O SDK embrulha a falha do provedor (RetryError guarda em `lastError`/`errors`, e `cause` encadeia),
 * então o código HTTP precisa ser procurado na cadeia inteira, não só no erro de fora.
 */
function findStatus(error: unknown, depth = 0): number {
  if (depth > 6 || typeof error !== 'object' || error === null) return 0;
  const candidate = error as { statusCode?: unknown; cause?: unknown; lastError?: unknown; errors?: unknown };
  const status = Number(candidate.statusCode);
  if (Number.isFinite(status) && status > 0) return status;
  const nested: unknown[] = [candidate.cause, candidate.lastError, ...(Array.isArray(candidate.errors) ? candidate.errors : [])];
  for (const inner of nested) {
    const found = findStatus(inner, depth + 1);
    if (found) return found;
  }
  return 0;
}

/** Junta as mensagens da cadeia, para reconhecer erros que o provedor não devolve com código próprio. */
function collectMessages(error: unknown, depth = 0): string {
  if (depth > 6 || typeof error !== 'object' || error === null) return '';
  const candidate = error as { message?: unknown; responseBody?: unknown; cause?: unknown; lastError?: unknown; errors?: unknown };
  const parts = [String(candidate.message ?? ''), String(candidate.responseBody ?? '')];
  const nested: unknown[] = [candidate.cause, candidate.lastError, ...(Array.isArray(candidate.errors) ? candidate.errors : [])];
  for (const inner of nested) parts.push(collectMessages(inner, depth + 1));
  return parts.join(' ');
}

/** Converte um erro de provedor numa frase curta e segura para mostrar ao usuário (sem chaves nem respostas brutas). */
export function describeProviderError(error: unknown): string {
  const status = findStatus(error);
  const text = collectMessages(error).toLowerCase();
  const modelProblem = /model|modelo/.test(text) && /not found|not exist|unsupported|invalid|unknown|no such/.test(text);

  if (status === 401 || status === 403) return 'A chave de API foi recusada pelo provedor. Confira a chave nas configurações.';
  if (status === 404 || modelProblem) return 'O provedor não reconheceu esse modelo. Escolha um da lista nas configurações.';
  if (status === 402) return 'O provedor recusou por falta de crédito ou de pagamento na conta.';
  if (status === 429) return 'O provedor recusou por limite de uso (cota). Tente mais tarde ou use outro provedor.';
  if (status === 529) return 'O provedor está sobrecarregado no momento. Tente de novo em instantes.';
  if (status === 400) return 'O provedor recusou o pedido. Confira o modelo escolhido nas configurações.';
  if (status >= 500) return 'O provedor está com problemas no momento. Tente de novo em instantes.';
  if (/timeout|timed out|aborted due to timeout|etimedout/i.test(text)) {
    return 'O provedor demorou demais para responder. Pode ser a conexão, ou um modelo mais lento.';
  }
  if (/abort|interrompida/i.test(text)) return 'Resposta interrompida.';
  if (/fetch failed|network|enotfound|econnrefused|timeout/.test(text)) {
    return 'Não foi possível falar com o provedor. Verifique a sua conexão com a internet.';
  }
  return 'Não foi possível obter resposta do provedor. Verifique a conexão e as configurações.';
}

/**
 * Diz se a falha é definitiva (chave ou modelo errados) ou passageira (lentidão, provedor fora do ar).
 * Só a definitiva deve tirar a IA do time: demora não é motivo para desconectar algo que funciona.
 */
export function isFatalProviderError(error: unknown): boolean {
  const status = findStatus(error);
  if (status === 401 || status === 403 || status === 404) return true;
  const text = collectMessages(error).toLowerCase();
  return /model|modelo/.test(text) && /not found|not exist|unsupported|invalid|unknown|no such/.test(text);
}

export interface ModelCheck {
  ok: boolean;
  latencyMs: number;
  error: string | null;
  /** Verdadeiro quando a IA realmente não dá para usar, e não apenas demorou. */
  fatal: boolean;
}

/**
 * Teste mínimo: confirma que a chave e o modelo respondem e mede o tempo.
 * Usa poucos tokens de propósito, para não gastar a cota do usuário.
 */
export async function checkModel(model: LanguageModel, timeoutMs = 60_000): Promise<ModelCheck> {
  const started = performance.now();
  try {
    // O orçamento precisa caber o raciocínio dos modelos que pensam antes de responder:
    // com um teto apertado eles gastam tudo pensando e não sobra texto.
    await generateText({
      model,
      prompt: 'Responda apenas com a palavra: ok',
      maxOutputTokens: 512,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(timeoutMs),
    });
    // O que se quer saber aqui é se a chave e o modelo respondem. Resposta curta ou vazia
    // não é problema: o provedor aceitou o pedido.
    return { ok: true, latencyMs: Math.round(performance.now() - started), error: null, fatal: false };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - started),
      error: describeProviderError(error),
      fatal: isFatalProviderError(error),
    };
  }
}
