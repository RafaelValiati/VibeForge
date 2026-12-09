import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODEX_DEFAULT_MODEL, CODEX_MODEL_PATTERN, type LocalAgentStatus } from '@vibeforge/shared';
import {
  LocalAgentError,
  renderConversation,
  resolveBinary,
  type LocalAgentAdapter,
  type LocalTurn,
  type ResolvedBinary,
} from './local-agent.js';

/**
 * Executa o Codex já instalado no computador do usuário, com o login do ChatGPT que ele fez.
 *
 * Mesmas regras do Claude Code, e que não devem ser afrouxadas:
 * - O binário é executado **como publicado pela OpenAI**, sem modificação.
 * - Nenhum método de autenticação é removido: o ambiente vai intacto, e o próprio Codex
 *   decide entre o login do ChatGPT e uma chave de API, como faria no terminal.
 * - O VibeForge **nunca** lê, guarda nem repassa credenciais (nem o auth.json do Codex).
 *   Quem faz login é o usuário, pelo próprio programa (`codex login`).
 * - Com login do ChatGPT, o uso entra no plano do usuário (Plus/Pro), sem cobrança por requisição.
 *
 * Roda sempre em modo somente leitura: no modo conversa ele responde, não mexe em arquivos.
 */

const BIN = 'codex';

export interface CodexRun {
  binary: ResolvedBinary;
  /** "padrao" ou um ID validado por CODEX_MODEL_PATTERN. */
  model: string;
  systemPrompt: string;
  history: LocalTurn[];
  cwd: string;
  /** Imagens anexadas pelo usuário (caminhos absolutos), enviadas com --image. */
  images?: string[];
  signal: AbortSignal;
}

/** No Windows, um .cmd roda pelo shell, que separa argumentos nos espaços. Aspas resolvem. */
function forShell(args: string[], useShell: boolean): string[] {
  return useShell ? args.map((a) => `"${a.replace(/"/g, '""')}"`) : args;
}

/**
 * Imagens vão com --image, que anexa o arquivo direto ao pedido. Nunca --add-dir:
 * no Codex ele dá permissão de ESCRITA na pasta, e aqui o Codex só lê.
 */
export function codexArgs(model: string, outputFile: string, images: string[] = []): string[] {
  if (model !== CODEX_DEFAULT_MODEL && !CODEX_MODEL_PATTERN.test(model)) {
    throw new LocalAgentError(`modelo inválido: ${model}`, 'Esse ID de modelo não é válido. Use "padrao".');
  }
  return [
    'exec',
    ...images.flatMap((path) => ['--image', path]),
    '--sandbox',
    'read-only',
    '--skip-git-repo-check',
    '--ephemeral',
    '--color',
    'never',
    '--output-last-message',
    outputFile,
    ...(model === CODEX_DEFAULT_MODEL ? [] : ['--model', model]),
    // O prompt chega pela entrada padrão: nada da conversa passa pela linha de comando.
    '-',
  ];
}

/** O Codex não tem instrução de sistema na linha de comando: ela vai no começo do texto. */
export function codexPrompt(systemPrompt: string, history: LocalTurn[]): string {
  return ['<instrucoes>', systemPrompt, '</instrucoes>', '', renderConversation(history)].join('\n');
}

function statusFor(raw: string): number | undefined {
  if (/usage limit|rate limit|quota|too many requests|\b429\b/i.test(raw)) return 429;
  if (/model.*(not found|not supported|does not exist|unknown)|unknown model/i.test(raw)) return 400;
  return undefined;
}

