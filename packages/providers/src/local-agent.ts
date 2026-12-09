import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import type { LocalAgentStatus } from '@vibeforge/shared';

/**
 * Executa o Claude Code já instalado no computador do usuário.
 *
 * Regras que este módulo segue, e que não devem ser afrouxadas:
 * - O binário é executado **como publicado pela Anthropic**, sem modificação.
 * - Nenhum método de autenticação dele é removido, desabilitado ou restringido:
 *   o ambiente é repassado intacto, então ele decide sozinho entre login da assinatura
 *   e ANTHROPIC_API_KEY, exatamente como faria no terminal.
 * - O VibeForge **nunca** lê, guarda nem repassa credenciais ou tokens de sessão.
 *   Quem faz login é o usuário, pelo próprio programa (`claude`, e `/login` dentro dele).
 * - O uso é cobrado direto na conta em que o usuário fez login.
 */

const BIN = 'claude';

/** Ferramentas de leitura, liberadas só quando há um projeto escolhido pelo usuário. */
const READ_TOOLS = ['Read', 'Glob', 'Grep'];

/** Ferramentas desligadas no modo conversa: aqui ele responde, não mexe em arquivos. */
const CHAT_DISALLOWED = [
  'Task',
  'Bash',
  'Edit',
  'Write',
  'Read',
  'NotebookEdit',
  'WebFetch',
  'WebSearch',
  'Glob',
  'Grep',
];

export interface ResolvedBinary {
  path: string;
  /** .cmd e .bat no Windows só rodam através do shell. */
  useShell: boolean;
}

/**
 * Lugares onde o instalador oficial costuma deixar o programa.
 * Serve para quando a instalação deu certo mas a pasta não entrou no PATH,
 * que é o caso mais comum no Windows.
 */
function knownLocations(bin: string): string[] {
  const home = homedir();
  const windows = platform() === 'win32';
  return windows
    ? [
        join(home, '.local', 'bin', `${bin}.exe`),
        join(home, '.local', 'bin', `${bin}.cmd`),
        join(home, 'AppData', 'Local', 'Programs', bin, `${bin}.exe`),
        // Instalação pelo npm.
        join(home, 'AppData', 'Roaming', 'npm', `${bin}.cmd`),
      ]
    : [join(home, '.local', 'bin', bin), '/usr/local/bin/' + bin, '/opt/homebrew/bin/' + bin];
}

/** Procura o executável no PATH e, se não achar, nos lugares padrão de instalação. */
export async function resolveBinary(bin = BIN): Promise<ResolvedBinary | null> {
  const windows = platform() === 'win32';
  const finder = windows ? 'where' : 'which';
  const fromKnownLocation = (): ResolvedBinary | null => {
    const found = knownLocations(bin).find((path) => existsSync(path));
    return found ? { path: found, useShell: /\.(cmd|bat)$/i.test(found) } : null;
  };
  try {
    const child = spawn(finder, [bin], { stdio: ['ignore', 'pipe', 'ignore'], shell: windows });
    let out = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    const [code] = (await once(child, 'close')) as [number | null];
    if (code !== 0) return fromKnownLocation();
    const paths = out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    // No Windows o `where` costuma listar o script sem extensão antes do .cmd; o .cmd é o que roda.
    const chosen = windows ? (paths.find((p) => /\.(cmd|bat|exe)$/i.test(p)) ?? paths[0]) : paths[0];
    if (!chosen) return fromKnownLocation();
    return { path: chosen, useShell: /\.(cmd|bat)$/i.test(chosen) };
  } catch {
    return fromKnownLocation();
  }
}

/** Detecção rápida e gratuita: só pergunta a versão, sem consumir nada da assinatura. */
export async function detectLocalAgent(timeoutMs = 15_000): Promise<LocalAgentStatus> {
  const resolved = await resolveBinary();
  if (!resolved) {
    return {
      installed: false,
      version: null,
      problem:
        'O Claude Code não foi encontrado. Se você acabou de instalar, feche o VibeForge e abra de novo. Se ainda não instalou, veja os passos abaixo.',
    };
  }
  try {
    const child = spawn(resolved.path, ['--version'], {
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: resolved.useShell,
      timeout: timeoutMs,
    });
    let out = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    const [code] = (await once(child, 'close')) as [number | null];
    if (code !== 0) {
      return { installed: false, version: null, problem: 'O Claude Code está instalado, mas não respondeu. Tente abrir o terminal e rodar: claude --version' };
    }
    return { installed: true, version: out.trim().split('\n')[0] ?? null, problem: null };
  } catch {
    return { installed: false, version: null, problem: 'Não foi possível executar o Claude Code neste computador.' };
  }
}

