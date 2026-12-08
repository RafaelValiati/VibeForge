import { z } from 'zod';

/** Provedores de modelo suportados na etapa 1. */
export const PROVIDER_IDS = ['gemini', 'groq', 'openrouter', 'claude'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];
export const providerIdSchema = z.enum(PROVIDER_IDS);

export interface ProviderInfo {
  label: string;
  keyUrl: string;
  modelHint: string;
  /** Cobrado por uso desde a primeira chamada: exige confirmação explícita para ativar. */
  paid: boolean;
}

export const PROVIDER_INFO: Record<ProviderId, ProviderInfo> = {
  gemini: {
    label: 'Google Gemini',
    keyUrl: 'https://aistudio.google.com/apikey',
    modelHint: 'ID de um modelo do seu plano, conforme o catálogo do Google AI Studio',
    paid: false,
  },
  groq: {
    label: 'Groq',
    keyUrl: 'https://console.groq.com/keys',
    modelHint: 'ID de um modelo listado em console.groq.com/docs/models',
    paid: false,
  },
  openrouter: {
    label: 'OpenRouter',
    keyUrl: 'https://openrouter.ai/keys',
    modelHint: 'openrouter/free usa só modelos gratuitos',
    paid: false,
  },
  claude: {
    label: 'Claude (Anthropic)',
    keyUrl: 'https://platform.claude.com/',
    modelHint: 'ID de um modelo Claude, por exemplo claude-sonnet-5-5 (lista em docs.claude.com)',
    paid: true,
  },
};

export type MessageRole = 'user' | 'assistant';

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: MessageRole;
  content: string;
  provider: ProviderId | null;
  model: string | null;
  createdAt: number;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface ProviderStatus extends ProviderInfo {
  id: ProviderId;
  enabled: boolean;
  model: string | null;
  hasKey: boolean;
  active: boolean;
}

export const createConversationSchema = z.object({
  title: z.string().trim().max(120).optional(),
});

export const sendMessageSchema = z.object({
  content: z.string().trim().min(1).max(20_000),
});

export const providerSettingsSchema = z.object({
  enabled: z.boolean(),
  model: z.string().trim().min(1).max(200),
  /** Ausente = mantém a chave atual. String vazia = apaga a chave. */
  apiKey: z.string().trim().max(500).optional(),
  active: z.boolean().optional(),
  /** Obrigatório para habilitar um provedor pago: o usuário confirma que entende a cobrança por uso. */
  paidAcknowledged: z.boolean().optional(),
});
export type ProviderSettingsInput = z.infer<typeof providerSettingsSchema>;

/** Eventos enviados pelo servidor durante o streaming de uma resposta (Server-Sent Events). */
export type ChatStreamEvent =
  | { type: 'start'; userMessage: ChatMessage; assistantMessageId: string }
  | { type: 'delta'; text: string }
  | { type: 'done'; message: ChatMessage }
  | { type: 'error'; message: string };

export const TOKEN_HEADER = 'x-vibeforge-token';