function friendlyFor(raw: string): string {
  const text = raw.toLowerCase();
  if (/not logged in|login required|please (run|use) .*login|unauthorized|\b401\b|sign in/.test(text)) {
    return 'O Codex não está logado. Abra o terminal, rode: codex login, e escolha "Sign in with ChatGPT".';
  }
  if (/usage limit|rate limit|quota|too many requests|\b429\b/.test(text)) {
    return 'A sua assinatura do ChatGPT atingiu o limite de uso por enquanto. Tente mais tarde ou use outra IA.';
  }
  if (/model.*(not found|not supported|does not exist|unknown)|unknown model/.test(text)) {
    return 'Esse modelo não está disponível no seu plano do ChatGPT. Use "padrao" para o modelo que o Codex já usa.';
  }
  if (/enoent|not found|command not found/.test(text)) {
    return 'O Codex não foi encontrado neste computador.';
  }
  return 'O Codex não conseguiu responder. Tente rodar o mesmo pedido no terminal para ver o erro completo.';
}

/** Detecção rápida e gratuita: só pergunta a versão, sem consumir nada da assinatura. */
export async function detectCodex(timeoutMs = 15_000): Promise<LocalAgentStatus> {
  const resolved = await resolveBinary(BIN);
  if (!resolved) {
    return {
      installed: false,
      version: null,
      problem:
        'O Codex não foi encontrado. Se você acabou de instalar, feche o VibeForge e abra de novo. Se ainda não instalou, veja os passos abaixo.',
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
      return { installed: false, version: null, problem: 'O Codex está instalado, mas não respondeu. Tente abrir o terminal e rodar: codex --version' };
    }
    return { installed: true, version: out.trim().split('\n')[0] ?? null, problem: null };
  } catch {
    return { installed: false, version: null, problem: 'Não foi possível executar o Codex neste computador.' };
  }
}

/**
 * Roda o Codex e entrega a resposta final.
 *
 * O formato dos eventos do modo JSON não é documentado, então a resposta vem do
 * arquivo que o próprio Codex grava ao terminar (--output-last-message). É menos
 * "ao vivo" que o Claude Code, mas não quebra quando o formato dos eventos mudar.
 */
export async function* streamCodex(run: CodexRun): AsyncGenerator<string> {
  const workdir = await mkdtemp(join(tmpdir(), 'vibeforge-codex-'));
  const outputFile = join(workdir, 'resposta.txt');
  try {
    const args = forShell(codexArgs(run.model, outputFile, run.images ?? []), run.binary.useShell);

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

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => (stdout += c.toString()));
    child.stderr.on('data', (c: Buffer) => (stderr += c.toString()));
    child.stdin.on('error', () => undefined); // o processo pode sair antes de ler tudo
    child.stdin.end(codexPrompt(run.systemPrompt, run.history));

    const [code] = (await once(child, 'close')) as [number | null];
    run.signal.removeEventListener('abort', stop);
    if (run.signal.aborted) return;

    const answer = (await readFile(outputFile, 'utf8').catch(() => '')).trim();
    if (code === 0 && answer) {
      yield answer;
      return;
    }
    if (code === 0 && stdout.trim()) {
      // Sem arquivo, mas terminou bem: o texto final sai na saída padrão.
      yield stdout.trim();
      return;
    }
    const raw = [stderr.trim(), stdout.trim()].filter(Boolean).join('\n') || `o programa terminou com código ${code}`;
    throw new LocalAgentError(raw, friendlyFor(raw), statusFor(raw));
  } finally {
    await rm(workdir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function createCodexAdapter(cwd: string): LocalAgentAdapter {
  let cached: ResolvedBinary | null = null;
  return {
    detect: async () => {
      cached = null; // sempre procura de novo: o usuário pode ter acabado de instalar
      return detectCodex();
    },
    stream: async function* (options) {
      if (!cached) cached = await resolveBinary(BIN);
      if (!cached) throw new LocalAgentError('binário não encontrado', friendlyFor('not found'));
      yield* streamCodex({
        binary: cached,
        model: options.model,
        systemPrompt: options.system,
        history: options.history,
        // Com projeto escolhido, roda na pasta dele: continua em modo somente leitura.
        cwd: options.projectDir ?? cwd,
        images: options.images,
        signal: options.signal,
      });
    },
  };
}
