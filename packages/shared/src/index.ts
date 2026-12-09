import { z } from 'zod';

/** IAs que o VibeForge sabe usar: por chave de API, ou por um agente já instalado no computador. */
export const PROVIDER_IDS = ['gemini', 'groq', 'openrouter', 'claude', 'openai', 'v0', 'claude-code', 'codex'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];
export const providerIdSchema = z.enum(PROVIDER_IDS);

export interface ProviderInfo {
  label: string;
  keyUrl: string;
  modelHint: string;
  /** Cobrado por uso desde a primeira chamada: exige confirmação explícita para ativar. */
  paid: boolean;
  /**
   * 'api': o VibeForge chama o provedor com uma chave de API.
   * 'local': o VibeForge executa um programa já instalado no computador, que cuida do próprio login.
   *          O VibeForge nunca lê, guarda nem repassa as credenciais desse programa.
   */
  kind: 'api' | 'local';
}

/** Um modelo que a chave do usuário realmente pode usar. */
export interface ModelOption {
  id: string;
  label: string;
  /** Sem custo por uso no provedor. */
  free?: boolean;
  /** Responde praticamente na hora: bom para o papel de Rápido. */
  fast?: boolean;
}

export interface ModelCatalog {
  models: ModelOption[];
  /** Preenchido quando não deu para consultar; a lista vem vazia. */
  error: string | null;
}

export const listModelsSchema = z.object({
  /** Permite ver a lista antes de salvar a chave. Ausente: usa a chave já salva. */
  apiKey: z.string().trim().max(500).optional(),
});

/** Estado de um agente instalado no computador. */
export interface LocalAgentStatus {
  installed: boolean;
  version: string | null;
  /** Por que não dá para usar agora, em linguagem simples. */
  problem: string | null;
}

export const PROVIDER_INFO: Record<ProviderId, ProviderInfo> = {
  gemini: {
    kind: 'api',
    label: 'Google Gemini',
    keyUrl: 'https://aistudio.google.com/apikey',
    modelHint: 'ID de um modelo do seu plano, conforme o catálogo do Google AI Studio',
    paid: false,
  },
  groq: {
    kind: 'api',
    label: 'Groq',
    keyUrl: 'https://console.groq.com/keys',
    modelHint: 'ID de um modelo listado em console.groq.com/docs/models',
    paid: false,
  },
  openrouter: {
    kind: 'api',
    label: 'OpenRouter',
    keyUrl: 'https://openrouter.ai/keys',
    modelHint: 'openrouter/free usa só modelos gratuitos',
    paid: false,
  },
  claude: {
    kind: 'api',
    label: 'Claude (Anthropic)',
    keyUrl: 'https://platform.claude.com/',
    modelHint: 'ID de um modelo Claude, por exemplo claude-sonnet-5-5 (lista em docs.claude.com)',
    paid: true,
  },
  openai: {
    kind: 'api',
    label: 'OpenAI (GPT)',
    keyUrl: 'https://platform.openai.com/api-keys',
    modelHint: 'ID de um modelo da sua conta, listado em platform.openai.com/docs/models',
    paid: true,
  },
  v0: {
    kind: 'api',
    label: 'Vercel v0',
    keyUrl: 'https://v0.dev/chat/settings/keys',
    modelHint: 'Especialista em interfaces React, por exemplo v0-1.5-md',
    paid: true,
  },
  'claude-code': {
    kind: 'local',
    label: 'Claude pela assinatura',
    keyUrl: 'https://code.claude.com/docs/en/quickstart',
    modelHint: 'Apelido do modelo: sonnet, opus ou fable',
    // Não cobra por uso: quem paga é a assinatura em que você fez login no programa.
    paid: false,
  },
  codex: {
    kind: 'local',
    label: 'GPT pela assinatura',
    keyUrl: 'https://learn.chatgpt.com/docs/codex/cli',
    modelHint: 'Use "padrao" para o modelo que o Codex já usa, ou o ID de um modelo do seu plano',
    // Não cobra por uso: com login pelo ChatGPT, o uso entra no plano Plus/Pro do usuário.
    paid: false,
  },
};

/** Executa o Claude Code instalado no computador, com o login que você já fez nele. */
export const LOCAL_AGENT_ID = 'claude-code' satisfies ProviderId;
export const LOCAL_AGENT_MODELS = ['sonnet', 'opus', 'fable'] as const;

