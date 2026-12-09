import {
  TOKEN_HEADER,
  type ChatMessage,
  type ChatStreamEvent,
  type Attachment,
  type Conversation,
  type FolderListing,
  type CreateProjectInput,
  type MemoryMetrics,
  type MemoryView,
  type Operation,
  type OperationDiff,
  type Project,
  type ProjectOverview,
  type TraceFile,
  type TraceSummary,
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

const post = <T>(path: string, body: unknown = {}) => request<T>(path, { method: 'POST', body: JSON.stringify(body) });
const project = (id: string, suffix = '') => `/api/projects/${encodeURIComponent(id)}${suffix}`;

/** Resultado de aplicar, desfazer ou descartar: a operação como ficou e a tela do projeto atualizada. */
export interface OperationResult {
  operation: Operation;
  overview: ProjectOverview;
}

export const api = {
  listConversations: () => request<Conversation[]>('/api/conversations'),
  createConversation: (projectId: string | null) => post<Conversation>('/api/conversations', projectId ? { projectId } : {}),
  moveConversation: (id: string, projectId: string | null) =>
    request<Conversation>(`/api/conversations/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ projectId }) }),
  listMessages: (id: string) => request<ChatMessage[]>(`/api/conversations/${encodeURIComponent(id)}/messages`),
  getSettings: () => request<SettingsSnapshot>('/api/settings'),
  saveProvider: (id: ProviderId, input: ProviderSettingsInput) =>
    request<SettingsSnapshot>(`/api/providers/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
  saveRouting: (routing: Pick<RoutingSettings, 'fast' | 'smart' | 'frontend' | 'workers'>) =>
    request<SettingsSnapshot>('/api/routing', { method: 'PUT', body: JSON.stringify(routing) }),
  checkProvider: (id: ProviderId) => post<SettingsSnapshot>(`/api/providers/${id}/check`),
  listModels: (id: ProviderId, apiKey?: string) => post<ModelCatalog>(`/api/providers/${id}/models`, apiKey ? { apiKey } : {}),
  autoTeam: () => post<SettingsSnapshot>('/api/team/auto'),
  listFolders: (path?: string) =>
    request<FolderListing>(`/api/folders${path ? `?path=${encodeURIComponent(path)}` : ''}`),
  teamLive: () => request<TeamLive>('/api/team/live'),

  // ---------- Projetos ----------

  listProjects: () => request<Project[]>('/api/projects'),
  createProject: (input: CreateProjectInput) => post<Project>('/api/projects', input),
  getProject: (id: string) => request<ProjectOverview>(project(id)),
  updateProject: (id: string, patch: { name?: string; checkCommand?: string; autoCheck?: boolean; autoApply?: boolean }) =>
    request<ProjectOverview>(project(id), { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteProject: (id: string) => request<{ ok: true }>(project(id), { method: 'DELETE' }),
  openFolder: (id: string) => post<{ ok: true }>(project(id, '/open-folder')),
  startImport: (name: string) => post<{ id: string }>('/api/projects/import', { name }),
  /** Um arquivo da pasta arrastada, como bytes crus. */
  importFile: async (importId: string, path: string, file: Blob): Promise<{ ok: boolean; skipped?: boolean; error?: string }> => {
    const res = await fetch(`/api/projects/import/${encodeURIComponent(importId)}?path=${encodeURIComponent(path)}`, {
      method: 'PUT',
      headers: { [TOKEN_HEADER]: token, 'Content-Type': 'application/octet-stream' },
      body: file,
    });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; skipped?: boolean; error?: string };
    if (res.status === 404 || res.status === 413) throw new ApiError(body.error ?? 'A cópia parou.', res.status);
    return { ok: Boolean(body.ok), skipped: body.skipped, error: body.error };
  },
  finishImport: (importId: string) =>
    post<{ project: Project; files: number; skipped: number; refused: string[] }>(`/api/projects/import/${encodeURIComponent(importId)}/finish`),
  getMemory: (id: string) => request<MemoryView>(project(id, '/memory')),
  saveMemory: (id: string) => post<{ branch: string | null; message: string; overview: ProjectOverview }>(project(id, '/memory/save')),
  buildMap: (id: string) => post<{ branch: string | null; message: string; overview: ProjectOverview }>(project(id, '/memory/map')),
  getMetrics: (id: string) => request<MemoryMetrics>(project(id, '/metrics')),
  listOperations: (id: string) => request<Operation[]>(project(id, '/operations')),
  operationDiff: (id: string, op: string) => request<OperationDiff>(project(id, `/operations/${encodeURIComponent(op)}/diff`)),
  applyOperation: (id: string, op: string) => post<OperationResult>(project(id, `/operations/${encodeURIComponent(op)}/apply`)),
  undoOperation: (id: string, op: string) => post<OperationResult>(project(id, `/operations/${encodeURIComponent(op)}/undo`)),
  discardOperation: (id: string, op: string) => post<OperationResult>(project(id, `/operations/${encodeURIComponent(op)}/discard`)),
  /** O Claude conserta a entrega: mais um commit na mesma branch. */
  fixOperation: (id: string, op: string, note?: string) =>
    post<OperationResult>(project(id, `/operations/${encodeURIComponent(op)}/fix`), note ? { note } : {}),

  // ---------- Rastros ----------

  listTraces: (projectId?: string | null) => request<TraceSummary[]>(`/api/traces${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`),
  getTrace: (id: string) => request<TraceFile>(`/api/traces/${encodeURIComponent(id)}`),

  // ---------- Anexos ----------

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
