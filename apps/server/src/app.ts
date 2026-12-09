import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir, platform, tmpdir } from 'node:os';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import {
  CooldownTracker,
  Rotation,
  clampWorkers,
  assembleTeam,
  buildPlan,
  decideRoute,
  isSmallTalk,
  profileFor,
  runRoutedChat,
  runTasks,
  chooseModel,
  divisionInstructions,
  mergeTeamFiles,
  parseFileBlocks,
  repairPrompt,
  ASKS_REMOVAL,
  MAX_PIECES,
  MAX_REDO_ROUNDS,
  applyReplacements,
  fixPrompt,
  proseOf,
  redoInstructions,
  shrinkProblem,
  type AttachedFile,
  MEMORY_PATH,
  SMART_MEMORY_BUDGET,
  WORKER_MEMORY_BUDGET,
  applyOps,
  applyPending,
  forget,
  memoryCommand,
  memoryUpdatePrompt,
  parseMemory,
  parseMemoryOps,
  remember,
  selectMemory,
  serializeMemory,
  trimMemory,
  withAgentBlock,
  MAP_BUDGET,
  buildMap,
  folderOf,
  mapDescriptions,
  MAP_BATCH,
  mapPrompt,
  parseMapDescriptions,
  selectMap,
  withMapDescriptions,
  type MapFolder,
  type CheckSummary,
  type Memory,
  type MemoryEntry,
  workerPrompt,
  type FileEdit,
  parseDivision,
  reviewRequest,
  WORKER_SYSTEM_PROMPT,
  type Candidate,
  type DivisionPiece,
  type PieceResult,
  type RoutedEvent,
  type RoutedResult,
  type RoutingPlan,
  type StreamRequest,
} from '@vibeforge/core';
import type { LanguageModel } from 'ai';
import { LOCAL_ACTOR, type Store } from '@vibeforge/db';
import {
  checkModel,
  createLanguageModel,
  listModels,
  createCodexAdapter,
  createLocalAgentAdapter,
  describeLocalAgentError,
  noThinkingOptions,
  type TurnImage,
  describeProviderError,
  streamChat,
  type LocalAgentAdapter,
  type ModelConfig,
  type SecretStore,
} from '@vibeforge/providers';
import {
  isLocalProvider,
  localModelProblem,
  type LocalProviderId,
  PROVIDER_IDS,
  PROVIDER_INFO,
  TOKEN_HEADER,
  createConversationSchema,
  listModelsSchema,
  providerIdSchema,
  foldersSchema,
  createProjectSchema,
  importStartSchema,
  moveConversationSchema,
  updateProjectSchema,
  fixOperationSchema,
  providerSettingsSchema,
  regenerateSchema,
  routingSettingsSchema,
  sendMessageSchema,
  type ChatMessage,
  type ChatStreamEvent,
  type Attachment,
  type LocalAgentStatus,
  type LiveCall,
  type LiveRole,
  type FolderListing,
  type MemoryMetrics,
  type MemoryView,
  type TeamLive,
  type ModelCatalog,
  type PieceWeight,
  type TeamPiece,
  type ProviderId,
  type Operation,
  type OperationDiff,
  type Project,
  type ProjectOrigin,
  type ProjectOverview,
  type ProjectStatus,
  type ProviderStatus,
  type RoutingMode,
  type RoutingSettings,
  type SettingsSnapshot,
} from '@vibeforge/shared';
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_FILES,
  Workbench,
  applyDelivery,
  branchTip,
  cleanImports,
  cloneProject,
  countChanged,
  createEmptyProject,
  defaultProjectsHome,
  deliveryDiff,
  discardBranch,
  finishImport,
  forgeBranches,
  isAncestor,
  mergeBase,
  receiveImportFile,
  startImport,
  undoDelivery,
  initRepo,
  inspectProject,
  listFolders,
  listWorkingFiles,
  readAtBase,
  readMemoryFile,
  staleNotes,
  projectSymbols,
  snapshotWorkingTree,
  suggestCheckCommand,
  safeCheckCommand,
  type ProjectInfo,
} from '@vibeforge/workspace';
import { MAX_IMAGE_BYTES, MAX_PER_MESSAGE, MAX_TEXT_BYTES, MAX_TEXT_IN_PROMPT, UploadStore, safeName, sniff } from './uploads.js';
import { CONTENT_SECURITY_POLICY, allowedHosts, tokensMatch } from './security.js';
import { Trace, TraceStore, clip, currentTrace, enterTrace } from './trace.js';

export const SYSTEM_PROMPT = `Você é o VibeForge, um parceiro de projeto para pessoas que constroem software conversando com IA.
Fale em português do Brasil, de forma simples e direta. Explique decisões técnicas sem jargão desnecessário.
Antes de propor algo grande, faça perguntas curtas para entender o objetivo. Seja honesto sobre riscos e limitações.`;

/** Versão enxuta para o nível rápido: instrução menor, resposta mais cedo. */
export const FAST_SYSTEM_PROMPT = `Você é o VibeForge, parceiro de projeto de quem constrói software conversando com IA.
Responda em português do Brasil, de forma curta e direta.`;

/** Diz a cada IA o papel dela no time, com os nomes de verdade. Curto: vai em toda mensagem. */
export function rolePrompt(tier: 'fast' | 'smart', team: { fast: string | null; smart: string | null; workers: string[] }): string {
  if (tier === 'fast') {
    return `Você é o Rápido do time do VibeForge: responde as mensagens simples na hora.${team.smart ? ` O que for complexo fica com o Inteligente (${team.smart}).` : ''}`;
  }
  const workers = team.workers.length > 0 ? ` A equipe que executa pedaços em paralelo: ${team.workers.join(', ')}.` : '';
  return `Você é o Inteligente do time do VibeForge: planeja, decide e revisa.${team.fast ? ` As mensagens simples ficam com o Rápido (${team.fast}).` : ''}${workers}`;
}

const HISTORY_LIMIT = 40;
/** O nível rápido lê só o fim da conversa: menos entrada, primeira palavra mais cedo. */
const FAST_HISTORY_LIMIT = 8;
const TOKEN_PLACEHOLDER = '__VIBEFORGE_TOKEN__';

export interface AppOptions {
  store: Store;
  secrets: SecretStore;
  token: string;
  port: number;
  /** Pasta com a interface compilada. Ausente = só API (modo desenvolvimento). */
  webDist?: string;
  /** Permite trocar a criação do modelo nos testes. */
  modelFactory?: (config: ModelConfig) => LanguageModel;
  /** Agente instalado no computador. Trocável nos testes. */
  localAgent?: LocalAgentAdapter;
  /** Onde ficam as cópias temporárias do projeto. Padrão: ~/.vibeforge/worktrees. */
  worktreesDir?: string;
  /** Onde ficam os anexos do chat. Padrão: ~/.vibeforge/anexos. */
  uploadsDir?: string;
  /** Onde ficam os projetos criados pelo forge (do zero, cópia, GitHub). Padrão: ~/VibeForge. */
  projectsDir?: string;
  /** Abre a pasta no gerenciador de arquivos. Trocável nos testes. */
  openFolder?: (path: string) => void;
  /** Onde ficam os rastros de cada pedido (modo de desenvolvimento). Padrão: ~/.vibeforge/rastros. */
  tracesDir?: string;
  /** Falso: não grava rastro nenhum. */
  tracing?: boolean;
  /** GPT pela assinatura, pelo Codex instalado no computador. Trocável nos testes. */
  codexAgent?: LocalAgentAdapter;
  /** Consulta a lista de modelos no provedor. Trocável nos testes. */
  catalog?: (provider: ProviderId, apiKey: string) => Promise<ModelCatalog>;
  /** Espera entre tentativas no mesmo provedor. Zero nos testes. */
  retryWaitMs?: (attempt: number) => number;
  /** Pasta vazia onde o agente local roda no modo conversa. */
  localAgentCwd?: string;
  logger?: boolean;
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const { store, secrets, token } = options;
  const makeModel = options.modelFactory ?? createLanguageModel;
  const workdir = options.localAgentCwd ?? tmpdir();
  const localAgents: Record<LocalProviderId, LocalAgentAdapter> = {
    'claude-code': options.localAgent ?? createLocalAgentAdapter(workdir),
    codex: options.codexAgent ?? createCodexAdapter(workdir),
  };
  const catalog = options.catalog ?? ((provider, apiKey) => listModels(provider, apiKey));

  // A detecção abre um processo, então o resultado vale por um tempo curto.
  const localCache = new Map<LocalProviderId, { status: LocalAgentStatus; at: number }>();
  const localStatus = async (provider: LocalProviderId, force = false): Promise<LocalAgentStatus> => {
    const cached = localCache.get(provider);
    if (!force && cached && Date.now() - cached.at < 30_000) return cached.status;
    const status = await localAgents[provider].detect().catch(
      (): LocalAgentStatus => ({ installed: false, version: null, problem: 'Não foi possível verificar o programa local.' }),
    );
    localCache.set(provider, { status, at: Date.now() });
    return status;
  };

  // Cada assinatura roda uma execução por vez, como alguém usando no terminal.
  // As filas são separadas: o Claude e o GPT podem trabalhar ao mesmo tempo.
  const localQueues = new Map<LocalProviderId, Promise<unknown>>();