export interface LocalTurn {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Pastas extras que o agente pode LER, além da pasta em que roda. Usado para ele
 * abrir as imagens que o usuário anexou, que ficam fora do projeto.
 */
export interface LocalRunExtras {
  readDirs?: string[];
}

/** Monta a conversa num único texto, já que o modo print recebe um prompt só. */
export function renderConversation(history: LocalTurn[]): string {
  const previous = history.slice(0, -1);
  const current = history.at(-1);
  const parts: string[] = [];
  if (previous.length > 0) {
    parts.push('<conversa_ate_agora>');
    for (const turn of previous) {
      parts.push(`${turn.role === 'user' ? 'Pessoa' : 'Você'}: ${turn.content}`);
    }
    parts.push('</conversa_ate_agora>', '');
  }
  parts.push(current?.content ?? '');
  return parts.join('\n');
}

export interface LocalAgentRun {
  binary: ResolvedBinary;
  /** Apelido validado: sonnet, opus ou fable. */
  model: string;
  systemPrompt: string;
  history: LocalTurn[];
  /** Pasta em que o agente roda: uma pasta vazia, ou o projeto escolhido pelo usuário. */
  cwd: string;
  /** Libera Read, Glob e Grep para ler o projeto. Escrever e executar continuam bloqueados. */
  readProject?: boolean;
  /** Pastas extras que ele pode ler (os anexos do chat). Também liberam Read. */
  readDirs?: string[];
  /** Avisa cada ferramenta que o agente usou (para medir quanto ele lê do projeto). */
  onToolUse?: (name: string) => void;
  signal: AbortSignal;
}

export class LocalAgentError extends Error {
  constructor(
    message: string,
    readonly friendly: string,
    /** Reaproveita a lógica de espera e substituição já usada com os provedores de API. */
    readonly statusCode?: number,
  ) {
    super(message);
  }
}

/** Traduz a falha do agente numa frase que o usuário consegue agir em cima. */
export function describeLocalAgentError(error: unknown): string | null {
  if (error instanceof LocalAgentError) return error.friendly;
  return null;
}

/** 429 faz o roteador esperar e tentar outra IA, como já acontece com as de API. */
function statusFor(raw: string): number | undefined {
  return /usage limit|rate limit|quota|too many requests/i.test(raw) ? 429 : undefined;
}

/**
 * O trecho da mensagem original que ajuda a entender o erro, numa linha só.
 * Vai junto com a frase amigável: sem ele, um erro classificado errado vira um beco sem saída.
 */
export function errorDetail(raw: string, max = 240): string {
  const clean = raw
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const line = clean.find((l) => /error|erro|fail|denied|invalid|not |unable|cannot|can't/i.test(l)) ?? clean[0] ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

const withDetail = (message: string, raw: string) => {
  const detail = errorDetail(raw);
  return detail ? `${message} Mensagem do Claude Code: "${detail}"` : message;
};

function friendlyFor(raw: string): string {
  const text = raw.toLowerCase();
  // Antes do login: "model not found" também tem "not found", e não é programa ausente.
  if (/(model|modelo).{0,60}(not available|not found|isn't available|is not available|not supported|does not exist|invalid|not allowed)|not available on your (plan|subscription)|upgrade to (max|pro)/.test(text)) {
    return withDetail(
      'Esse modelo não está disponível no seu plano do Claude. Troque o modelo para sonnet em Configurações → Claude pela assinatura.',
      raw,
    );
  }
  if (/authentication|not (signed|logged) in|unauthorized|please run .*login|\/login|invalid api key|oauth/.test(text)) {
    return withDetail('O Claude Code não está logado. Abra o terminal, rode: claude, entre com a sua conta do Claude e tente de novo.', raw);
  }
  if (/usage limit|rate limit|quota|too many requests/.test(text)) {
    return withDetail('A sua assinatura do Claude atingiu o limite de uso por enquanto. Tente mais tarde ou use outra IA.', raw);
  }
  if (/enoent|command not found|is not recognized/.test(text)) {
    return 'O Claude Code não foi encontrado neste computador.';
  }
  return withDetail('O Claude Code não conseguiu responder.', raw);
}

/**
 * Roda o agente e entrega a resposta em pedaços, conforme ela é escrita.
 * Erros viram mensagens amigáveis; nada de credencial passa por aqui.
 */
export async function* streamLocalAgent(run: LocalAgentRun): AsyncGenerator<string> {
  const args = [
    '--print',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--model',
    run.model,
    '--append-system-prompt',
    run.systemPrompt,
    ...(run.readDirs?.length ? ['--add-dir', ...run.readDirs] : []),
    '--disallowedTools',
    ...(run.readProject || run.readDirs?.length ? CHAT_DISALLOWED.filter((t) => !READ_TOOLS.includes(t)) : CHAT_DISALLOWED),
    '--disable-slash-commands',
  ];

  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawn(run.binary.path, args, {
      cwd: run.cwd,
      shell: run.binary.useShell,
      stdio: ['pipe', 'pipe', 'pipe'],
      // O ambiente vai intacto: é ele que carrega o login que o usuário já fez.
      env: process.env,
    });
  } catch (error) {
    throw new LocalAgentError(String(error), friendlyFor(String(error)), statusFor(String(error)));
  }

  const stop = () => child.kill();
  run.signal.addEventListener('abort', stop, { once: true });

  child.stdin.end(renderConversation(run.history));

  let stderr = '';
  child.stderr.on('data', (c: Buffer) => (stderr += c.toString()));

  const queue: string[] = [];
  let buffer = '';
  let sawPartial = false;
  let emitted = 0;
  let blocksEmitted = 0;
  let fallback = '';
  let failure: string | null = null;

  const toolsSeen = new Set<string>();
  const handle = (line: string) => {
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return; // linha que não é JSON: ignora, o texto vem pelos eventos
    }
    const type = event.type;

    if (type === 'assistant' && run.onToolUse) {
      const blocks = (event.message as { content?: Array<{ type?: string; id?: string; name?: string }> } | undefined)?.content ?? [];
      for (const block of blocks) {
        if (block.type !== 'tool_use' || !block.name) continue;
        const id = block.id ?? `${block.name}:${toolsSeen.size}`;
        if (toolsSeen.has(id)) continue;
        toolsSeen.add(id);
        run.onToolUse(block.name);
      }
    }

    if (type === 'stream_event') {
      const inner = event.event as { type?: string; delta?: { type?: string; text?: string } } | undefined;
      if (inner?.type === 'content_block_delta' && inner.delta?.type === 'text_delta' && inner.delta.text) {
        sawPartial = true;
        queue.push(inner.delta.text);
      }
      return;
    }

    if (type === 'assistant' && !sawPartial) {
      // Sem pedaços parciais: entrega cada bloco de texto inteiro, sem repetir os já entregues.
      const content = (event.message as { content?: Array<{ type?: string; text?: string }> } | undefined)?.content ?? [];
      const texts = content.filter((b) => b.type === 'text' && b.text).map((b) => b.text!);
      for (const text of texts.slice(blocksEmitted)) queue.push(text);
      blocksEmitted = texts.length;
      return;
    }

    if (type === 'result') {
      const text = typeof event.result === 'string' ? event.result : '';
      if (event.is_error) failure = text || stderr;
      else fallback = text;
    }
  };

  child.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString();
    let index = buffer.indexOf('\n');
    while (index !== -1) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line) handle(line);
      index = buffer.indexOf('\n');
    }
  });

  const finished = once(child, 'close') as Promise<[number | null]>;
  let done = false;
  void finished.then(() => (done = true));

  // Vai entregando o que já chegou enquanto o processo roda.
  while (!done || queue.length > 0) {
    if (queue.length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      continue;
    }
    const text = queue.shift()!;
    emitted += text.length;
    yield text;
  }

  const [code] = await finished;
  run.signal.removeEventListener('abort', stop);
  if (buffer.trim()) handle(buffer.trim());
  while (queue.length > 0) {
    const text = queue.shift()!;
    emitted += text.length;
    yield text;
  }

  if (run.signal.aborted) return;
  if (failure) throw new LocalAgentError(failure, friendlyFor(failure), statusFor(failure));
  if (emitted === 0 && fallback) {
    yield fallback;
    return;
  }
  if (emitted === 0) {
    const raw = stderr.trim() || `o programa terminou com código ${code}`;
    throw new LocalAgentError(raw, friendlyFor(raw), statusFor(raw));
  }
}