/** Programas de assinatura que rodam no computador do usuário. */
export const LOCAL_PROVIDERS = ['claude-code', 'codex'] as const;
export type LocalProviderId = (typeof LOCAL_PROVIDERS)[number];

/** "padrao" deixa o Codex usar o modelo que já está configurado nele. */
export const CODEX_DEFAULT_MODEL = 'padrao';
/** IDs aceitos para o Codex: vão para a linha de comando, então nada além de letras, números, ponto e hífen. */
export const CODEX_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Valida o modelo escolhido para um programa local. Devolve a mensagem de erro, ou null se estiver certo. */
export function localModelProblem(provider: LocalProviderId, model: string): string | null {
  if (provider === 'claude-code') {
    return (LOCAL_AGENT_MODELS as readonly string[]).includes(model) ? null : `Escolha um modelo: ${LOCAL_AGENT_MODELS.join(', ')}.`;
  }
  return model === CODEX_DEFAULT_MODEL || CODEX_MODEL_PATTERN.test(model)
    ? null
    : 'Use "padrao" ou um ID de modelo só com letras, números, ponto e hífen.';
}

export function isLocalProvider(id: ProviderId): id is LocalProviderId {
  return (LOCAL_PROVIDERS as readonly string[]).includes(id);
}

export type MessageRole = 'user' | 'assistant';

/** Nível de modelo: rápido (barato, veloz) ou inteligente (forte, caro). */
export const TIERS = ['fast', 'smart', 'frontend'] as const;
export type Tier = (typeof TIERS)[number];
export const TIER_LABEL: Record<Tier, string> = { fast: 'Rápido', smart: 'Inteligente', frontend: 'Especialista em interface' };

export type Skill = 'chat' | 'planning' | 'code' | 'frontend';

/** O que o VibeForge sabe sobre um modelo, a partir do nome (sem gastar cota). */
export interface ModelProfile {
  family: string;
  /** 1 a 5: capacidade de raciocínio. */
  strength: number;
  /** 1 a 5: velocidade esperada (substituída pela medida, quando houver). */
  speed: number;
  skills: Skill[];
}

export interface ModelHealth {
  model: string;
  ok: boolean;
  latencyMs: number;
  error: string | null;
  /** Falha definitiva (chave ou modelo errados). Só ela tira a IA do time. */
  fatal: boolean;
  checkedAt: number;
}

/** Histórico real de uso de um modelo. */
export interface ModelStats {
  answers: number;
  failures: number;
  /** Vezes em que o modelo rápido pediu ajuda ao inteligente. */
  escalations: number;
  /** Vezes em que o usuário pediu para refazer uma resposta deste modelo. */
  redone: number;
  /** Tempo médio até o primeiro trecho de texto, em ms. */
  avgFirstTokenMs: number | null;
}

/** Como o usuário quer que a próxima mensagem seja roteada. */
export const ROUTING_MODES = ['auto', 'fast', 'smart'] as const;
export type RoutingMode = (typeof ROUTING_MODES)[number];

/** Um arquivo ou imagem anexado numa mensagem. */
export interface Attachment {
  id: string;
  name: string;
  kind: 'image' | 'text';
  mime: string;
  bytes: number;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: MessageRole;
  content: string;
  provider: ProviderId | null;
  model: string | null;
  /** Nível que respondeu (só em respostas da IA). */
  tier: Tier | null;
  /** Por que esse nível foi escolhido, em linguagem simples. */
  routeReason: string | null;
  createdAt: number;
  /** Arquivos e imagens que foram junto com a mensagem. */
  attachments: Attachment[];
}

