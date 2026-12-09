import {
  TOKEN_HEADER,
  type ChatMessage,
  type ChatStreamEvent,
  type Attachment,
  type Conversation,
  type FolderListing,
  type MemoryMetrics,
  type MemoryView,
  type ProviderId,
  type ModelCatalog,
  type ProviderSettingsInput,
  type RoutingMode,
  type RoutingSettings,
  type SettingsSnapshot,
  type TeamLive,
} from '@vibeforge/shared';

const token = document.querySelector<HTMLMetaElement>('meta[name="vibeforge-token"]')?.content ?? '';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', [TOKEN_HEADER]: token, ...init.headers },
    });
  } catch {
    throw new ApiError('Sem conexão com o servidor do VibeForge. Ele está rodando?', 0);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(body.error ?? `Erro ${res.status}`, res.status);
  }
  return res.json() as Promise<T>;
}

export const api = {
  listConversations: () => request<Conversation[]>('/api/conversations'),
  createConversation: () => request<Conversation>('/api/conversations', { method: 'POST', body: '{}' }),
  listMessages: (id: string) => request<ChatMessage[]>(`/api/conversations/${encodeURIComponent(id)}/messages`),
  getSettings: () => request<SettingsSnapshot>('/api/settings'),
  saveProvider: (id: ProviderId, input: ProviderSettingsInput) =>
    request<SettingsSnapshot>(`/api/providers/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
  saveRouting: (routing: Pick<RoutingSettings, 'fast' | 'smart' | 'frontend' | 'workers'>) =>
    request<SettingsSnapshot>('/api/routing', { method: 'PUT', body: JSON.stringify(routing) }),
  checkProvider: (id: ProviderId) => request<SettingsSnapshot>(`/api/providers/${id}/check`, { method: 'POST', body: '{}' }),
  listModels: (id: ProviderId, apiKey?: string) =>
    request<ModelCatalog>(`/api/providers/${id}/models`, { method: 'POST', body: JSON.stringify(apiKey ? { apiKey } : {}) }),
  autoTeam: () => request<SettingsSnapshot>('/api/team/auto', { method: 'POST', body: '{}' }),
  /** Caminho vazio desliga o projeto. */
  listFolders: (path?: string) =>
    request<FolderListing>(`/api/folders${path ? `?path=${encodeURIComponent(path)}` : ''}`),
  initRepo: (path: string) =>
    request<{ root: string; files: number; gitignoreCreated: boolean; warning: string | null; settings: SettingsSnapshot }>(
      '/api/project/init',
      { method: 'POST', body: JSON.stringify({ path }) },
    ),
  saveProject: (path: string) => request<SettingsSnapshot>('/api/project', { method: 'PUT', body: JSON.stringify({ path }) }),
  getMemory: () => request<MemoryView>('/api/memory'),
  saveMemory: () =>
    request<{ branch: string | null; message: string; settings: SettingsSnapshot }>('/api/memory/save', { method: 'POST', body: '{}' }),
  getMetrics: () => request<MemoryMetrics>('/api/metrics'),
  teamLive: () => request<TeamLive>('/api/team/live'),
  /** Envia o arquivo como bytes crus: sem base64 inchando a memória. */
  upload: async (file: File): Promise<Attachment> => {
    const res = await fetch(`/api/uploads?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: { [TOKEN_HEADER]: token, 'Content-Type': 'application/octet-stream' },
      body: file,
    });
    if (!res.ok) throw new ApiError((await res.json().catch(() => ({}))).error ?? 'Não foi possível anexar o arquivo.', res.status);
    return res.json() as Promise<Attachment>;
  },
  /**
   * Busca o anexo com o token e devolve um endereço blob: para a tela. Um <img> com
   * /api/... direto não mandaria o token, e o token não deve ir na URL.
   */
  uploadBlobUrl: async (id: string): Promise<string> => {
    const res = await fetch(`/api/uploads/${id}`, { headers: { [TOKEN_HEADER]: token } });
    if (!res.ok) throw new ApiError('Não foi possível abrir o anexo.', res.status);
    return URL.createObjectURL(await res.blob());
  },
  buildMap: () =>
    request<{ branch: string | null; message: string; settings: SettingsSnapshot }>('/api/memory/map', { method: 'POST', body: '{}' }),
  /** Comando vazio desliga a verificação. */
  saveCheck: (command: string) =>
    request<SettingsSnapshot>('/api/project/check', { method: 'PUT', body: JSON.stringify({ command }) }),
};

export type ChatRequest =
  | { kind: 'message'; conversationId: string; content: string; mode: RoutingMode; attachmentIds?: string[] }
  | { kind: 'regenerate'; conversationId: string; mode: RoutingMode };

/** Envia uma mensagem (ou pede outra resposta) e chama `onEvent` para cada evento transmitido pelo servidor. */
export async function streamChat(
  req: ChatRequest,
  onEvent: (event: ChatStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const base = `/api/conversations/${encodeURIComponent(req.conversationId)}`;
  const [path, body] =
    req.kind === 'message'
      ? [`${base}/messages`, { content: req.content, mode: req.mode, attachmentIds: req.attachmentIds ?? [] }]
      : [`${base}/regenerate`, { mode: req.mode }];
  let res: Response;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [TOKEN_HEADER]: token },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    if (signal.aborted) return;
    throw new ApiError('Sem conexão com o servidor do VibeForge. Ele está rodando?', 0);
  }
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(body.error ?? `Erro ${res.status}`, res.status);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (block.startsWith('data: ')) onEvent(JSON.parse(block.slice(6)) as ChatStreamEvent);
        boundary = buffer.indexOf('\n\n');
      }
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  }
}