/** O que o servidor usa para falar com o agente local. Trocável nos testes. */
export interface LocalAgentAdapter {
  detect(): Promise<LocalAgentStatus>;
  stream(options: {
    model: string;
    system: string;
    history: LocalTurn[];
    signal: AbortSignal;
    /** Pasta do projeto, quando o usuário escolheu uma: o agente pode ler, nunca escrever. */
    projectDir?: string;
    /** Cada ferramenta usada pelo agente, para medir quanto ele lê do projeto. */
    onToolUse?: (name: string) => void;
    /** Pastas extras que ele pode ler, como a dos anexos do chat (Claude Code). */
    readDirs?: string[];
    /** Imagens anexadas, como caminhos absolutos (Codex manda com --image). */
    images?: string[];
  }): AsyncIterable<string>;
}

export function createLocalAgentAdapter(cwd: string): LocalAgentAdapter {
  let cached: ResolvedBinary | null = null;
  const resolve = async () => {
    if (!cached) cached = await resolveBinary();
    return cached;
  };
  return {
    detect: async () => {
      cached = null; // sempre procura de novo: o usuário pode ter acabado de instalar
      return detectLocalAgent();
    },
    stream: async function* (options) {
      const binary = await resolve();
      if (!binary) {
        throw new LocalAgentError('binário não encontrado', friendlyFor('not found'));
      }
      yield* streamLocalAgent({
        binary,
        model: options.model,
        systemPrompt: options.system,
        history: options.history,
        cwd: options.projectDir ?? cwd,
        readProject: Boolean(options.projectDir),
        readDirs: options.readDirs,
        onToolUse: options.onToolUse,
        signal: options.signal,
      });
    },
  };
}
