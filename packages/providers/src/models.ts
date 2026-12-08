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
      // Agente local: roda por processo, não por chave de API. Veja local-agent.ts.
      throw new Error('O agente local não usa chave de API.');
  }
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface StreamChatOptions {
  model: LanguageModel;
  system?: string;
  history: ChatTurn[];
  maxOutputTokens?: number;
  abortSignal?: AbortSignal;
}

/**
 * Transmite a resposta do modelo pedaço a pedaço.
 * Erros do provedor (chave inválida, cota, rede) são lançados, nunca engolidos.
 */
export async function* streamChat(options: StreamChatOptions): AsyncGenerator<string> {
  const messages: ModelMessage[] = options.history.map((turn) => ({
    role: turn.role,
    content: turn.content,
  }));
  const result = streamText({
    model: options.model,
    system: options.system,
    messages,
    maxOutputTokens: options.maxOutputTokens ?? 4096,
    maxRetries: 1,
    abortSignal: options.abortSignal,
  });
  for await (const part of result.fullStream) {
    if (part.type === 'text-delta') yield part.text;
    else if (part.type === 'error') throw part.error instanceof Error ? part.error : new Error(String(part.error));
    else if (part.type === 'abort') throw new Error('Resposta interrompida.');
  }
}

/** Converte um erro de provedor numa frase curta e segura para mostrar ao usuário (sem chaves nem respostas brutas). */
export function describeProviderError(error: unknown): string {
  const status = typeof error === 'object' && error !== null && 'statusCode' in error ? Number(error.statusCode) : 0;
  if (status === 401 || status === 403) return 'A chave de API foi recusada pelo provedor. Confira a chave nas configurações.';
  if (status === 404) return 'O provedor não encontrou esse modelo. Confira o ID do modelo nas configurações.';
  if (status === 402) return 'O provedor recusou por falta de crédito ou de pagamento na conta.';
  if (status === 429) return 'O provedor recusou por limite de uso (cota). Tente mais tarde ou use outro provedor.';
  if (status === 529) return 'O provedor está sobrecarregado no momento. Tente de novo em instantes.';
  if (status >= 500) return 'O provedor está com problemas no momento. Tente de novo em instantes.';
  if (error instanceof Error && /abort|interrompida/i.test(error.message)) return 'Resposta interrompida.';
  return 'Não foi possível obter resposta do provedor. Verifique a conexão e as configurações.';
}

export interface ModelCheck {
  ok: boolean;
  latencyMs: number;
  error: string | null;
}

/**
 * Teste mínimo: confirma que a chave e o modelo respondem e mede o tempo.
 * Usa poucos tokens de propósito, para não gastar a cota do usuário.
 */
export async function checkModel(model: LanguageModel, timeoutMs = 20_000): Promise<ModelCheck> {
  const started = performance.now();
  try {
    const result = await generateText({
      model,
      prompt: 'Responda apenas com a palavra: ok',
      maxOutputTokens: 16,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Math.round(performance.now() - started);
    if (!result.text.trim()) return { ok: false, latencyMs, error: 'O modelo respondeu vazio.' };
    return { ok: true, latencyMs, error: null };
  } catch (error) {
    return { ok: false, latencyMs: Math.round(performance.now() - started), error: describeProviderError(error) };
  }
}