  /** Roda um programa de assinatura respeitando a fila dele: uma execução por vez em cada um. */
  async function* fromLocal(
    provider: LocalProviderId,
    request: {
      model: string;
      system: string;
      history: Array<{ role: 'user' | 'assistant'; content: string }>;
      signal: AbortSignal;
      projectDir?: string;
      onToolUse?: (name: string) => void;
      readDirs?: string[];
      images?: string[];
    },
  ): AsyncGenerator<string> {
    const turn = (localQueues.get(provider) ?? Promise.resolve()).catch(() => undefined);
    let release = () => {};
    localQueues.set(provider, new Promise<void>((resolve) => (release = resolve)));
    await turn;
    try {
      yield* localAgents[provider].stream(request);
    } finally {
      release();
    }
  }
  const describeAnyError = (error: unknown) => describeLocalAgentError(error) ?? describeProviderError(error);
  const hosts = allowedHosts(options.port);
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 256 * 1024 });
  const uploadsFolder = () => options.uploadsDir ?? join(homedir(), '.vibeforge', 'anexos');
  const uploads = new UploadStore(uploadsFolder());
  // Anexo que subiu mas nunca foi enviado numa mensagem (a pessoa desistiu): sai do disco depois de um dia.
  app.addHook('onReady', async () => {
    const stale = await store.staleAttachments(LOCAL_ACTOR, Date.now() - 24 * 60 * 60 * 1000).catch(() => []);
    for (const row of stale) {
      await uploads.remove(row.id, row.ext);
      await store.deleteAttachment(LOCAL_ACTOR, row.id);
    }
  });
  // Anexo chega como bytes crus: sem multipart, sem base64 inchando a memória.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_request, body, done) => done(null, body));
  // Um POST sem corpo é legítimo nestas rotas; sem isto o parser devolve 400.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    const text = String(body).trim();
    if (!text) return done(null, {});
    try {
      done(null, JSON.parse(text));
    } catch {
      done(Object.assign(new Error('JSON inválido.'), { statusCode: 400 }), undefined);
    }
  });
  const cooldowns = new CooldownTracker();
  // Reparte as mensagens simples entre as IAs gratuitas, para somar os tetos por minuto.
  const rotation = new Rotation();

  // Quem está trabalhando agora, para o painel ao vivo.
  const live = new Map<string, LiveCall>();
  const startLive = (call: Omit<LiveCall, 'id' | 'startedAt'>) => {
    const id = randomUUID();
    live.set(id, { ...call, id, startedAt: Date.now() });
    return () => live.delete(id);
  };
  const labelOf = (provider: ProviderId) => PROVIDER_INFO[provider].label;
  const ROLE_OF_TIER: Record<'fast' | 'smart' | 'frontend', LiveRole> = { fast: 'rapido', smart: 'inteligente', frontend: 'interface' };

  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', 'no-store');
    if (!hosts.has(request.headers.host ?? '')) {
      return reply.code(403).send({ error: 'Host não permitido.' });
    }
    if (request.url.startsWith('/api/')) {
      const received = request.headers[TOKEN_HEADER];
      if (!tokensMatch(token, typeof received === 'string' ? received : undefined)) {
        return reply.code(401).send({ error: 'Token ausente ou inválido.' });
      }
    }
  });

  app.setErrorHandler((error, _request, reply) => {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(error);
    reply.code(status).send({ error: status >= 500 ? 'Erro interno.' : 'Requisição inválida.' });
  });

  // ---------- Saúde ----------

  app.get('/api/health', async () => ({ ok: true, version: '0.1.0' }));

  // ---------- Provedores e roteamento ----------

  async function providerStatuses(): Promise<ProviderStatus[]> {
    const [rows, healthMap, stats] = await Promise.all([
      store.listProviderSettings(LOCAL_ACTOR),
      store.listHealth(LOCAL_ACTOR),
      store.usageStats(LOCAL_ACTOR),
    ]);
    return Promise.all(
      PROVIDER_IDS.map(async (id) => {
        const row = rows.find((r) => r.provider === id);
        const enabled = row?.enabled ?? false;
        const info = PROVIDER_INFO[id];
        const local = isLocalProvider(id) ? await localStatus(id) : null;
        // Provedor de API precisa de chave; agente local precisa do programa instalado.
        const hasKey = info.kind === 'local' ? false : Boolean(await secrets.get(id).catch(() => null));
        const usable = info.kind === 'local' ? Boolean(local?.installed) : hasKey;
        const model = row?.model ?? null;
        // O principal primeiro, depois os extras, sem repetir.
        const models = model ? [model, ...(row?.extraModels ?? []).filter((m) => m !== model)] : [];
        const health = healthMap.get(id);
        return {
          id,
          ...info,
          enabled,
          model,
          models,
          hasKey,
          local,
          ready: enabled && usable,
          profile: model ? profileFor(id, model) : null,
          // Só vale o teste feito com o modelo configurado agora.
          health: health && health.model === model ? health : null,
          stats: model ? (stats.get(`${id}:${model}`) ?? null) : null,
        };
      }),
    );
  }

  /**
   * Estado das configurações. No modo automático, o time é remontado a cada consulta a partir dos perfis,
   * do teste rápido e do histórico de uso, então ele se ajusta sozinho com o tempo.
   */
  async function settingsSnapshot(): Promise<SettingsSnapshot> {
    const providers = await providerStatuses();
    const ready = providers.filter((p) => p.ready && p.model);
    const current = await store.getRouting(LOCAL_ACTOR);
    let routing: RoutingSettings;
    let teamNotes: string[];
    if (current.auto) {
      const team = assembleTeam(
        ready.map((p) => ({
          id: p.id,
          label: p.label,
          model: p.model!,
          paid: p.paid,
          localAgent: p.kind === 'local',
          profile: p.profile!,
          health: p.health,
          stats: p.stats,
        })),
      );
      routing = { ...team.routing, auto: true, workers: current.workers };
      teamNotes = team.notes;
    } else {
      const isReady = (id: ProviderId | null) => (id && ready.some((p) => p.id === id) ? id : null);
      routing = { fast: isReady(current.fast), smart: isReady(current.smart), frontend: isReady(current.frontend), auto: false, workers: current.workers };
      teamNotes = ['Você montou o time manualmente. Use "Montar automaticamente" para o VibeForge escolher por você.'];
    }
    if (routing.fast !== current.fast || routing.smart !== current.smart || routing.frontend !== current.frontend || routing.auto !== current.auto || routing.workers !== current.workers) {
      await store.saveRouting(LOCAL_ACTOR, routing);
    }
    return { providers, routing, teamNotes };
  }

  interface MemoryContext {
    memory: Memory;
    stale: (entry: MemoryEntry) => boolean;
    /** Ids da fila de "lembra/esquece" já incluída: saem dela quando a memória for gravada. */
    pendingIds: string[];
    fileExists: boolean;
  }

  /**
   * A memória como vale agora: o arquivo na pasta (o que o usuário acabou de editar vale)
   * mais a fila de "lembra/esquece" que ainda não foi para uma branch.
   */
  async function loadMemory(project: ProjectInfo): Promise<MemoryContext> {
    const text = await readMemoryFile(project.root);
    const pending = await store.listPendingMemory(LOCAL_ACTOR, project.root);
    const memory = applyPending(parseMemory(text ?? ''), pending);
    const notes = Object.values(memory.sections)
      .flat()
      .filter((e) => e.commit && e.files.length > 0)
      .map((e) => ({ commit: e.commit!, files: e.files }));
    const stale = await staleNotes(project.root, notes);
    return {
      memory,
      stale: (e) => Boolean(e.commit) && stale.has(`${e.commit}|${e.files.join(',')}`),
      pendingIds: pending.map((p) => p.id),
      fileExists: text !== null,
    };
  }

  const countEntries = (memory: Memory) =>
    (['basico', 'padroes', 'decisoes', 'andamento'] as const)
      .flatMap((s) => memory.sections[s])
      .filter((e) => e.text !== '(nada anotado ainda)').length;

  /** O mapa do projeto como está agora: funções lidas do código, frases da memória. */
  async function projectMap(root: string, memory: Memory): Promise<MapFolder[]> {
    return buildMap(await projectSymbols(root), mapDescriptions(memory));
  }

  /** O projeto cadastrado, conferido agora: a pasta pode ter mudado desde que foi escolhida. */
  async function projectById(id: string | null | undefined): Promise<{ project: Project; info: ProjectInfo | { error: string } } | null> {
    if (!id) return null;
    const project = await store.getProject(LOCAL_ACTOR, id);
    if (!project) return null;
    return { project, info: await inspectProject(project.path) };
  }

  /** Como a pasta do projeto está agora: git, memória, mapa e verificação. */
  async function projectStatus(project: Project, info: ProjectInfo | { error: string }): Promise<ProjectStatus> {
    const checkCommand = project.checkCommand;
    if ('error' in info) {
      return { path: project.path, name: null, branch: null, head: null, uncommitted: 0, error: info.error, checkCommand, suggestedCheck: null, autoCheckCommand: null, memory: null };
    }
    const memoryText = await readMemoryFile(info.root);
    const pending = await store.listPendingMemory(LOCAL_ACTOR, info.root);
    const parsed = parseMemory(memoryText ?? '');
    const map = await projectMap(info.root, parsed);
    return {
      memory: {
        exists: memoryText !== null,
        entries: countEntries(parsed),
        pending: pending.length,
        mapFolders: map.length,
        mapDescribed: map.filter((f) => f.description).length,
      },
      path: info.root,
      name: info.name,
      branch: info.branch,
      head: info.head,
      uncommitted: info.uncommitted,
      error: null,
      checkCommand,
      suggestedCheck: await suggestCheckCommand(info.root),
      autoCheckCommand: project.autoCheck ? await safeCheckCommand(info.root) : null,
    };
  }

  /**
   * O comando que confere o trabalho da equipe: o que a pessoa escolheu, ou, sem escolha,
   * uma checagem só de tipos que não executa o código do projeto (se a pessoa não desligou).
   */
  async function checkCommandFor(projectId: string | null, root: string): Promise<string | null> {
    if (!projectId) return null;
    const project = await store.getProject(LOCAL_ACTOR, projectId);
    if (!project) return null;
    return project.checkCommand ?? (project.autoCheck ? await safeCheckCommand(root) : null);
  }

  async function projectOverview(id: string): Promise<ProjectOverview | null> {
    const found = await projectById(id);
    if (!found) return null;
    return { project: found.project, status: await projectStatus(found.project, found.info) };
  }

  app.get('/api/settings', async () => settingsSnapshot());

  /** O time agora: rodízio do Rápido (com o próximo da vez) e quem está trabalhando. */
  app.get('/api/team/live', async () => {
    const plan = await currentPlan();
    const fast = plan ? plan.fast.filter((c) => c.tier === 'fast') : [];
    const order = plan ? rotation.preview(plan.fast).filter((c) => c.tier === 'fast') : [];
    const view: TeamLive = {
      fastPool: order.map((c, i) => ({
        provider: c.provider,
        label: c.label,
        model: c.model,
        next: i === 0,
        inRotation: !c.paid && !c.local && fast.filter((f) => !f.paid && !f.local).length > 1,
      })),
      smart: plan?.smart[0] ? { provider: plan.smart[0].provider, label: plan.smart[0].label, model: plan.smart[0].model } : null,
      active: [...live.values()].sort((a, b) => a.startedAt - b.startedAt),
    };
    return view;
  });

  // ---------- Projetos ----------

  const projectsHome = () => options.projectsDir ?? defaultProjectsHome();
  const openFolder =
    options.openFolder ??
    ((path: string) => {
      const command = platform() === 'win32' ? 'explorer' : platform() === 'darwin' ? 'open' : 'xdg-open';
      spawn(command, [path], { detached: true, stdio: 'ignore', shell: false })
        .on('error', () => undefined)
        .unref();
    });

  /** Projeto da rota, com a pasta conferida. Responde 404/409 sozinho quando não dá. */
  async function usableProject(
    id: string,
    reply: FastifyReply,
  ): Promise<{ project: Project; info: ProjectInfo } | null> {
    const found = await projectById(id);
    if (!found) {
      void reply.code(404).send({ error: 'Projeto não encontrado.' });
      return null;
    }
    if ('error' in found.info) {
      void reply.code(409).send({ error: found.info.error });
      return null;
    }
    return { project: found.project, info: found.info };
  }

  /** O que a tela mostra de uma operação (sem os commits internos). */
  const operationView = (row: Awaited<ReturnType<typeof store.listOperations>>[number]): Operation => ({
    id: row.id,
    projectId: row.projectId,
    conversationId: row.conversationId,
    kind: row.kind,
    title: row.title,
    branch: row.branch,
    files: row.files,
    check: row.check,
    status: row.status,
    target: row.target,
    note: row.note,
    smartCalls: row.smartCalls,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });

  /**
   * Põe o histórico em dia com o repositório: branch do forge sem registro entra como
   * "antiga", e entrega esperando que já foi mesclada (ou apagada) pelo terminal muda de estado.
   */
  async function reconcile(project: Project, root: string): Promise<void> {
    const branches = await forgeBranches(root);
    const known = new Set((await store.listOperations(LOCAL_ACTOR, project.id)).map((o) => o.branch).filter(Boolean));
    for (const b of branches) {
      if (known.has(b.branch)) continue;
      const base = await mergeBase(root, b.tip);
      await store.addOperation(LOCAL_ACTOR, {
        projectId: project.id,
        kind: 'antiga',
        title: b.subject.replace(/^VibeForge:\s*/, '') || b.branch,
        branch: b.branch,
        base,
        tip: b.tip,
        files: base ? await countChanged(root, base, b.tip) : 0,
        createdAt: b.date,
      });
    }
    const live = new Set(branches.map((b) => b.branch));
    for (const op of await store.listOperations(LOCAL_ACTOR, project.id)) {
      if (op.status !== 'aguardando' || !op.branch) continue;
      const merged = op.tip ? await isAncestor(root, op.tip) : false;
      if (merged) {
        await store.updateOperation(LOCAL_ACTOR, op.id, { status: 'aplicada', note: 'Já estava no projeto (aplicada fora do VibeForge).' });
      } else if (!live.has(op.branch)) {
        await store.updateOperation(LOCAL_ACTOR, op.id, { status: 'descartada', note: 'A branch foi apagada fora do VibeForge.' });
      }
    }
  }

  // ---------- Rastros (modo de desenvolvimento) ----------

  const traces = new TraceStore(options.tracesDir ?? join(homedir(), '.vibeforge', 'rastros'));
  const tracing = options.tracing ?? true;

  /** Grava o rastro sem deixar uma falha de disco derrubar a resposta. */
  async function saveTrace(trace: Trace | null) {
    if (!trace) return;
    try {
      await traces.save(trace);
    } catch {
      app.log.warn('não foi possível gravar o rastro');
    }
  }

  app.get<{ Querystring: { projectId?: string } }>('/api/traces', async (request) => traces.list(request.query.projectId || undefined));

  app.get<{ Params: { id: string } }>('/api/traces/:id', async (request, reply) => {
    const file = await traces.get(request.params.id);
    if (!file) return reply.code(404).send({ error: 'Rastro não encontrado.' });
    return file;
  });

  app.get('/api/projects', async () => store.listProjects(LOCAL_ACTOR));

  /** Pasta do PC, GitHub ou do zero. A cópia arrastada chega em partes, pelas rotas de importação. */
  app.post('/api/projects', async (request, reply) => {
    const body = createProjectSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    const input = body.data;
    let root: string;
    let name: string;
    let origin: ProjectOrigin;
    if (input.kind === 'pasta') {
      let info = await inspectProject(input.path);
      if ('error' in info && input.init) {
        const made = await initRepo(input.path);
        if ('error' in made) return reply.code(400).send({ error: made.error });
        if (made.warning) return reply.code(400).send({ error: made.warning });
        info = await inspectProject(made.root);
      }
      if ('error' in info) return reply.code(400).send({ error: info.error });
      root = info.root;
      name = info.name;
      origin = 'pasta';
    } else if (input.kind === 'novo') {
      const made = await createEmptyProject(projectsHome(), input.name);
      if ('error' in made) return reply.code(400).send({ error: made.error });
      root = made.root;
      name = input.name;
      origin = 'novo';
    } else {
      const made = await cloneProject(input.url, projectsHome(), input.name);
      if ('error' in made) return reply.code(400).send({ error: made.error });
      root = made.root;
      name = made.name;
      origin = 'github';
    }
    return reply.code(201).send(await store.createProject(LOCAL_ACTOR, { name, path: root, origin }));
  });

  // Cópias arrastadas chegando: arquivo por arquivo, numa pasta de espera.
  const imports = new Map<string, { dir: string; name: string; files: number; bytes: number; skipped: number; refused: string[] }>();
  app.addHook('onReady', async () => {
    // Cópia que ficou pela metade quando o forge fechou não tem volta.
    await cleanImports(projectsHome());
  });

  app.post('/api/projects/import', async (request, reply) => {
    const body = importStartSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Dê um nome ao projeto.' });
    const session = await startImport(projectsHome());
    imports.set(session.id, { dir: session.dir, name: body.data.name, files: 0, bytes: 0, skipped: 0, refused: [] });
    return reply.code(201).send({ id: session.id });
  });

  app.put<{ Params: { id: string }; Querystring: { path?: string } }>(
    '/api/projects/import/:id',
    { bodyLimit: MAX_IMPORT_FILE_BYTES },
    async (request, reply) => {
      const session = imports.get(request.params.id);
      if (!session) return reply.code(404).send({ error: 'Essa cópia não está mais aberta. Arraste a pasta de novo.' });
      const bytes = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      if (session.files >= MAX_IMPORT_FILES) {
        return reply.code(413).send({ error: `A pasta tem mais de ${MAX_IMPORT_FILES.toLocaleString('pt-BR')} arquivos. Escolha a pasta do código, sem dependências.` });
      }
      if (session.bytes + bytes.length > MAX_IMPORT_BYTES) {
        return reply.code(413).send({ error: 'A pasta passa de 1 GB. Escolha a pasta do código, sem arquivos pesados como vídeos e builds.' });
      }
      const result = await receiveImportFile(session.dir, request.query.path ?? '', bytes);
      if ('error' in result) {
        session.refused.push(result.error);
        return { ok: false, error: result.error };
      }
      if ('skipped' in result) {
        session.skipped += 1;
        return { ok: true, skipped: true };
      }
      session.files += 1;
      session.bytes += bytes.length;
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string } }>('/api/projects/import/:id/finish', async (request, reply) => {
    const session = imports.get(request.params.id);
    if (!session) return reply.code(404).send({ error: 'Essa cópia não está mais aberta. Arraste a pasta de novo.' });
    imports.delete(request.params.id);
    const made = await finishImport(session.dir, projectsHome(), session.name);
    if ('error' in made) return reply.code(400).send({ error: made.error });
    const project = await store.createProject(LOCAL_ACTOR, { name: session.name, path: made.root, origin: 'copia' });
    return reply.code(201).send({ project, files: session.files, skipped: session.skipped, refused: session.refused.slice(0, 20) });
  });

  app.get<{ Params: { id: string } }>('/api/projects/:id', async (request, reply) => {
    const overview = await projectOverview(request.params.id);
    if (!overview) return reply.code(404).send({ error: 'Projeto não encontrado.' });
    return overview;
  });

  /**
   * Renomeia, e liga (com um comando) ou desliga (vazio) a verificação antes da revisão.
   * Quem liga é sempre o usuário: a verificação executa o código que a equipe escreveu.
   */
  app.patch<{ Params: { id: string } }>('/api/projects/:id', async (request, reply) => {
    const body = updateProjectSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    if (!(await store.getProject(LOCAL_ACTOR, request.params.id))) return reply.code(404).send({ error: 'Projeto não encontrado.' });
    await store.updateProject(LOCAL_ACTOR, request.params.id, {
      name: body.data.name,
      checkCommand: body.data.checkCommand === undefined ? undefined : body.data.checkCommand || null,
      autoCheck: body.data.autoCheck,
      autoApply: body.data.autoApply,
    });
    return projectOverview(request.params.id);
  });

  /** Tira o projeto do forge. A pasta e as branches ficam onde estão. */
  app.delete<{ Params: { id: string } }>('/api/projects/:id', async (request, reply) => {
    if (!(await store.getProject(LOCAL_ACTOR, request.params.id))) return reply.code(404).send({ error: 'Projeto não encontrado.' });
    await store.deleteProject(LOCAL_ACTOR, request.params.id);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/open-folder', async (request, reply) => {
    const project = await store.getProject(LOCAL_ACTOR, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Projeto não encontrado.' });
    openFolder(project.path);
    return { ok: true };
  });

  /** A memória como está na pasta agora, mais o que espera a próxima entrega. */
  app.get<{ Params: { id: string } }>('/api/projects/:id/memory', async (request, reply) => {
    const found = await usableProject(request.params.id, reply);
    if (!found) return;
    const text = await readMemoryFile(found.info.root);
    const pending = await store.listPendingMemory(LOCAL_ACTOR, found.info.root);
    const view: MemoryView = {
      exists: text !== null,
      text: text ?? '',
      pending: pending.map(({ kind, text: t, createdAt }) => ({ kind, text: t, createdAt })),
    };
    return view;
  });

  /** Grava a memória agora, numa branch só dela. */
  app.post<{ Params: { id: string } }>('/api/projects/:id/memory/save', async (request, reply) => {
    const found = await usableProject(request.params.id, reply);
    if (!found) return;
    try {
      const result = await saveMemoryNow(found.project, found.info);
      return { ...result, overview: await projectOverview(found.project.id) };
    } catch (error) {
      return reply.code(500).send({ error: `Não foi possível gravar a memória: ${error instanceof Error ? error.message : String(error)}` });
    }
  });

  /**
   * Monta o mapa: uma frase para cada pasta que ainda não tem, escrita por uma IA grátis,
   * gravada numa branch só da memória.
   */
  app.post<{ Params: { id: string } }>('/api/projects/:id/memory/map', async (request, reply) => {
    const found = await usableProject(request.params.id, reply);
    if (!found) return;
    const plan = await currentPlan();
    const team = plan ? await workersFor(plan) : [];
    if (team.length === 0) return reply.code(409).send({ error: 'Conecte o Groq ou o Gemini: são eles que escrevem o mapa, de graça.' });
    try {
      const result = await saveMemoryNow(found.project, found.info, async (memory, info) => {
        const missing = (await projectMap(info.root, memory))
          .filter((f) => !f.description)
          .sort((a, b) => b.files - a.files)
          .slice(0, 40);
        if (missing.length === 0) return { memory, note: 'Todas as pastas já têm frase no mapa.', skip: true };
        const done = await describeFolders(team, missing, new AbortController().signal);
        const { memory: next, added } = withMapDescriptions(memory, done.descriptions);
        const note =
          added > 0
            ? `${added} ${added === 1 ? 'pasta descrita' : 'pastas descritas'} por ${done.by.join(' e ')}.${done.problem ? ` Houve uma falha no caminho — ${done.problem}` : ''}`
            : `Nenhuma pasta foi descrita agora. ${done.problem ?? 'As IAs grátis não responderam.'}`;
        return { memory: next, note, skip: added === 0 };
      });
      return { ...result, overview: await projectOverview(found.project.id) };
    } catch (error) {
      return reply.code(500).send({ error: `Não foi possível montar o mapa: ${error instanceof Error ? error.message : String(error)}` });
    }
  });

  /** Respostas do Inteligente neste projeto nos últimos 30 dias, com e sem memória. */
  app.get<{ Params: { id: string } }>('/api/projects/:id/metrics', async (request, reply) => {
    if (!(await store.getProject(LOCAL_ACTOR, request.params.id))) return reply.code(404).send({ error: 'Projeto não encontrado.' });
    const since = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const summary: MemoryMetrics = { since, ...(await store.metricsSummary(LOCAL_ACTOR, since, request.params.id)) };
    return summary;
  });

  /** O histórico do projeto, em dia com o que aconteceu no repositório. */
  app.get<{ Params: { id: string } }>('/api/projects/:id/operations', async (request, reply) => {
    const found = await projectById(request.params.id);
    if (!found) return reply.code(404).send({ error: 'Projeto não encontrado.' });
    if (!('error' in found.info)) await reconcile(found.project, found.info.root);
    return (await store.listOperations(LOCAL_ACTOR, found.project.id)).map(operationView);
  });

  async function operationOf(projectId: string, opId: string, reply: FastifyReply) {
    const found = await usableProject(projectId, reply);
    if (!found) return null;
    const op = await store.getOperation(LOCAL_ACTOR, opId);
    if (!op || op.projectId !== found.project.id) {
      void reply.code(404).send({ error: 'Essa entrega não existe neste projeto.' });
      return null;
    }
    return { ...found, op };
  }

  const opResult = async (projectId: string, opId: string) => ({
    operation: operationView((await store.getOperation(LOCAL_ACTOR, opId))!),
    overview: await projectOverview(projectId),
  });

  app.get<{ Params: { id: string; op: string } }>('/api/projects/:id/operations/:op/diff', async (request, reply) => {
    const found = await operationOf(request.params.id, request.params.op, reply);
    if (!found) return;
    const { op, info } = found;
    const tip = op.tip ?? (op.branch ? await branchTip(info.root, op.branch) : null);
    const base = op.base ?? (tip ? await mergeBase(info.root, tip) : null);
    if (!base || !tip) return reply.code(409).send({ error: 'Os commits dessa entrega não estão mais no repositório.' });
    const diff: OperationDiff = await deliveryDiff(info.root, base, tip);
    return diff;
  });

  /** Aplica a entrega na branch atual do usuário: um merge, só com a pasta limpa. */
  app.post<{ Params: { id: string; op: string } }>('/api/projects/:id/operations/:op/apply', async (request, reply) => {
    const found = await operationOf(request.params.id, request.params.op, reply);
    if (!found) return;
    const { op, info } = found;
    if (op.status !== 'aguardando' || !op.branch) return reply.code(409).send({ error: `Essa entrega já foi ${op.status}.` });
    const result = await applyDelivery(info.root, op.branch, `VibeForge: aplicar "${op.title}"`);
    if ('error' in result) {
      if (result.already) await store.updateOperation(LOCAL_ACTOR, op.id, { status: 'aplicada', note: 'Já estava no projeto.' });
      return reply.code(409).send({ error: result.error, conflicts: result.conflicts ?? [] });
    }
    await store.updateOperation(LOCAL_ACTOR, op.id, {
      status: 'aplicada',
      target: result.target,
      tip: result.tip,
      mergeCommit: result.mergeCommit,
      note: `Aplicada na ${result.target}.`,
    });
    return opResult(found.project.id, op.id);
  });

  /** Desfaz uma aplicação feita pelo forge, com um commit que inverte o merge. */
  app.post<{ Params: { id: string; op: string } }>('/api/projects/:id/operations/:op/undo', async (request, reply) => {
    const found = await operationOf(request.params.id, request.params.op, reply);
    if (!found) return;
    const { op, info } = found;
    if (op.status !== 'aplicada' || !op.mergeCommit) {
      return reply.code(409).send({ error: 'Só dá para desfazer uma entrega aplicada pelo VibeForge.' });
    }
    const result = await undoDelivery(info.root, op.mergeCommit, `VibeForge: desfazer "${op.title}"`);
    if ('error' in result) return reply.code(409).send({ error: result.error });
    await store.updateOperation(LOCAL_ACTOR, op.id, { status: 'desfeita', revertCommit: result.revertCommit, note: 'Desfeita: um commit inverteu a aplicação.' });
    return opResult(found.project.id, op.id);
  });

  /**
   * Consertar: o Inteligente lê o que a entrega muda (e o erro da verificação, e o que a
   * pessoa disse), devolve trocas, e o forge aplica como mais um commit na mesma branch.
   */
  app.post<{ Params: { id: string; op: string } }>('/api/projects/:id/operations/:op/fix', async (request, reply) => {
    const body = fixOperationSchema.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    const found = await operationOf(request.params.id, request.params.op, reply);
    if (!found) return;
    const { op, info, project } = found;
    if (op.status !== 'aguardando' || !op.branch) return reply.code(409).send({ error: 'Só dá para consertar uma entrega que ainda espera você.' });
    const plan = await currentPlan();
    const fixer = plan?.smart[0];
    if (!fixer) return reply.code(409).send({ error: 'Conecte o Inteligente (o Claude) para consertar entregas.' });
    const tip = await branchTip(info.root, op.branch);
    if (!tip) return reply.code(409).send({ error: 'A branch dessa entrega não existe mais.' });
    const base = op.base ?? (await mergeBase(info.root, tip));
    if (!base) return reply.code(409).send({ error: 'Não achei de onde essa entrega partiu.' });

    const trace = tracing
      ? new Trace({ kind: 'conserto', question: `Consertar: ${op.title}${body.data.note ? ` (${body.data.note})` : ''}`, projectId: project.id, projectName: project.name, conversationId: op.conversationId })
      : null;
    if (trace) enterTrace(trace);
    const bench = await Workbench.resume({ root: info.root, branch: op.branch, base, worktreesDir: worktreesDir() });
    try {
      const command = await checkCommandFor(project.id, info.root);
      const before = command ? await runCheck(bench, command, 'conserto-antes') : null;
      const check: CheckSummary | null = before ? { command: command!, ok: before.ok, output: before.output, repairs: 0 } : null;
      const text = await askWorker(
        fixer.provider,
        fixer.model,
        fixPrompt({ title: op.title, diff: await bench.diff(), check, note: body.data.note ?? null }),
        new AbortController().signal,
        { projectDir: info.root, role: 'conserto', what: 'consertando uma entrega', smart: true },
      );
      const parsed = parseFileBlocks(text);
      const applied = await bench.apply(parsed.files);
      traceApply('conserto', applied);
      const refused = [...parsed.rejected, ...applied.refused];
      const sha = await bench.commitMore(`VibeForge: conserto de "${op.title}"`);
      const after = command && sha ? await runCheck(bench, command, 'conserto-depois') : before;
      const said = proseOf(text, 240);
      await store.updateOperation(LOCAL_ACTOR, op.id, {
        tip: sha ?? tip,
        files: sha ? (await bench.changed()).length : op.files,
        check: after ? (after.ok ? 'passou' : 'falhou') : op.check,
        smartCalls: op.smartCalls + 1,
        note: sha
          ? `Consertada por ${fixer.label}${refused.length > 0 ? `, com ${refused.length} recusa(s): ${refused.join('; ')}` : ''}.${said ? ` ${said}` : ''}`
          : `${fixer.label} não mudou nada${refused.length > 0 ? ` (recusado: ${refused.join('; ')})` : ''}.${said ? ` ${said}` : ''}`,
      });
      if (trace) {
        trace.status = after && !after.ok ? 'incompleta' : 'ok';
        trace.add('fim', { smartCalls: 1, changed: Boolean(sha) });
      }
      return opResult(project.id, op.id);
    } catch (error) {
      if (trace) {
        trace.status = 'falhou';
        trace.add('fim', { error: error instanceof Error ? error.message : String(error) });
      }
      return reply.code(500).send({ error: `Não foi possível consertar: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      await bench.close();
      await saveTrace(trace);
    }
  });

  /** Joga fora uma entrega que o usuário não quer: apaga a branch. */
  app.post<{ Params: { id: string; op: string } }>('/api/projects/:id/operations/:op/discard', async (request, reply) => {
    const found = await operationOf(request.params.id, request.params.op, reply);
    if (!found) return;
    const { op, info } = found;
    if (op.status !== 'aguardando') return reply.code(409).send({ error: `Essa entrega já foi ${op.status}.` });
    const result = op.branch ? await discardBranch(info.root, op.branch) : ({ ok: true } as const);
    if ('error' in result) return reply.code(409).send({ error: result.error });
    await store.updateOperation(LOCAL_ACTOR, op.id, { status: 'descartada', note: 'Descartada: a branch foi apagada.' });
    return opResult(found.project.id, op.id);
  });

  /**
   * Recebe um anexo. O tipo é decidido pelo conteúdo, não pelo nome: um arquivo que
   * não é imagem nem texto é recusado, em vez de virar lixo na conversa.
   */
  app.post<{ Querystring: { name?: string } }>('/api/uploads', async (request, reply) => {
    const bytes = request.body;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) return reply.code(400).send({ error: 'Arquivo vazio.' });
    const name = safeName(request.query.name ?? 'arquivo');
    const found = sniff(bytes, name);
    if (!found) {
      return reply.code(415).send({ error: `"${name}" não é uma imagem (PNG, JPEG, GIF ou WebP) nem um arquivo de texto.` });
    }
    const limit = found.kind === 'image' ? MAX_IMAGE_BYTES : MAX_TEXT_BYTES;
    if (bytes.length > limit) {
      return reply
        .code(413)
        .send({ error: `"${name}" tem ${(bytes.length / 1024 / 1024).toFixed(1)} MB. O limite é ${Math.round(limit / 1024 / 1024) || Math.round(limit / 1024) + ' KB'}${limit >= 1024 * 1024 ? ' MB' : ''}.` });
    }
    const saved = await uploads.save(bytes, found.ext);
    const row = { id: saved.id, name, kind: found.kind, mime: found.mime, ext: found.ext, bytes: bytes.length };
    await store.addAttachment(LOCAL_ACTOR, row);
    const view: Attachment = { id: row.id, name, kind: row.kind, mime: row.mime, bytes: row.bytes };
    return view;
  });

  /** Devolve o anexo, para a interface mostrar a miniatura. */
  app.get<{ Params: { id: string } }>('/api/uploads/:id', async (request, reply) => {
    const row = await store.getAttachment(LOCAL_ACTOR, request.params.id);
    if (!row) return reply.code(404).send({ error: 'Anexo não encontrado.' });
    const bytes = await uploads.read(row.id, row.ext).catch(() => null);
    if (!bytes) return reply.code(404).send({ error: 'O arquivo do anexo não está mais no disco.' });
    return reply
      .header('Content-Type', row.mime)
      .header('Content-Disposition', `inline; filename="${encodeURIComponent(row.name)}"`)
      .header('Cache-Control', 'private, max-age=3600')
      .send(bytes);
  });

  /** Navega pelas pastas do computador, para escolher o projeto sem digitar caminho. */
  app.get('/api/folders', async (request, reply) => {
    const query = foldersSchema.safeParse(request.query ?? {});
    if (!query.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    const listing = await listFolders(query.data.path);
    const here = await inspectProject(listing.path);
    const view: FolderListing = { ...listing, isRepo: !('error' in here) };
    return view;
  });

  app.put<{ Params: { id: string } }>('/api/providers/:id', async (request, reply) => {
    const id = providerIdSchema.safeParse(request.params.id);
    const body = providerSettingsSchema.safeParse(request.body);
    if (!id.success || !body.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    const { apiKey, enabled, model, extraModels, paidAcknowledged } = body.data;
    if (PROVIDER_INFO[id.data].kind === 'local') {
      // Sem chave e sem aviso de cobrança: quem autentica e paga é a assinatura do próprio programa.
      const problem = isLocalProvider(id.data) ? localModelProblem(id.data, model) : 'Programa local desconhecido.';
      if (problem) return reply.code(400).send({ error: problem });
      await store.saveProviderSettings(LOCAL_ACTOR, { provider: id.data, enabled, model, extraModels });
      return settingsSnapshot();
    }
    if (enabled && PROVIDER_INFO[id.data].paid && paidAcknowledged !== true) {
      return reply.code(400).send({
        error: `${PROVIDER_INFO[id.data].label} é cobrado por uso. Confirme que entende a cobrança antes de ativar.`,
      });
    }
    try {
      if (apiKey === '') await secrets.delete(id.data);
      else if (apiKey) await secrets.set(id.data, apiKey);
    } catch {
      return reply.code(500).send({ error: 'Não foi possível acessar o cofre de senhas do sistema.' });
    }
    await store.saveProviderSettings(LOCAL_ACTOR, { provider: id.data, enabled, model, extraModels });
    return settingsSnapshot();
  });

  app.put('/api/routing', async (request, reply) => {
    const body = routingSettingsSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    const ready = (await providerStatuses()).filter((p) => p.ready).map((p) => p.id);
    const { fast, smart, frontend, workers } = body.data;
    if ([fast, smart, frontend].some((id) => id && !ready.includes(id))) {
      return reply.code(400).send({ error: 'Escolha só IAs conectadas e ativas.' });
    }
    if (fast && fast === smart) return reply.code(400).send({ error: 'Use IAs diferentes para o rápido e o inteligente.' });
    await store.saveRouting(LOCAL_ACTOR, { fast, smart, frontend, auto: false, workers: clampWorkers(workers) });
    return settingsSnapshot();
  });

  /** Volta a montar o time automaticamente. */
  app.post('/api/team/auto', async () => {
    const current = await store.getRouting(LOCAL_ACTOR);
    await store.saveRouting(LOCAL_ACTOR, { ...current, auto: true });
    return settingsSnapshot();
  });

  /** Lista os modelos que a chave do usuário pode usar, para ele escolher em vez de digitar. */
  app.post<{ Params: { id: string } }>('/api/providers/:id/models', async (request, reply) => {
    const id = providerIdSchema.safeParse(request.params.id);
    const body = listModelsSchema.safeParse(request.body ?? {});
    if (!id.success || !body.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    const annotate = (result: ModelCatalog): ModelCatalog => ({
      ...result,
      // Marca quais respondem na hora, para o usuário não escolher um que pensa antes de falar.
      models: result.models.map((m) => ({ ...m, fast: profileFor(id.data, m.id).speed >= 5 })),
    });
    if (PROVIDER_INFO[id.data].kind === 'local') return annotate(await catalog(id.data, ''));
    const apiKey = body.data.apiKey || (await secrets.get(id.data).catch(() => null));
    if (!apiKey) return reply.code(409).send({ error: 'Cole a chave de API para ver os modelos disponíveis.' });
    return annotate(await catalog(id.data, apiKey));
  });

  /** Teste rápido: confirma chave e modelo e mede a velocidade, com poucos tokens. */
  app.post<{ Params: { id: string } }>('/api/providers/:id/check', async (request, reply) => {
    const id = providerIdSchema.safeParse(request.params.id);
    if (!id.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    const row = (await store.listProviderSettings(LOCAL_ACTOR)).find((r) => r.provider === id.data);
    if (PROVIDER_INFO[id.data].kind === 'local') {
      const started = Date.now();
      const status = isLocalProvider(id.data)
        ? await localStatus(id.data, true)
        : { installed: false, version: null, problem: 'Programa local desconhecido.' };
      if (row?.enabled) {
        await store.saveHealth(LOCAL_ACTOR, id.data, {
          model: row.model,
          ok: status.installed,
          latencyMs: Date.now() - started,
          error: status.problem,
          // Programa ausente é definitivo: sem ele não há como rodar nada.
          fatal: !status.installed,
          checkedAt: Date.now(),
        });
      }
      return settingsSnapshot();
    }
    const apiKey = await secrets.get(id.data).catch(() => null);
    if (!row?.enabled || !apiKey) return reply.code(409).send({ error: 'Conecte esta IA antes de testar.' });
    const result = await checkModel(makeModel({ provider: id.data, model: row.model, apiKey }));
    await store.saveHealth(LOCAL_ACTOR, id.data, { model: row.model, ...result, checkedAt: Date.now() });
    return settingsSnapshot();
  });

  // ---------- Conversas ----------

  app.get('/api/conversations', async () => store.listConversations(LOCAL_ACTOR));

  app.post('/api/conversations', async (request, reply) => {
    const body = createConversationSchema.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    const projectId = body.data.projectId ?? null;
    if (projectId && !(await store.getProject(LOCAL_ACTOR, projectId))) return reply.code(404).send({ error: 'Projeto não encontrado.' });
    return reply.code(201).send(await store.createConversation(LOCAL_ACTOR, body.data.title || undefined, projectId));
  });

  /** Leva a sessão para outro projeto, ou deixa ela solta. */
  app.patch<{ Params: { id: string } }>('/api/conversations/:id', async (request, reply) => {
    const body = moveConversationSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    if (!(await store.getConversation(LOCAL_ACTOR, request.params.id))) return reply.code(404).send({ error: 'Conversa não encontrada.' });
    if (!(await store.moveConversation(LOCAL_ACTOR, request.params.id, body.data.projectId))) {
      return reply.code(404).send({ error: 'Projeto não encontrado.' });
    }
    return store.getConversation(LOCAL_ACTOR, request.params.id);
  });

  app.get<{ Params: { id: string } }>('/api/conversations/:id/messages', async (request, reply) => {
    if (!(await store.getConversation(LOCAL_ACTOR, request.params.id))) {
      return reply.code(404).send({ error: 'Conversa não encontrada.' });
    }
    return store.listMessages(LOCAL_ACTOR, request.params.id);
  });

  /** Monta o plano de tentativas com as chaves atuais. Null quando não há nenhuma IA pronta. */
  async function currentPlan() {
    const { providers, routing } = await settingsSnapshot();
    const rows = providers.filter((p) => p.ready && p.model);
    const plan = buildPlan(
      routing,
      rows.map((p) => ({ id: p.id, model: p.model!, label: p.label, paid: p.paid, local: p.kind === 'local' })),
    );
    return plan.available.fast || plan.available.smart || plan.available.frontend ? plan : null;
  }

  /**
   * Gera a resposta da IA para o histórico dado e transmite tudo como Server-Sent Events.
   * Usado tanto para mensagens novas quanto para "gerar de novo".
   */
  async function respond(
    request: FastifyRequest,
    reply: FastifyReply,
    args: {
      conversationId: string;
      /** O projeto da sessão: é nele que o Inteligente lê e a equipe escreve. */
      projectId: string | null;
      history: ChatMessage[];
      question: string;
      mode: RoutingMode;
      plan: RoutingPlan;
      userMessage: ChatMessage | null;
      replacedMessageId: string | null;
    },
  ) {
    const abort = new AbortController();
    // Se o usuário clicar em parar (ou fechar a aba), a conexão cai e a chamada ao modelo é cancelada.
    reply.raw.on('close', () => {
      if (!reply.raw.writableFinished) abort.abort();
    });
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Content-Type-Options': 'nosniff',
    });
    const trace = tracing
      ? new Trace({
          kind: 'resposta',
          question: args.question,
          projectId: args.projectId,
          projectName: args.projectId ? ((await store.getProject(LOCAL_ACTOR, args.projectId))?.name ?? null) : null,
          conversationId: args.conversationId,
        })
      : null;
    if (trace) enterTrace(trace);
    const send = (event: ChatStreamEvent) => {
      // O rastro guarda os passos (rota, avisos, pedaços), não cada pedacinho de texto.
      if (trace && event.type !== 'delta' && event.type !== 'thinking' && event.type !== 'start' && event.type !== 'done') trace.add('evento', { event });
      reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    const assistantMessageId = randomUUID();
    send({ type: 'start', userMessage: args.userMessage, assistantMessageId, replacedMessageId: args.replacedMessageId });

    const previousAnswer = [...args.history].reverse().find((m) => m.role === 'assistant');
    const attached = [...args.history].reverse().find((m) => m.role === 'user')?.attachments ?? [];
    const pictures = attached.filter((a) => a.kind === 'image');
    const chosen = decideRoute({
      text: args.question,
      mode: args.mode,
      available: args.plan.available,
      previous: previousAnswer ? { tier: previousAnswer.tier, createdAt: previousAnswer.createdAt } : null,
    });
    // Imagem não é mensagem simples: o Rápido costuma não enxergar, então vai para o Inteligente.
    const decision =
      pictures.length > 0 && chosen.tier === 'fast' && args.plan.smart.length > 0
        ? { tier: 'smart' as const, reason: 'imagem anexada', triage: false }
        : chosen;
    trace?.add('inicio', { mode: args.mode, decision, attachments: attached.length, history: args.history.length });
    // No nível rápido, alterna entre as gratuitas: assim nenhuma delas fica parada nem estoura o teto sozinha.
    const plan = decision.tier === 'fast' ? { ...args.plan, fast: rotation.spread(args.plan.fast) } : args.plan;
    // O texto dos anexos vai junto com a pergunta; as imagens vão como imagem (ou caminho).
    const extras: string[] = [];
    for (const file of attached.filter((a) => a.kind === 'text')) {
      const row = await store.getAttachment(LOCAL_ACTOR, file.id);
      const bytes = row ? await uploads.read(row.id, row.ext).catch(() => null) : null;
      if (!bytes) continue;
      const body = bytes.toString('utf8');
      const cut = body.length > MAX_TEXT_IN_PROMPT ? `${body.slice(0, MAX_TEXT_IN_PROMPT)}\n[...cortado: arquivo grande demais]` : body;
      extras.push(`\n\n\`\`\`\`\` anexo=${file.name}\n${cut}\n\`\`\`\`\``);
    }
    const images: TurnImage[] = [];
    const imagePaths: string[] = [];
    for (const file of pictures) {
      const row = await store.getAttachment(LOCAL_ACTOR, file.id);
      if (!row) continue;
      const bytes = await uploads.read(row.id, row.ext).catch(() => null);
      if (!bytes) continue;
      images.push({ data: new Uint8Array(bytes), mime: row.mime, name: row.name });
      imagePaths.push(uploads.fileOf(row.id, row.ext));
    }
    const lastUser = args.history.map((m) => m.role).lastIndexOf('user');
    const allTurns = args.history.map((m, i) =>
      i === lastUser
        ? { role: m.role, content: `${m.content}${extras.join('')}`.trim() || '(sem texto: veja os anexos)', images }
        : { role: m.role, content: m.content },
    );
    // O que o modelo lê. Na revisão da equipe, a última pergunta vira o pedido de revisão.
    let turns = allTurns;

    // O time que aparece nos papéis. Os executores entram quando o inteligente carrega o contexto.
    const roster = {
      // O Rápido alterna entre as gratuitas: todas aparecem.
      fast: (() => {
        const pool = plan.fast.filter((c) => c.tier === 'fast' && !c.paid && !c.local).map((c) => c.label);
        if (pool.length > 1) return `${pool.join(' e ')}, alternando`;
        return pool[0] ?? plan.fast.find((c) => c.tier === 'fast')?.label ?? null;
      })(),
      smart: plan.smart[0]?.label ?? null,
      workers: [] as string[],
    };

    /**
     * Projeto, memória, mapa e equipe: só o inteligente usa, e carregar custa leitura de disco.
     * Fica preguiçoso porque na triagem a escalada vem depois — o rápido responde primeiro e só
     * então pede ajuda. Antes disso o inteligente entrava sem o projeto, e dizia que não via os arquivos.
     */
    interface SmartContext {
      workspace: ProjectInfo | null;
      memory: MemoryContext | null;
      team: Worker[];
      context: string;
      system: string;
      division?: string;
    }
    let smart: SmartContext | null = null;
    const loadSmart = async (): Promise<SmartContext> => {
      if (smart) return smart;
      const project = await projectById(args.projectId);
      const workspace = project && !('error' in project.info) ? project.info : null;
      if (project && 'error' in project.info) {
        send({ type: 'notice', message: `O projeto não está acessível (${project.info.error}). A equipe responde só no chat.` });
      }
      // A memória vai só para o Inteligente (e para os executores, cada um com a sua parte). O Rápido não recebe.
      const memory = workspace ? await loadMemory(workspace) : null;
      const picked = memory
        ? selectMemory(memory.memory, { query: args.question, budget: SMART_MEMORY_BUDGET, audience: 'smart', stale: memory.stale })
        : null;
      // O mapa diz onde cada coisa mora: o Inteligente abre só o que precisa, em vez de explorar o projeto.
      const mapText = workspace && memory ? selectMap(await projectMap(workspace.root, memory.memory), args.question, MAP_BUDGET) : '';
      const context = [picked?.text, mapText].filter(Boolean).join('\n\n');
      const team = await workersFor(plan);
      const brief = workspace ? { name: workspace.name, files: await listWorkingFiles(workspace.root) } : undefined;
      smart = {
        workspace,
        memory,
        team,
        context,
        system: `${context ? `${SYSTEM_PROMPT}\n\n${context}` : SYSTEM_PROMPT}\n\n${rolePrompt('smart', { ...roster, workers: team.map((w) => w.label) })}`,
        // A divisão só é oferecida ao inteligente, e só quando há alguém para executar.
        division: team.length > 0 ? divisionInstructions(team.map((w) => w.label), undefined, brief) : undefined,
      };
      return smart;
    };
    /** Lido por função: dentro de um fecho o TypeScript não sabe que loadSmart já preencheu. */
    const smartIfLoaded = (): SmartContext | null => smart;

    let projectReads = 0;
    let pieceCount = 0;
    let piecePromptChars = 0;

    const stream = async function* (candidate: Candidate, req: StreamRequest) {
      const done = startLive({
        role: ROLE_OF_TIER[candidate.tier],
        provider: candidate.provider,
        label: labelOf(candidate.provider),
        model: candidate.model,
        what: null,
      });
      const started = performance.now();
      let output = '';
      let failure: string | null = null;
      callTools = {};
      try {
        for await (const chunk of streamFor(candidate, req)) {
          if (chunk.type === 'text') output += chunk.text;
          yield chunk;
        }
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
        throw error;
      } finally {
        done();
        trace?.llm({
          role: ROLE_OF_TIER[candidate.tier],
          tier: candidate.tier === 'smart' ? 'smart' : 'fast',
          provider: candidate.provider,
          model: candidate.model,
          system: req.system,
          input: turns.at(-1)?.content ?? '',
          output,
          ms: Math.round(performance.now() - started),
          error: failure,
          tools: callTools,
        });
      }
    };

    /** Ferramentas que o programa de assinatura usou na chamada em andamento (para o rastro). */
    let callTools: Record<string, number> = {};
    const streamFor = async function* (candidate: Candidate, req: StreamRequest) {
      if (isLocalProvider(candidate.provider)) {
        // O rápido não lê o projeto: ler arquivos custa tempo, e ele existe para responder na hora.
        const dir = candidate.tier === 'fast' ? undefined : (await loadSmart()).workspace?.root;
        // O programa de assinatura não recebe a imagem no texto: recebe o caminho e a abre com a ferramenta de leitura.
        const local = turns.slice(-HISTORY_LIMIT).map((turn) =>
          turn.images && turn.images.length > 0
            ? {
                role: turn.role,
                content: `${turn.content}\n\nImagens anexadas nesta mensagem (abra cada uma para ver):\n${imagePaths
                  .map((path, i) => `- ${turn.images![i]?.name ?? 'imagem'}: ${path}`)
                  .join('\n')}`,
              }
            : { role: turn.role, content: turn.content },
        );
        for await (const text of fromLocal(candidate.provider, {
          model: candidate.model,
          system: req.system,
          history: local,
          // Claude Code abre a imagem com a ferramenta de leitura; Codex recebe o arquivo direto.
          readDirs: imagePaths.length > 0 ? [uploadsFolder()] : undefined,
          images: imagePaths.length > 0 ? imagePaths : undefined,
          signal: req.signal,
          projectDir: dir,
          onToolUse: (name) => {
            if (name === 'Read' || name === 'Glob' || name === 'Grep') projectReads += 1;
            callTools[name] = (callTools[name] ?? 0) + 1;
          },
        })) {
          yield { type: 'text' as const, text };
        }
        return;
      }
      const apiKey = await secrets.get(candidate.provider);
      if (!apiKey) throw Object.assign(new Error('sem chave'), { statusCode: 401 });
      const model = makeModel({ provider: candidate.provider, model: candidate.model, apiKey });
      const fast = candidate.tier === 'fast';
      yield* streamChat({
        model,
        system: req.system,
        // Menos histórico no nível rápido: menos texto para o modelo ler é resposta mais cedo.
        history: turns.slice(fast ? -FAST_HISTORY_LIMIT : -HISTORY_LIMIT),
        abortSignal: req.signal,
        providerOptions: fast ? noThinkingOptions(candidate.provider, candidate.model) : undefined,
      });
    };

    let routeStarted = 0;
    let firstTokenMs: number | null = null;

    /** Passa os eventos do roteador para a tela e devolve o resultado. */
    const drive = async (run: AsyncGenerator<RoutedEvent, RoutedResult>): Promise<RoutedResult> => {
      let step = await run.next();
      while (!step.done) {
        const event = step.value;
        if (event.type === 'route') {
          routeStarted = performance.now();
          firstTokenMs = null;
          send({ type: 'route', tier: event.candidate.tier, provider: event.candidate.provider, model: event.candidate.model, reason: event.reason });
        } else if (event.type === 'outcome') {
          const { provider, model, tier } = event.candidate;
          await store.recordUsage(LOCAL_ACTOR, { provider, model, tier, outcome: event.outcome });
        } else {
          if (event.type === 'delta' && firstTokenMs === null) firstTokenMs = Math.round(performance.now() - routeStarted);
          send(event);
        }
        step = await run.next();
      }
      return step.value;
    };

    const base = {
      plan,
      systemPrompt: async () => (await loadSmart()).system,
      fastSystemPrompt: `${FAST_SYSTEM_PROMPT}\n${rolePrompt('fast', roster)}`,
      signal: abort.signal,
      cooldowns,
      describeError: describeAnyError,
      waitMs: options.retryWaitMs,
      stream,
    };

    try {
      let result = await drive(runRoutedChat({ ...base, decision, division: async () => (await loadSmart()).division }));
      let routeReason = result.reason;
      let delivery = '';
      // Cada chamada ao Inteligente conta: é a cota que a esteira existe para poupar.
      let smartCalls = result.candidate.tier === 'smart' ? 1 : 0;

      if (result.division !== undefined) {
        const pieces = parseDivision(result.division);
        if (!pieces) {
          send({
            type: 'notice',
            message: 'O orquestrador tentou dividir o trabalho, mas o plano veio incompleto. Ele mesmo vai responder.',
          });
          result = await drive(runRoutedChat({ ...base, decision }));
          smartCalls += 1;
          routeReason = result.reason;
        } else {
          const ctx = await loadSmart();
          const start = ctx.workspace ? await startingPoint(ctx.workspace, send) : null;
          const run: TeamRun | null = ctx.workspace && start ? { info: ctx.workspace, base: start.base, memory: ctx.memory } : null;
          let results = await runTeam(pieces, ctx.team, send, abort.signal, run);
          pieceCount = pieces.length;
          piecePromptChars = Math.round(pieces.reduce((sum, p) => sum + p.prompt.length, 0) / pieces.length);
          let merged = run ? mergeTeamFiles(results) : null;

          // Modo projeto: a equipe grava numa cópia separada, que fica aberta até a entrega.
          let bench: Workbench | null = null;
          try {
            let check: CheckSummary | null = null;
            const refused: string[] = [];
            const deleted = new Set<string>();
            const command = run ? await checkCommandFor(args.projectId, run.info.root) : null;
            const applyToBench = async (files: FileEdit[], stage = 'equipe', conflicts: unknown[] = []) => {
              const applied = await bench!.apply(files);
              traceApply(stage, applied, conflicts);
              refused.push(...applied.refused);
              applied.deleted.forEach((d) => deleted.add(d));
              applied.written.forEach((w) => deleted.delete(w));
            };
            if (run && merged) {
              bench = await Workbench.open({
                root: run.info.root,
                base: run.base,
                branchHint: args.question.split('\n')[0]!.slice(0, 60),
                worktreesDir: worktreesDir(),
              });
              await applyToBench(merged.files, 'equipe', merged.conflicts);
              if (refused.length > 0) send({ type: 'notice', message: `As checagens recusaram: ${refused.join('; ')}.` });
              if (command && (await bench.changed()).length > 0) {
                check = await verifyAndRepair(bench, command, ctx.team, send, abort.signal, deleted);
              }
            }

            // Revisão. Ela pode devolver pedaços com a crítica, até MAX_REDO_ROUNDS voltas.
            for (let round = 0; ; round += 1) {
              const finished = results.filter((r) => r.output).length;
              const diff = bench ? await bench.diff() : undefined;
              turns = [
                ...allTurns.slice(0, -1),
                {
                  role: 'user',
                  content: reviewRequest(args.question, results, merged ? { conflicts: merged.conflicts, check, diff, refused } : undefined),
                },
              ];
              const canRedo = bench !== null && run !== null && round < MAX_REDO_ROUNDS && ctx.team.length > 0;
              result = await drive(
                runRoutedChat({
                  ...base,
                  decision: {
                    tier: 'smart',
                    reason:
                      round === 0
                        ? `revisando o trabalho da equipe (${finished} de ${results.length} pedaços prontos)`
                        : `revisando de novo, depois da volta ${round}`,
                    triage: false,
                  },
                  division: canRedo ? redoInstructions(round) : undefined,
                }),
              );
              smartCalls += 1;
              if (result.division === undefined) break;

              const again = parseDivision(result.division, MAX_PIECES, 1);
              if (!again || !bench || !run) {
                // Plano de volta quebrado: ele mesmo fecha a revisão.
                result = await drive(runRoutedChat({ ...base, decision: { tier: 'smart', reason: 'revisando o trabalho da equipe', triage: false } }));
                smartCalls += 1;
                break;
              }
              send({
                type: 'notice',
                message: `A revisão mandou ${again.length} ${again.length === 1 ? 'pedaço' : 'pedaços'} de volta para a equipe, com a crítica (volta ${round + 1} de ${MAX_REDO_ROUNDS}).`,
              });
              const contract = pieces[0]?.contract ?? null;
              const redo = await runTeam(
                again.map((p) => ({ ...p, id: `v${round + 1}${p.id}`, contract: p.contract ?? contract })),
                ctx.team,
                send,
                abort.signal,
                // Na volta, os executores leem a cópia como está agora, com o que a equipe já fez.
                { ...run, read: (paths) => bench!.read(paths) },
              );
              const redoMerged = mergeTeamFiles(redo);
              await applyToBench(redoMerged.files, `volta ${round + 1}`, redoMerged.conflicts);
              const redone = new Set(again.map((p) => p.title));
              results = [...results.filter((r) => !redone.has(r.piece.title)), ...redo];
              merged = { files: redoMerged.files, conflicts: redoMerged.conflicts };
              if (command && (await bench.changed()).length > 0) {
                check = await verifyAndRepair(bench, command, ctx.team, send, abort.signal, deleted);
              }
            }
            routeReason = `a equipe dividiu em ${pieces.length} pedaços; o orquestrador revisou`;

            if (bench && run && start) {
              const smartFixer = plan.smart[0] ?? null;
              const finished = await finishDelivery({
                projectId: args.projectId!,
                conversationId: args.conversationId,
                bench,
                team: ctx.team,
                signal: abort.signal,
                memory: ctx.memory,
                project: run.info,
                snapshotFiles: start.snapshotFiles,
                question: args.question,
                results,
                reviewText: result.text,
                reviewer: result.candidate.label,
                command,
                check,
                refused,
                deleted,
                send,
                smartFixer,
                smartCalls,
              });
              delivery = finished.text;
              smartCalls = finished.smartCalls;
            }
          } finally {
            await bench?.close();
          }
        }
      }

      const { text, candidate } = result;
      await store.recordUsage(LOCAL_ACTOR, {
        provider: candidate.provider,
        model: candidate.model,
        tier: candidate.tier,
        outcome: 'answered',
        firstTokenMs,
      });
      if (args.replacedMessageId) await store.deleteMessage(LOCAL_ACTOR, args.conversationId, args.replacedMessageId);
      const message = await store.addMessage(LOCAL_ACTOR, {
        id: assistantMessageId,
        conversationId: args.conversationId,
        role: 'assistant',
        content: delivery ? `${text.trimEnd()}\n\n${delivery}` : text,
        provider: candidate.provider,
        model: candidate.model,
        tier: candidate.tier,
        routeReason,
      });
      const sentTurns = turns.slice(candidate.tier === 'fast' ? -FAST_HISTORY_LIMIT : -HISTORY_LIMIT);
      await store.recordMetrics(LOCAL_ACTOR, {
        projectId: args.projectId,
        messageId: message.id,
        tier: candidate.tier,
        memoryChars: candidate.tier === 'fast' ? 0 : (smartIfLoaded()?.context.length ?? 0),
        inputChars:
          (candidate.tier === 'fast' ? FAST_SYSTEM_PROMPT.length : (smartIfLoaded()?.system.length ?? SYSTEM_PROMPT.length)) +
          sentTurns.reduce((sum, t) => sum + t.content.length, 0),
        projectReads,
        pieces: pieceCount,
        piecePromptChars,
      });
      send({ type: 'done', message });
      if (trace) {
        trace.status = /Entrega incompleta/.test(delivery) ? 'incompleta' : 'ok';
        trace.add('fim', { smartCalls, tier: candidate.tier, provider: candidate.provider, answerChars: text.length, delivery: clip(delivery, 4_000) });
      }
    } catch (error) {
      app.log.warn('falha ao obter resposta dos provedores');
      if (!abort.signal.aborted) send({ type: 'error', message: describeAnyError(error) });
      if (trace) {
        trace.status = abort.signal.aborted ? 'parado' : 'falhou';
        trace.add('fim', { error: error instanceof Error ? error.message : String(error) });
      }
    } finally {
      // Grava antes de fechar: quem pede o rastro logo depois já o encontra.
      await saveTrace(trace);
      reply.raw.end();
    }
  }

  interface Worker {
    provider: ProviderId;
    label: string;
    /** O principal primeiro: o orquestrador escolhe entre eles pelo peso de cada pedaço. */
    models: string[];
    local: boolean;
  }

  /**
   * Quem pode executar pedaços: as IAs gratuitas e as assinaturas, menos o próprio orquestrador.
   * Nada que cobre por requisição entra aqui, nem o especialista em interface.
   */
  async function workersFor(plan: RoutingPlan): Promise<Worker[]> {
    const orchestrator = plan.smart[0]?.provider;
    if (!orchestrator) return [];
    const workers = (await providerStatuses())
      .filter(
        (p) =>
          p.ready &&
          p.model &&
          !p.paid &&
          p.id !== orchestrator &&
          !p.profile?.skills.includes('frontend') &&
          !(p.health && !p.health.ok && p.health.fatal),
      )
      .map((p) => ({ provider: p.id, label: p.label, models: p.models, local: p.kind === 'local' }));
    // A assinatura vem primeiro: é a executora mais forte que o usuário já paga, e pega o pedaço mais pesado.
    return [...workers.filter((w) => w.local), ...workers.filter((w) => !w.local)];
  }

  /** Um executor faz um pedaço, no modelo escolhido pelo peso. */
  const worktreesDir = () => options.worktreesDir ?? join(homedir(), '.vibeforge', 'worktrees');

  /** Uma IA da equipe responde a um pedido, sem conversa: usado pelos executores e pelo conserto. */
  async function askWorker(
    provider: ProviderId,
    model: string,
    prompt: string,
    signal: AbortSignal,
    options: { projectDir?: string; quick?: boolean; role?: LiveRole; what?: string; smart?: boolean } = {},
  ): Promise<string> {
    const done = startLive({ role: options.role ?? 'executor', provider, label: labelOf(provider), model, what: options.what ?? null });
    const started = performance.now();
    let output = '';
    let failure: string | null = null;
    try {
      output = await askWorkerNow(provider, model, prompt, signal, options);
      return output;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      done();
      currentTrace()?.llm({
        role: options.role ?? 'executor',
        tier: options.smart ? 'smart' : 'worker',
        provider,
        model,
        what: options.what ?? null,
        system: WORKER_SYSTEM_PROMPT,
        input: prompt,
        output,
        ms: Math.round(performance.now() - started),
        error: failure,
      });
    }
  }

  async function askWorkerNow(
    provider: ProviderId,
    model: string,
    prompt: string,
    signal: AbortSignal,
    options: { projectDir?: string; quick?: boolean } = {},
  ): Promise<string> {
    const history = [{ role: 'user' as const, content: prompt }];
    let text = '';
    if (isLocalProvider(provider)) {
      for await (const chunk of fromLocal(provider, {
        model,
        system: WORKER_SYSTEM_PROMPT,
        history,
        signal,
        projectDir: options.projectDir,
      })) {
        text += chunk;
      }
    } else {
      const apiKey = await secrets.get(provider);
      if (!apiKey) throw Object.assign(new Error('sem chave'), { statusCode: 401 });
      for await (const chunk of streamChat({
        model: makeModel({ provider, model, apiKey }),
        system: WORKER_SYSTEM_PROMPT,
        history,
        abortSignal: signal,
        // Pedido leve não precisa de raciocínio: sai mais rápido.
        providerOptions: options.quick ? noThinkingOptions(provider, model) : undefined,
      })) {
        if (chunk.type === 'text') text += chunk.text;
      }
    }
    if (!text.trim()) throw new Error('Resposta vazia.');
    return text.trim();
  }

  /** Roda a verificação e anota no rastro: o comando, se passou, quanto tempo, e o fim da saída. */
  async function runCheck(bench: Workbench, command: string, stage: string) {
    const started = performance.now();
    const result = await bench.check(command);
    currentTrace()?.add('verificacao', {
      stage,
      command,
      ok: result.ok,
      timedOut: result.timedOut,
      ms: Math.round(performance.now() - started),
      output: clip(result.output, 8_000),
    });
    return result;
  }

  /** O que entrou (e o que foi recusado) ao juntar arquivos na cópia, para o rastro. */
  function traceApply(stage: string, applied: { written: string[]; deleted: string[]; refused: string[] }, conflicts: unknown[] = []) {
    currentTrace()?.add('juntar', { stage, written: applied.written, deleted: applied.deleted, refused: applied.refused, conflicts });
  }

  /** Recusa das checagens sem IA: a mensagem é nossa e vai para a tela como está. */
  class CheckRefusal extends Error {}

  /** Onde a equipe trabalha e como lê os arquivos (do ponto de partida, ou da cópia, nas voltas da revisão). */
  interface TeamRun {
    info: ProjectInfo;
    base: string;
    memory: MemoryContext | null;
    read?: (paths: string[]) => Promise<AttachedFile[]>;
  }

  async function runWorker(
    provider: ProviderId,
    model: string,
    piece: DivisionPiece,
    signal: AbortSignal,
    project: TeamRun | null,
  ): Promise<{ output: string; files?: FileEdit[] }> {
    const readFiles = project ? (project.read ?? ((paths: string[]) => readAtBase(project.info.root, project.base, paths))) : null;
    const attached = readFiles ? await readFiles([...new Set([...piece.reads, ...piece.writes])]) : undefined;
    const memory = project?.memory
      ? selectMemory(project.memory.memory, {
          query: `${piece.title} ${piece.prompt}`,
          files: [...piece.reads, ...piece.writes],
          budget: WORKER_MEMORY_BUDGET,
          audience: 'worker',
          stale: project.memory.stale,
        }).text
      : '';
    const text = await askWorker(provider, model, workerPrompt(piece, attached, memory || undefined), signal, {
      role: 'executor',
      what: piece.title,
      projectDir: project?.info.root,
      quick: piece.weight === 'leve',
    });
    if (!project || !readFiles) return { output: text };

    // Checagens sem IA. Qualquer falha aqui faz outro executor tentar o mesmo pedaço.
    const { files, rejected } = parseFileBlocks(text);
    const trace = currentTrace();
    trace?.add('pedaco', {
      title: piece.title,
      executor: labelOf(provider),
      model,
      files: files.map((f) => ({
        path: f.path,
        mode: f.delete ? 'apagar' : f.replacements ? 'trocas' : 'inteiro',
        lines: f.replacements ? undefined : f.content.split('\n').length,
        hunks: f.replacements?.length,
      })),
      rejected,
    });
    const refuse = (reason: string) => {
      trace?.add('checagem', { title: piece.title, executor: labelOf(provider), reason });
      return new CheckRefusal(reason);
    };
    const broken = rejected.filter((r) => /cortado|mal formada/.test(r));
    if (broken.length > 0) throw refuse(`resposta com problema: ${broken.join('; ')}`);
    // Pedaço que devia escrever e não escreveu nada falhou: outra IA tenta.
    if (files.length === 0 && piece.writes.length > 0) throw refuse('não devolveu nenhum arquivo');
    const allowShrink = ASKS_REMOVAL.test(`${piece.title} ${piece.prompt}`);
    const known = new Map((attached ?? []).map((f) => [f.path, f.content]));
    for (const file of files) {
      if (file.delete) continue;
      const current = known.has(file.path) ? known.get(file.path)! : ((await readFiles([file.path]))[0]?.content ?? null);
      if (file.replacements) {
        if (current === null) throw refuse(`${file.path}: troca num arquivo que não existe`);
        const result = applyReplacements(current, file.replacements);
        if ('error' in result) throw refuse(`${file.path}: ${result.error}`);
      } else if (current !== null && !allowShrink) {
        const shrink = shrinkProblem(current, file.content);
        if (shrink) throw refuse(`${file.path}: ${shrink}`);
      }
      if (allowShrink) file.allowShrink = true;
    }
    return { output: text.trim(), files };
  }

  /**
   * O ponto de partida da equipe: o último commit, ou uma foto das mudanças sem commit
   * quando existem. A pasta do usuário não é tocada em nenhum dos casos.
   */
  async function startingPoint(
    project: ProjectInfo,
    send: (event: ChatStreamEvent) => void,
  ): Promise<{ base: string; snapshotFiles: number }> {
    try {
      const snapshot = await snapshotWorkingTree(project.root, project.head, join(worktreesDir(), 'indices'));
      if (!snapshot) return { base: project.head, snapshotFiles: 0 };
      send({
        type: 'notice',
        message: `${snapshot.included} ${snapshot.included === 1 ? 'mudança sua sem commit entra' : 'mudanças suas sem commit entram'} como ponto de partida da equipe.${
          snapshot.skipped.length > 0 ? ` Ficaram de fora: ${snapshot.skipped.join(', ')}.` : ''
        }`,
      });
      return { base: snapshot.sha, snapshotFiles: snapshot.included };
    } catch (error) {
      send({
        type: 'notice',
        message: `Não deu para incluir as mudanças sem commit (${error instanceof Error ? error.message : String(error)}). A equipe parte do último commit.`,
      });
      return { base: project.head, snapshotFiles: 0 };
    }
  }

  /**
   * Quem conserta, do mais barato para o mais caro: até duas IAs grátis e depois a
   * assinatura que não é o orquestrador (o GPT, quando o Claude orquestra). O Claude
   * só entra depois, na revisão, já com o erro na mão.
   */
  function repairLadder(team: Worker[]): Worker[] {
    const free = team.filter((w) => !w.local);
    const strong = team.filter((w) => w.local);
    const cheap = free.length === 1 ? [free[0]!, free[0]!] : free.slice(0, 2);
    return [...cheap, ...strong.slice(0, 1)];
  }

  /**
   * Roda a verificação e, se falhar, sobe a escada de conserto antes de o orquestrador
   * gastar cota revisando código quebrado.
   */
  async function verifyAndRepair(
    bench: Workbench,
    command: string,
    team: Worker[],
    send: (event: ChatStreamEvent) => void,
    signal: AbortSignal,
    deleted: Set<string>,
  ): Promise<CheckSummary> {
    send({ type: 'notice', message: `Rodando a verificação: ${command}` });
    let result = await runCheck(bench, command, 'equipe');
    let repairs = 0;
    const ladder = repairLadder(team);
    while (!result.ok && repairs < ladder.length && !signal.aborted) {
      const fixer = ladder[repairs]!;
      repairs += 1;
      send({
        type: 'notice',
        message: `${result.timedOut ? 'A verificação passou do tempo' : 'A verificação falhou'}. ${fixer.label} está consertando (${repairs} de ${ladder.length}).`,
      });
      const files = await bench.read(await bench.changed());
      const prompt = repairPrompt({ command, ok: false, output: result.output, repairs }, files);
      const model = chooseModel({ provider: fixer.provider, models: fixer.models }, 'forte').model;
      try {
        const text = await askWorker(fixer.provider, model, prompt, signal, { projectDir: bench.dir, role: 'conserto', what: 'consertando a verificação' });
        const edits = parseFileBlocks(text).files;
        await store.recordUsage(LOCAL_ACTOR, { provider: fixer.provider, model, tier: 'fast', outcome: 'answered' });
        if (edits.length === 0) continue;
        const applied = await bench.apply(edits);
        traceApply(`conserto ${repairs} (${fixer.label})`, applied);
        applied.deleted.forEach((d) => deleted.add(d));
        applied.written.forEach((w) => deleted.delete(w));
        if (applied.written.length === 0 && applied.deleted.length === 0) continue;
      } catch {
        await store.recordUsage(LOCAL_ACTOR, { provider: fixer.provider, model, tier: 'fast', outcome: 'failed' });
        continue;
      }
      send({ type: 'notice', message: 'Rodando a verificação de novo.' });
      result = await runCheck(bench, command, `conserto ${repairs}`);
    }
    send({
      type: 'notice',
      message: result.ok
        ? repairs > 0
          ? `A verificação passou depois de ${repairs} ${repairs === 1 ? 'conserto' : 'consertos'} da equipe.`
          : 'A verificação passou.'
        : 'A verificação ainda falha. O orquestrador vai consertar na revisão.',
    });
    return { command, ok: result.ok, output: result.output, repairs };
  }

  /**
   * Aplica as correções da revisão, confere de novo se for o caso e entrega numa
   * branch nova. Devolve o texto que vai no fim da resposta.
   */
  async function finishDelivery(options: {
    projectId: string;
    conversationId: string;
    bench: Workbench;
    team: Worker[];
    signal: AbortSignal;
    memory: MemoryContext | null;
    project: ProjectInfo;
    snapshotFiles: number;
    question: string;
    results: PieceResult[];
    reviewText: string;
    reviewer: string;
    command: string | null;
    check: CheckSummary | null;
    refused: string[];
    deleted: Set<string>;
    send: (event: ChatStreamEvent) => void;
    /** O Inteligente, para um último conserto se a verificação ainda falhar depois da revisão. */
    smartFixer: Candidate | null;
    smartCalls: number;
  }): Promise<{ text: string; smartCalls: number }> {
    const { bench, project } = options;
    let check = options.check;
    let smartCalls = options.smartCalls;
    try {
      const fixes = parseFileBlocks(options.reviewText).files;
      if (fixes.length > 0) {
        const applied = await bench.apply(fixes);
        traceApply('revisao', applied);
        options.refused.push(...applied.refused);
        applied.deleted.forEach((d) => options.deleted.add(d));
        applied.written.forEach((w) => options.deleted.delete(w));
        // A revisão mexeu nos arquivos: confere de novo, para a entrega dizer a verdade.
        if (options.command) {
          options.send({ type: 'notice', message: 'Conferindo as correções da revisão.' });
          const final = await runCheck(bench, options.command, 'depois da revisão');
          check = { command: options.command, ok: final.ok, output: final.output, repairs: check?.repairs ?? 0 };
        }
      }

      // Último degrau da escada: ainda falha, o Inteligente conserta direto, só com o erro e os arquivos.
      if (check && !check.ok && options.smartFixer && !options.signal.aborted) {
        const fixer = options.smartFixer;
        options.send({ type: 'notice', message: `A verificação ainda falha. ${fixer.label} está consertando direto.` });
        try {
          const files = await bench.read(await bench.changed());
          const text = await askWorker(fixer.provider, fixer.model, repairPrompt({ ...check, ok: false }, files), options.signal, {
            projectDir: project.root,
            role: 'conserto',
            what: 'último conserto da verificação',
            smart: true,
          });
          smartCalls += 1;
          const edits = parseFileBlocks(text).files;
          if (edits.length > 0) {
            const applied = await bench.apply(edits);
            traceApply('conserto do Claude', applied);
            options.refused.push(...applied.refused);
            applied.deleted.forEach((d) => options.deleted.add(d));
            applied.written.forEach((w) => options.deleted.delete(w));
            const final = await runCheck(bench, check.command, 'depois do conserto do Claude');
            check = { command: check.command, ok: final.ok, output: final.output, repairs: check.repairs + 1 };
          }
        } catch {
          // sem o último conserto, a entrega sai marcada como falha na verificação
        }
      }

      const title = options.question.split('\n')[0]!.trim().slice(0, 60) || 'trabalho da equipe';
      const credits = options.results
        .filter((r) => r.output)
        .map((r) => `- ${r.piece.title} (${r.label ?? 'equipe'})`)
        .join('\n');
      const verified = check ? `\n\nVerificação: ${check.command} ${check.ok ? 'passou' : 'FALHOU'}` : '';
      const done = await bench.commit(
        `VibeForge: ${title}\n\nFeito pela equipe do VibeForge:\n${credits}\n\nRevisado por: ${options.reviewer}${verified}`,
        options.refused,
      );
      if (!done) return { text: '**Nenhum arquivo mudou**, então nenhuma branch foi criada.', smartCalls };

      const list = done.changed
        .slice(0, 20)
        .map((f) => `- \`${f}\`${options.deleted.has(f) ? ' (apagado)' : ''}`)
        .join('\n');
      const more = done.changed.length > 20 ? `\n- e mais ${done.changed.length - 20}` : '';
      const refused =
        done.refused.length > 0
          ? `\n\n**Entrega incompleta:** ${done.refused.length} ${done.refused.length === 1 ? 'arquivo foi recusado' : 'arquivos foram recusados'} pelas checagens e não ${done.refused.length === 1 ? 'entrou' : 'entraram'} na branch: ${done.refused.join('; ')}. Use **Consertar** em Entregas antes de aplicar.`
          : '';
      const verification = !check
        ? options.command
          ? ''
          : '\n\nNão achei uma checagem segura para rodar sozinha neste projeto. Ligue a verificação na tela do projeto para a equipe testar antes de entregar.'
        : check.ok
          ? `\n\n**Verificação passou** (\`${check.command}\`)${check.repairs > 0 ? `, depois de ${check.repairs} ${check.repairs === 1 ? 'conserto' : 'consertos'} da equipe` : ''}.`
          : `\n\n**A verificação falhou** (\`${check.command}\`). Confira antes do merge:\n\n\`\`\`text\n${check.output.slice(-1500)}\n\`\`\``;
      const memoryNote = await updateMemoryInBranch({
        bench,
        memory: options.memory,
        team: options.team,
        signal: options.signal,
        commit: done.commit,
        facts: {
          question: options.question,
          pieces: options.results.filter((r) => r.output).map((r) => `${r.piece.title} (${r.label ?? 'equipe'})`),
          changed: done.changed.filter((f) => !options.deleted.has(f)),
          deleted: done.changed.filter((f) => options.deleted.has(f)),
          check: check ? `${check.command} ${check.ok ? 'passou' : 'falhou'}` : null,
          review: options.reviewText,
        },
      });
      // A entrega entra no histórico do projeto, onde dá para ver, consertar, aplicar ou descartar.
      const incomplete = done.refused.length > 0;
      const op = await store.addOperation(LOCAL_ACTOR, {
        projectId: options.projectId,
        conversationId: options.conversationId,
        kind: 'entrega',
        title,
        branch: done.branch,
        base: done.base,
        tip: (await branchTip(project.root, done.branch)) ?? done.commit,
        files: done.changed.length,
        check: check ? (check.ok ? 'passou' : 'falhou') : null,
        note: incomplete ? `Incompleta: ${done.refused.length} arquivo(s) recusado(s) pelas checagens.` : null,
        smartCalls,
      });

      // Aplicar sozinho: só quando a pessoa ligou, e só com tudo passando (verificação de verdade, nada recusado).
      let autoApplied = '';
      const settings = await store.getProject(LOCAL_ACTOR, options.projectId);
      if (settings?.autoApply) {
        if (check?.ok && !incomplete) {
          const applied = await applyDelivery(project.root, done.branch, `VibeForge: aplicar "${title}"`);
          if ('ok' in applied) {
            await store.updateOperation(LOCAL_ACTOR, op.id, {
              status: 'aplicada',
              target: applied.target,
              tip: applied.tip,
              mergeCommit: applied.mergeCommit,
              note: `Aplicada sozinha na ${applied.target}: passou em todas as checagens.`,
            });
            autoApplied = `\n\n**Aplicada sozinha** na branch \`${applied.target}\`, porque passou em todas as checagens. Para voltar atrás, use **Desfazer** em Entregas.`;
          } else {
            await store.updateOperation(LOCAL_ACTOR, op.id, { note: `Não apliquei sozinho: ${applied.error}` });
            autoApplied = `\n\nNão apliquei sozinho: ${applied.error}`;
          }
        } else {
          autoApplied = '\n\nNão apliquei sozinho porque nem tudo passou nas checagens. Confira em Entregas.';
        }
      }
      const bring =
        options.snapshotFiles > 0
          ? `A branch começa com uma cópia ${options.snapshotFiles === 1 ? 'da sua mudança sem commit' : `das suas ${options.snapshotFiles} mudanças sem commit`}: faça o commit ${options.snapshotFiles === 1 ? 'dela' : 'delas'} antes de aplicar. Como a branch já tem essas mudanças, elas não entram em conflito com elas mesmas.`
          : '';
      const where = autoApplied.includes('**Aplicada sozinha**')
        ? autoApplied.trim()
        : `A sua pasta e a branch \`${project.branch}\` não foram alteradas. Para trazer o trabalho, abra a tela do projeto, em **Entregas**: dá para ver as mudanças, **Consertar**, **Aplicar** ou **Descartar**.${bring ? ` ${bring}` : ''}${autoApplied}`;
      const text = `---
**Entregue na branch \`${done.branch}\`**. ${done.changed.length} ${done.changed.length === 1 ? 'arquivo mudou' : 'arquivos mudaram'}:
${list}${more}${refused}${verification}

${where}${memoryNote ? `\n\n${memoryNote}` : ''}

_Chamadas do Inteligente nesta entrega: ${smartCalls}._`;
      return { text, smartCalls };
    } catch (error) {
      app.log.warn('falha ao entregar na branch');
      return { text: `**Não foi possível criar a branch:** ${error instanceof Error ? error.message : String(error)}. Os arquivos estão na resposta acima.`, smartCalls };
    }
  }

  const today = () => new Date().toISOString().slice(0, 10);

  /**
   * Grava a memória (com a fila de "lembra/esquece" e o que a entrega ensinou) e o trecho
   * marcado no CLAUDE.md e no AGENTS.md, num commit à parte na mesma branch.
   * Quem propõe as mudanças é uma IA grátis da equipe; quem aplica são as regras da memória.
   */
  async function writeMemory(
    bench: Workbench,
    memory: Memory,
    fileExisted: boolean,
  ): Promise<boolean> {
    const current = (await bench.read([MEMORY_PATH]))[0]?.content ?? null;
    // Sem arquivo e sem nada a anotar: não cria um arquivo vazio na branch de ninguém.
    if (current === null && !fileExisted && countEntries(memory) === 0) return false;
    const next = serializeMemory(trimMemory(memory).memory);
    const edits: FileEdit[] = [];
    if (next !== current) edits.push({ path: MEMORY_PATH, content: next });
    // O trecho marcado só entra quando a memória existe (ou está nascendo agora).
    if (fileExisted || edits.length > 0) {
      for (const agentFile of ['CLAUDE.md', 'AGENTS.md']) {
        const before = (await bench.read([agentFile]))[0]?.content ?? null;
        const after = withAgentBlock(before);
        if (after !== before) edits.push({ path: agentFile, content: after });
      }
    }
    if (edits.length === 0) return false;
    const applied = await bench.apply(edits);
    return applied.written.length > 0;
  }

  async function updateMemoryInBranch(options: {
    bench: Workbench;
    memory: MemoryContext | null;
    team: Worker[];
    signal: AbortSignal;
    commit: string;
    /** O que a entrega fez: é daqui que a memória aprende. */
    facts: Omit<Parameters<typeof memoryUpdatePrompt>[0], 'memory'>;
  }): Promise<string> {
    if (!options.memory) return '';
    try {
      // Parte da memória como está na branch (com o que a equipe escreveu) mais a fila do chat.
      const inBranch = (await options.bench.read([MEMORY_PATH]))[0]?.content ?? '';
      const pending = await store.listPendingMemory(LOCAL_ACTOR, options.bench.root);
      let memory = applyPending(parseMemory(inBranch), pending);
      let added = 0;
      let removed = 0;

      // A IA mais barata e rápida propõe; API grátis antes de assinatura.
      const updater = options.team.find((w) => !w.local) ?? options.team[0];
      if (updater && !options.signal.aborted) {
        const model = chooseModel({ provider: updater.provider, models: updater.models }, 'media').model;
        try {
          const text = await askWorker(
            updater.provider,
            model,
            memoryUpdatePrompt({ ...options.facts, memory: serializeMemory(memory) }),
            options.signal,
            { quick: true, role: 'memoria', what: 'atualizando a memória' },
          );
          const result = applyOps(memory, parseMemoryOps(text), { date: today(), commit: options.commit.slice(0, 7) });
          memory = result.memory;
          added = result.added.length;
          removed = result.removed.length;
          await store.recordUsage(LOCAL_ACTOR, { provider: updater.provider, model, tier: 'fast', outcome: 'answered' });
        } catch {
          await store.recordUsage(LOCAL_ACTOR, { provider: updater.provider, model, tier: 'fast', outcome: 'failed' });
        }
      }

      // Pastas que a entrega tocou e que ainda não têm frase no mapa ganham uma, pela mesma IA grátis.
      if (updater && !options.signal.aborted) {
        const touched = new Set(options.facts.changed.map(folderOf));
        const map = buildMap(await projectSymbols(options.bench.dir, { maxFiles: 3_000, maxBytes: 150_000, ttlMs: 0 }), mapDescriptions(memory));
        const missing = map.filter((f) => touched.has(f.folder) && !f.description).slice(0, 12);
        if (missing.length > 0) {
          const described = await describeFolders(options.team, missing, options.signal);
          memory = withMapDescriptions(memory, described.descriptions).memory;
        }
      }

      const changed = await writeMemory(options.bench, memory, options.memory.fileExists || inBranch !== '');
      if (!changed) return '';
      const sha = await options.bench.commitMore('VibeForge: memória do projeto');
      if (!sha) return '';
      await store.clearPendingMemory(LOCAL_ACTOR, pending.map((p) => p.id));
      const parts = [
        added > 0 ? `${added} ${added === 1 ? 'anotação nova' : 'anotações novas'}` : null,
        removed > 0 ? `${removed} ${removed === 1 ? 'tirada' : 'tiradas'}` : null,
        pending.length > 0 ? `${pending.length} ${pending.length === 1 ? 'pedido seu' : 'pedidos seus'} do chat` : null,
      ].filter(Boolean);
      return `**Memória atualizada** num commit à parte, na mesma branch${parts.length > 0 ? `: ${parts.join(', ')}` : ''}. Ela fica em \`${MEMORY_PATH}\`.`;
    } catch (error) {
      app.log.warn('falha ao atualizar a memória');
      return `A memória não foi atualizada desta vez (${error instanceof Error ? error.message : String(error)}).`;
    }
  }

  /**
   * Uma IA grátis escreve uma frase para cada pasta, em lotes pequenos.
   * Se uma falhar ou responder fora do formato, a próxima da equipe tenta o mesmo lote:
   * o mapa não fica refém de um provedor só. O motivo da falha volta para a tela.
   */
  async function describeFolders(
    team: Worker[],
    folders: MapFolder[],
    signal: AbortSignal,
  ): Promise<{ descriptions: Record<string, string>; by: string[]; problem: string | null }> {
    const free = team.filter((w) => !w.local);
    const writers = free.length > 0 ? free : team;
    const descriptions: Record<string, string> = {};
    const by = new Set<string>();
    let problem: string | null = null;
    for (let i = 0; i < folders.length && !signal.aborted; i += MAP_BATCH) {
      const batch = folders.slice(i, i + MAP_BATCH);
      for (const writer of writers) {
        if (signal.aborted) break;
        const model = chooseModel({ provider: writer.provider, models: writer.models }, 'leve').model;
        try {
          const text = await askWorker(writer.provider, model, mapPrompt(batch), signal, {
            quick: true,
            role: 'memoria',
            what: 'descrevendo pastas do mapa',
          });
          const parsed = parseMapDescriptions(
            text,
            batch.map((f) => f.folder),
          );
          await store.recordUsage(LOCAL_ACTOR, { provider: writer.provider, model, tier: 'fast', outcome: 'answered' });
          if (Object.keys(parsed).length === 0) {
            problem ??= `${writer.label} respondeu fora do formato pedido.`;
            continue;
          }
          Object.assign(descriptions, parsed);
          by.add(writer.label);
          break;
        } catch (error) {
          await store.recordUsage(LOCAL_ACTOR, { provider: writer.provider, model, tier: 'fast', outcome: 'failed' });
          problem ??= `${writer.label}: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
    }
    return { descriptions, by: [...by], problem };
  }

  /** Grava a memória agora, numa branch só dela, sem esperar uma entrega da equipe. */
  async function saveMemoryNow(
    project: Project,
    info: ProjectInfo,
    transform?: (memory: Memory, project: ProjectInfo) => Promise<{ memory: Memory; note: string; skip?: boolean }>,
  ): Promise<{ branch: string | null; message: string }> {
    const ctx = await loadMemory(info);
    let note = '';
    if (transform) {
      const result = await transform(ctx.memory, info);
      // Nada mudou: não vale criar uma branch para o usuário aplicar à toa.
      if (result.skip) return { branch: null, message: result.note };
      ctx.memory = result.memory;
      note = result.note;
    }
    const pending = await store.listPendingMemory(LOCAL_ACTOR, info.root);
    const snapshot = await snapshotWorkingTree(info.root, info.head, join(worktreesDir(), 'indices')).catch(() => null);
    const bench = await Workbench.open({
      root: info.root,
      base: snapshot?.sha ?? info.head,
      branchHint: 'memoria do projeto',
      worktreesDir: worktreesDir(),
    });
    try {
      if (!(await writeMemory(bench, ctx.memory, true))) return { branch: null, message: note || 'A memória já está gravada como está.' };
      const done = await bench.commit('VibeForge: memória do projeto');
      if (!done) return { branch: null, message: note || 'A memória já está gravada como está.' };
      await store.clearPendingMemory(LOCAL_ACTOR, pending.map((p) => p.id));
      await store.addOperation(LOCAL_ACTOR, {
        projectId: project.id,
        kind: 'memoria',
        title: transform ? 'Mapa do projeto' : 'Memória do projeto',
        branch: done.branch,
        base: done.base,
        tip: done.commit,
        files: done.changed.length,
      });
      return {
        branch: done.branch,
        message: `${note ? `${note} ` : ''}Memória gravada numa branch à parte. Aplique em Entregas para ela entrar no projeto.`,
      };
    } finally {
      await bench.close();
    }
  }

  /** "Lembra que..." e "esquece...": o VibeForge mesmo responde, sem gastar nenhuma IA. */
  async function memoryReply(command: { kind: 'remember' | 'forget'; content: string }, projectId: string | null): Promise<string> {
    const project = await projectById(projectId);
    if (!project) {
      return 'Esta conversa não está em nenhum projeto, então não tenho onde guardar. Abra uma sessão dentro de um projeto (ou mova esta para um) e peça de novo. A memória fica num arquivo dentro dele, `.vibeforge/memoria.md`, que você pode ler e editar.';
    }
    if ('error' in project.info) return `Não consegui abrir a pasta do projeto: ${project.info.error}`;
    const ctx = await loadMemory(project.info);
    if (command.kind === 'remember') {
      const result = remember(ctx.memory, command.content, today());
      const entry = result.added[0];
      if (!entry) return `Não anotei: ${result.refused[0] ?? 'não entendi o que anotar'}.`;
      await store.addPendingMemory(LOCAL_ACTOR, project.info.root, 'remember', entry.text);
      return `Anotado como fixo: “${entry.text}”. Já vale a partir da próxima resposta. Vai para \`${MEMORY_PATH}\` na próxima entrega da equipe, ou agora, na tela do projeto → Salvar memória agora.`;
    }
    const result = forget(ctx.memory, command.content);
    const entry = result.removed[0];
    if (entry) {
      await store.addPendingMemory(LOCAL_ACTOR, project.info.root, 'forget', entry.text);
      return `Esquecido: “${entry.text}”. Já não vale a partir da próxima resposta, e sai do arquivo na próxima entrega.`;
    }
    if (result.candidates) {
      return `Achei ${result.candidates.length} anotações com isso e não apaguei nenhuma, para não tirar a errada:\n\n${result.candidates
        .map((c) => `- ${c.text}`)
        .join('\n')}\n\nDiga "esquece" com mais palavras da que você quer tirar.`;
    }
    return 'Não achei nenhuma anotação com isso na memória.';
  }

  /** Responde sem IA, no mesmo formato de streaming da conversa. */
  async function respondLocally(
    reply: FastifyReply,
    args: { conversationId: string; userMessage: ChatMessage; text: string; reason: string },
  ) {
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Content-Type-Options': 'nosniff',
    });
    const send = (event: ChatStreamEvent) => reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
    const id = randomUUID();
    send({ type: 'start', userMessage: args.userMessage, assistantMessageId: id, replacedMessageId: null });
    send({ type: 'delta', text: args.text });
    const message = await store.addMessage(LOCAL_ACTOR, {
      id,
      conversationId: args.conversationId,
      role: 'assistant',
      content: args.text,
      provider: null,
      model: null,
      tier: null,
      routeReason: args.reason,
    });
    send({ type: 'done', message });
    reply.raw.end();
  }

  const WEIGHT_ORDER: Record<PieceWeight, number> = { forte: 0, media: 1, leve: 2 };

  /** A equipe trabalha nos pedaços ao mesmo tempo, e a tela acompanha cada um. */
  async function runTeam(
    pieces: DivisionPiece[],
    workers: Worker[],
    send: (event: ChatStreamEvent) => void,
    signal: AbortSignal,
    project: TeamRun | null,
  ): Promise<PieceResult[]> {
    const routing = await store.getRouting(LOCAL_ACTOR);
    const byProvider = new Map(workers.map((w) => [w.provider, w]));
    const byId = new Map(pieces.map((p) => [p.id, p]));
    const modelFor = (provider: ProviderId, weight: PieceWeight) =>
      chooseModel({ provider, models: byProvider.get(provider)?.models ?? [] }, weight).model;

    const state = new Map<string, TeamPiece>(
      pieces.map((p) => [
        p.id,
        { id: p.id, title: p.title, weight: p.weight, status: 'waiting', label: null, model: null, error: null, files: null },
      ]),
    );
    send({ type: 'team', pieces: [...state.values()] });
    const update = (id: string, patch: Partial<TeamPiece>) => {
      const next = { ...state.get(id)!, ...patch };
      state.set(id, next);
      send({ type: 'piece', piece: next });
    };

    const results = new Map<string, PieceResult>();
    const filesOf = new Map<string, FileEdit[]>();
    // Os pedaços mais pesados saem primeiro, e a primeira vaga é da executora mais forte.
    const tasks = [...pieces]
      .sort((a, b) => WEIGHT_ORDER[a.weight] - WEIGHT_ORDER[b.weight])
      .map((p) => ({ id: p.id, title: p.title, prompt: p.prompt }));

    // Pedaço forte vai para o executor forte (a assinatura), quando a equipe tem um.
    const strong = new Set(workers.filter((w) => w.local).map((w) => w.provider));
    for await (const event of runTasks({
      tasks,
      executors: workers.map((w) => ({ provider: w.provider, model: w.models[0]!, label: w.label })),
      workers: routing.workers,
      canRun: (task, executor) => strong.size === 0 || byId.get(task.id)?.weight !== 'forte' || strong.has(executor.provider),
      signal,
      describeError: (error) => (error instanceof CheckRefusal ? error.message : describeAnyError(error)),
      run: async (task, executor, taskSignal) => {
        const piece = byId.get(task.id)!;
        const model = modelFor(executor.provider, piece.weight);
        try {
          const { output, files } = await runWorker(executor.provider, model, piece, taskSignal, project);
          if (files) filesOf.set(task.id, files);
          await store.recordUsage(LOCAL_ACTOR, { provider: executor.provider, model, tier: 'fast', outcome: 'answered' });
          return output;
        } catch (error) {
          await store.recordUsage(LOCAL_ACTOR, { provider: executor.provider, model, tier: 'fast', outcome: 'failed' });
          throw error;
        }
      },
    })) {
      const piece = byId.get(event.taskId)!;
      if (event.type === 'task-start') {
        update(piece.id, {
          status: 'running',
          label: event.executor.label,
          model: modelFor(event.executor.provider, piece.weight),
          error: null,
        });
      } else if (event.type === 'task-retry') {
        update(piece.id, { status: 'retry', error: event.error });
      } else if (event.type === 'task-done') {
        const files = filesOf.get(piece.id);
        update(piece.id, { status: 'done', error: null, files: files ? files.length : null });
        results.set(piece.id, { piece, label: event.executor.label, output: event.output, error: null, files });
      } else {
        update(piece.id, { status: 'failed', error: event.error });
        results.set(piece.id, { piece, label: null, output: null, error: event.error });
      }
    }
    if (signal.aborted) throw new Error('Resposta interrompida.');
    // Pedaço que nem começou entra como falha: a revisão precisa saber para fazer ela mesma.
    return pieces.map((p) => results.get(p.id) ?? { piece: p, label: null, output: null, error: 'não foi executado' });
  }

  /** Envia uma mensagem e transmite a resposta. */
  app.post<{ Params: { id: string } }>('/api/conversations/:id/messages', async (request, reply) => {
    const conversation = await store.getConversation(LOCAL_ACTOR, request.params.id);
    if (!conversation) return reply.code(404).send({ error: 'Conversa não encontrada.' });
    const body = sendMessageSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Mensagem vazia ou longa demais.' });

    // "Lembra que..." e "esquece...": resposta na hora, sem IA nenhuma, nem conectada.
    const command = memoryCommand(body.data.content);
    if (command) {
      const userMessage = await store.addMessage(LOCAL_ACTOR, { conversationId: conversation.id, role: 'user', content: body.data.content });
      await respondLocally(reply, {
        conversationId: conversation.id,
        userMessage,
        text: await memoryReply(command, conversation.projectId),
        reason: 'memória do projeto, sem IA',
      });
      return;
    }

    const plan = await currentPlan();
    if (!plan) return reply.code(409).send({ error: 'Nenhuma IA conectada. Abra as configurações e conecte um provedor.' });

    const text = body.data.content;
    if (!text && body.data.attachmentIds.length === 0) return reply.code(400).send({ error: 'Mensagem vazia.' });
    const userMessage = await store.addMessage(LOCAL_ACTOR, {
      conversationId: conversation.id,
      role: 'user',
      content: text,
    });
    const files = await store.attachToMessage(LOCAL_ACTOR, userMessage.id, body.data.attachmentIds);
    userMessage.attachments = files.map(({ id, name, kind, mime, bytes }) => ({ id, name, kind, mime, bytes }));
    // O título vem da primeira mensagem com conteúdo, não de um "oi".
    const title = text || files[0]?.name;
    if (conversation.title === 'Nova conversa' && title && !isSmallTalk(title)) {
      await store.renameConversation(LOCAL_ACTOR, conversation.id, titleFrom(title));
    }
    const history = await store.listMessages(LOCAL_ACTOR, conversation.id);
    if (conversation.projectId) await store.touchProject(LOCAL_ACTOR, conversation.projectId);
    await respond(request, reply, {
      conversationId: conversation.id,
      projectId: conversation.projectId,
      history,
      question: text,
      mode: body.data.mode,
      plan,
      userMessage,
      replacedMessageId: null,
    });
  });

  /** Gera de novo a última resposta, por padrão com o modelo inteligente. A anterior só some se a nova der certo. */
  app.post<{ Params: { id: string } }>('/api/conversations/:id/regenerate', async (request, reply) => {
    const conversation = await store.getConversation(LOCAL_ACTOR, request.params.id);
    if (!conversation) return reply.code(404).send({ error: 'Conversa não encontrada.' });
    const body = regenerateSchema.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send({ error: 'Dados inválidos.' });
    const plan = await currentPlan();
    if (!plan) return reply.code(409).send({ error: 'Nenhuma IA conectada. Abra as configurações e conecte um provedor.' });

    const messages = await store.listMessages(LOCAL_ACTOR, conversation.id);
    const last = messages.at(-1);
    if (!last) return reply.code(409).send({ error: 'Não há nada para responder.' });

    // Quando a resposta falhou, a pergunta ficou sem par: aqui ela é respondida, sem duplicar nada.
    if (last.role === 'user') {
      await respond(request, reply, {
        conversationId: conversation.id,
        projectId: conversation.projectId,
        history: messages,
        question: last.content,
        mode: body.data.mode,
        plan,
        userMessage: null,
        replacedMessageId: null,
      });
      return;
    }

    const question = messages.at(-2);
    if (question?.role !== 'user') return reply.code(409).send({ error: 'Não há resposta para gerar de novo.' });
    // Pedir outra resposta é sinal de que esta não serviu: entra no histórico do modelo.
    if (last.provider && last.model && last.tier) {
      await store.recordUsage(LOCAL_ACTOR, { provider: last.provider, model: last.model, tier: last.tier, outcome: 'redone' });
    }
    await store.markRegenerated(LOCAL_ACTOR, last.id);
    await respond(request, reply, {
      conversationId: conversation.id,
      projectId: conversation.projectId,
      history: messages.slice(0, -1),
      question: question.content,
      mode: body.data.mode,
      plan,
      userMessage: null,
      replacedMessageId: last.id,
    });
  });

  // ---------- Interface ----------

  const webDist = options.webDist;
  if (webDist && existsSync(join(webDist, 'index.html'))) {
    const indexHtml = readFileSync(join(webDist, 'index.html'), 'utf8').replace(TOKEN_PLACEHOLDER, token);
    await app.register(fastifyStatic, { root: webDist, index: false, wildcard: false, cacheControl: false });
    const sendIndex = (_req: unknown, reply: import('fastify').FastifyReply) =>
      reply.header('Content-Security-Policy', CONTENT_SECURITY_POLICY).type('text/html; charset=utf-8').send(indexHtml);
    app.get('/', sendIndex);
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/')) return sendIndex(request, reply);
      return reply.code(404).send({ error: 'Não encontrado.' });
    });
  }

  return app;
}

function titleFrom(content: string): string {
  const line = content.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 57)}...` : line;
}