export interface Conversation {
  id: string;
  title: string;
  /** Null: conversa solta, sem projeto. */
  projectId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ProviderStatus extends ProviderInfo {
  id: ProviderId;
  enabled: boolean;
  model: string | null;
  /** Todos os modelos liberados nesta IA (o principal primeiro). O orquestrador troca entre eles por tarefa. */
  models: string[];
  hasKey: boolean;
  /** Habilitado e pronto (com chave, ou com o programa local instalado): pode receber mensagens. */
  ready: boolean;
  /** Só para provedores locais. */
  local: LocalAgentStatus | null;
  profile: ModelProfile | null;
  health: ModelHealth | null;
  stats: ModelStats | null;
}

/** Qual provedor faz o papel de cada nível. */
export interface RoutingSettings {
  fast: ProviderId | null;
  smart: ProviderId | null;
  frontend: ProviderId | null;
  /** Verdadeiro: o VibeForge remonta o time sozinho quando as IAs mudam. Falso: o usuário escolheu à mão. */
  auto: boolean;
  /** Quantas IAs executam pedaços ao mesmo tempo. Três é o ponto em que coordenar ainda compensa. */
  workers: number;
}

export const routingSettingsSchema = z.object({
  fast: providerIdSchema.nullable(),
  smart: providerIdSchema.nullable(),
  frontend: providerIdSchema.nullable().default(null),
  workers: z.number().int().min(1).max(4).default(3),
});

/** O projeto em que a equipe trabalha: uma pasta com repositório git. */
export interface ProjectStatus {
  path: string;
  /** Presente quando a pasta está pronta para uso. */
  name: string | null;
  branch: string | null;
  head: string | null;
  /** Mudanças ainda não commitadas: ficam de fora, porque a equipe parte do último commit. */
  uncommitted: number;
  /** Por que não dá para usar a pasta agora, em linguagem simples. */
  error: string | null;
  /** Comando que confere o trabalho da equipe antes da revisão. Null: desligada. */
  checkCommand: string | null;
  /** O que o VibeForge sugere, olhando o projeto. Só uma sugestão: quem liga é o usuário. */
  suggestedCheck: string | null;
  /** A checagem só de tipos que roda sozinha quando não há comando escolhido. Null: nenhuma segura. */
  autoCheckCommand: string | null;
  /** A memória do projeto (.vibeforge/memoria.md). Null quando a pasta não está acessível. */
  memory: {
    exists: boolean;
    entries: number;
    pending: number;
    /** Pastas do projeto no mapa, e quantas já têm a frase que diz o que mora ali. */
    mapFolders: number;
    mapDescribed: number;
  } | null;
}

/** A memória como está agora, com o que ainda espera a próxima entrega. */
export interface MemoryView {
  exists: boolean;
  /** O arquivo na pasta do projeto, como está agora. */
  text: string;
  pending: Array<{ kind: 'remember' | 'forget'; text: string; createdAt: number }>;
}

export interface MetricsGroup {
  responses: number;
  avgProjectReads: number;
  avgInputChars: number;
  avgMemoryChars: number;
  avgPiecePromptChars: number;
  teamResponses: number;
  regenerateRate: number;
}

/** Respostas do Inteligente com e sem memória, para ver se ela economiza de verdade. */
export interface MemoryMetrics {
  since: number;
  withMemory: MetricsGroup;
  withoutMemory: MetricsGroup;
}

export const foldersSchema = z.object({ path: z.string().trim().max(1000).optional() });

export interface FolderEntry {
  name: string;
  path: string;
  isRepo: boolean;
  hidden: boolean;
}

export interface FolderListing {
  path: string;
  parent: string | null;
  entries: FolderEntry[];
  shortcuts: Array<{ name: string; path: string }>;
  error: string | null;
  /** Esta pasta já é um repositório git: dá para usar como projeto direto. */
  isRepo: boolean;
}

export interface SettingsSnapshot {
  providers: ProviderStatus[];
  routing: RoutingSettings;
  /** Explicação, em linguagem simples, de como o time foi montado. */
  teamNotes: string[];
}

export const createConversationSchema = z.object({
  title: z.string().trim().max(120).optional(),
  /** Em que projeto a sessão nasce. Sem: conversa solta. */
  projectId: z.string().uuid().nullable().optional(),
});

/** Leva a sessão para outro projeto (ou tira de todos, com null). */
export const moveConversationSchema = z.object({ projectId: z.string().uuid().nullable() });

// ---------- Projetos ----------

export const PROJECT_ORIGINS = ['pasta', 'copia', 'github', 'novo'] as const;
export type ProjectOrigin = (typeof PROJECT_ORIGINS)[number];

/** Um projeto do VibeForge: pasta com git, sessões, memória, verificação e histórico. */
export interface Project {
  id: string;
  name: string;
  path: string;
  origin: ProjectOrigin;
  checkCommand: string | null;
  /** Sem comando escolhido, usa sozinho uma checagem só de tipos. */
  autoCheck: boolean;
  /** Entrega que passa em tudo entra sozinha na branch (com desfazer). */
  autoApply: boolean;
  createdAt: number;
  openedAt: number;
  /** Entregas da equipe esperando você aplicar ou descartar. */
  waiting: number;
  sessions: number;
}

/** A tela do projeto: o cadastro e como a pasta está agora. */
export interface ProjectOverview {
  project: Project;
  status: ProjectStatus;
}

const projectName = z.string().trim().min(1).max(80);

/** Os jeitos de pôr um projeto no forge (a cópia arrastada tem rotas próprias, porque chega em partes). */
export const createProjectSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('pasta'),
    path: z.string().trim().min(1).max(1000),
    /** A pasta ainda não tem git: cria antes de usar. */
    init: z.boolean().default(false),
  }),
  z.object({ kind: z.literal('github'), url: z.string().trim().min(1).max(500), name: projectName.optional() }),
  z.object({ kind: z.literal('novo'), name: projectName }),
]);
export type CreateProjectInput = z.input<typeof createProjectSchema>;

export const importStartSchema = z.object({ name: projectName });

export const updateProjectSchema = z.object({
  name: projectName.optional(),
  /** Vazio desliga a verificação. */
  checkCommand: z.string().trim().max(500).optional(),
  autoCheck: z.boolean().optional(),
  autoApply: z.boolean().optional(),
});

/** "Consertar" numa entrega: o que a pessoa viu de errado (opcional). */
export const fixOperationSchema = z.object({ note: z.string().trim().max(2_000).optional() });

export const OPERATION_KINDS = ['entrega', 'memoria', 'antiga'] as const;
export const OPERATION_STATUSES = ['aguardando', 'aplicada', 'desfeita', 'descartada'] as const;
export type OperationKind = (typeof OPERATION_KINDS)[number];
export type OperationStatus = (typeof OPERATION_STATUSES)[number];

/** Um item do histórico do projeto: uma entrega numa branch e o que aconteceu com ela. */
export interface Operation {
  id: string;
  projectId: string;
  conversationId: string | null;
  kind: OperationKind;
  title: string;
  branch: string | null;
  files: number;
  check: 'passou' | 'falhou' | null;
  status: OperationStatus;
  /** Branch do usuário em que foi aplicada. */
  target: string | null;
  note: string | null;
  /** Quantas vezes o Claude foi chamado para esta entrega. */
  smartCalls: number;
  createdAt: number;
  updatedAt: number;
}

export interface DiffFile {
  path: string;
  status: 'novo' | 'alterado' | 'apagado' | 'renomeado';
  added: number;
  removed: number;
  binary: boolean;
  /** O trecho do diff deste arquivo, cortado quando é grande demais. */
  patch: string;
  truncated: boolean;
}

/** O que a entrega muda no projeto. */
export interface OperationDiff {
  files: DiffFile[];
  /** Mais arquivos do que cabem na tela: os primeiros vêm, o total diz quantos são. */
  totalFiles: number;
  truncated: boolean;
}

export const sendMessageSchema = z.object({
  /** Com anexo, a mensagem pode vir sem texto: o arquivo já diz do que se trata. */
  content: z.string().trim().max(20_000),
  mode: z.enum(ROUTING_MODES).default('auto'),
  attachmentIds: z.array(z.string().uuid()).max(6).default([]),
});

export const regenerateSchema = z.object({
  mode: z.enum(ROUTING_MODES).default('smart'),
});

export const providerSettingsSchema = z.object({
  enabled: z.boolean(),
  model: z.string().trim().min(1).max(200),
  /** Modelos extras liberados nesta IA, além do principal. */
  extraModels: z.array(z.string().trim().min(1).max(200)).max(8).default([]),
  /** Ausente = mantém a chave atual. String vazia = apaga a chave. */
  apiKey: z.string().trim().max(500).optional(),
  /** Obrigatório para habilitar um provedor pago: o usuário confirma que entende a cobrança por uso. */
  paidAcknowledged: z.boolean().optional(),
});
export type ProviderSettingsInput = z.infer<typeof providerSettingsSchema>;

/** O peso de um pedaço de trabalho, que decide qual modelo de cada IA atende. */
export const PIECE_WEIGHTS = ['leve', 'media', 'forte'] as const;
export type PieceWeight = (typeof PIECE_WEIGHTS)[number];

export type PieceStatus = 'waiting' | 'running' | 'retry' | 'done' | 'failed';

/** Um pedaço do trabalho dividido pelo orquestrador, como aparece na tela. */
export interface TeamPiece {
  id: string;
  title: string;
  weight: PieceWeight;
  status: PieceStatus;
  /** Quem está fazendo (ou fez) este pedaço. */
  label: string | null;
  model: string | null;
  error: string | null;
  /** Modo projeto: quantos arquivos este pedaço escreveu. */
  files: number | null;
}

/** Eventos enviados pelo servidor durante o streaming de uma resposta (Server-Sent Events). */
export type ChatStreamEvent =
  /** `userMessage` ausente quando é uma nova resposta para a mesma pergunta. */
  | { type: 'start'; userMessage: ChatMessage | null; assistantMessageId: string; replacedMessageId: string | null }
  /** Pode chegar mais de uma vez: quando o rápido pede ajuda ou um provedor falha, a resposta recomeça. */
  | { type: 'route'; tier: Tier; provider: ProviderId; model: string; reason: string }
  | { type: 'notice'; message: string }
  /** O orquestrador dividiu o pedido: estes são os pedaços, todos esperando. */
  | { type: 'team'; pieces: TeamPiece[] }
  /** Um pedaço mudou de situação. */
  | { type: 'piece'; piece: TeamPiece }
  /** O modelo começou a raciocinar: ainda não há texto, mas ele não travou. */
  | { type: 'thinking' }
  | { type: 'delta'; text: string }
  | { type: 'done'; message: ChatMessage }
  | { type: 'error'; message: string };

export const TOKEN_HEADER = 'x-vibeforge-token';

/** O papel de uma chamada em andamento. */
export type LiveRole = 'rapido' | 'inteligente' | 'interface' | 'executor' | 'conserto' | 'memoria';

export interface LiveCall {
  id: string;
  role: LiveRole;
  provider: ProviderId;
  label: string;
  model: string;
  /** O que ela está fazendo, em poucas palavras (o pedaço, por exemplo). */
  what: string | null;
  startedAt: number;
}

/** O time agora: quem está no rodízio do Rápido, quem é o próximo, e quem está trabalhando. */
export interface TeamLive {
  fastPool: Array<{ provider: ProviderId; label: string; model: string; next: boolean; inRotation: boolean }>;
  smart: { provider: ProviderId; label: string; model: string } | null;
  active: LiveCall[];
}

// ---------- Rastro (modo de desenvolvimento) ----------

export type TraceKind = 'inicio' | 'evento' | 'ia' | 'pedaco' | 'checagem' | 'juntar' | 'verificacao' | 'fim';

/** Um passo do rastro: `at` em ms desde o começo do pedido; o resto depende do tipo. */
export interface TraceEvent {
  at: number;
  kind: TraceKind;
  [field: string]: unknown;
}

export interface TraceMeta {
  /** resposta: um pedido no chat; conserto: o botão Consertar de uma entrega. */
  kind: 'resposta' | 'conserto';
  question: string;
  projectId: string | null;
  projectName: string | null;
  conversationId: string | null;
}

export interface TraceProblem {
  level: 'grave' | 'atencao';
  text: string;
  /** O que mudar no VibeForge (ou no pedido) para isso não se repetir. */
  tip: string;
}

/** O que deu certo e errado num pedido, calculado do rastro, sem IA. */
export interface TraceDiagnosis {
  totals: {
    ms: number;
    smartCalls: number;
    /** Texto mandado ao Claude (instrução + pedido): é o que gasta a cota dele. */
    smartInputChars: number;
    workerCalls: number;
    workerInputChars: number;
    outputChars: number;
    /** Arquivos que o Claude abriu por conta própria (Read, Glob, Grep). */
    smartReads: number;
  };
  pieces: Array<{ title: string; attempts: number; executors: string[]; outcome: 'feito' | 'falhou'; errors: string[] }>;
  checks: Array<{ command: string; ok: boolean; ms: number; stage: string }>;
  refused: string[];
  redoRounds: number;
  /** Arquivos que o Claude teve de escrever na revisão: trabalho que a equipe deveria ter entregado. */
  reviewFixes: number;
  problems: TraceProblem[];
}

export interface TraceSummary {
  id: string;
  startedAt: number;
  endedAt: number;
  status: 'andamento' | 'ok' | 'incompleta' | 'falhou' | 'parado';
  meta: TraceMeta;
  diagnosis: TraceDiagnosis;
}

export interface TraceFile extends TraceSummary {
  version: 1;
  events: TraceEvent[];
}
