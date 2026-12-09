import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { MAX_FILE_CHARS, normalizeProjectPath, type FileEdit } from '@vibeforge/core';

/**
 * Tudo o que o VibeForge faz no repositório do usuário passa por aqui.
 *
 * Regras que não devem ser afrouxadas:
 * - A pasta de trabalho e a branch atual do usuário **nunca** são tocadas: nada de
 *   checkout, reset, stash ou commit nelas. O trabalho vai para uma cópia separada
 *   (git worktree) que vira uma branch nova `vibeforge/...`, e a cópia é apagada no fim.
 * - O git roda sem shell, com argumentos em lista: nada do que as IAs escrevem vira comando.
 * - Hooks do repositório não rodam (--no-verify): código do projeto não executa
 *   sozinho por causa de um commit feito pelo VibeForge.
 * - Cada arquivo é gravado só depois de conferido o caminho, sem seguir links simbólicos.
 */

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function git(cwd: string, args: string[], timeoutMs = 60_000): Promise<GitResult> {
  return new Promise((resolve) => {
    const child = spawn('git', args, {
      cwd,
      shell: false,
      timeout: timeoutMs,
      // Nada de editor, paginador ou pedido de senha travando o processo.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_PAGER: 'cat', LC_ALL: 'C' },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => (stdout += c.toString()));
    child.stderr.on('data', (c: Buffer) => (stderr += c.toString()));
    child.on('error', (error) => resolve({ code: -1, stdout, stderr: String(error) }));
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

export interface ProjectInfo {
  root: string;
  name: string;
  branch: string;
  head: string;
  /** Mudanças ainda não commitadas: ficam de fora, porque a equipe parte do último commit. */
  uncommitted: number;
}

/** Confere se a pasta é um repositório git utilizável e devolve o essencial sobre ele. */
export async function inspectProject(path: string): Promise<ProjectInfo | { error: string }> {
  const folder = path.trim();
  if (!folder) return { error: 'Informe a pasta do projeto.' };
  const info = await stat(folder).catch(() => null);
  if (!info?.isDirectory()) return { error: 'Essa pasta não existe neste computador.' };

  const version = await git(folder, ['--version']);
  if (version.code !== 0) return { error: 'O git não foi encontrado. Instale o git e abra o VibeForge de novo.' };

  const top = await git(folder, ['rev-parse', '--show-toplevel']);
  if (top.code !== 0) {
    return { error: 'Essa pasta não é um repositório git. Rode "git init" nela e faça um primeiro commit.' };
  }
  const root = await realpath(top.stdout.trim());
  const head = await git(root, ['rev-parse', '--verify', 'HEAD']);
  if (head.code !== 0) return { error: 'O repositório ainda não tem nenhum commit. Faça um primeiro commit.' };
  const branch = await git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const status = await git(root, ['status', '--porcelain']);
  return {
    root,
    name: root.split(/[\\/]/).filter(Boolean).at(-1) ?? root,
    branch: branch.stdout.trim() || 'HEAD',
    head: head.stdout.trim(),
    uncommitted: status.stdout.split('\n').filter((l) => l.trim()).length,
  };
}

/** Lista os arquivos do commit, para o orquestrador saber o que existe. */
export async function listProjectFiles(root: string, sha: string, limit = 400): Promise<string[]> {
  const result = await git(root, ['ls-tree', '-r', '--name-only', sha]);
  if (result.code !== 0) return [];
  return result.stdout.split('\n').filter(Boolean).slice(0, limit);
}

export interface FileAtBase {
  path: string;
  /** Null quando o arquivo não existe no commit (ou é binário). */
  content: string | null;
}

/** Lê arquivos como estão no commit base, com limite para não estourar o contexto dos modelos. */
export async function readAtBase(
  root: string,
  sha: string,
  paths: string[],
  limits = { perFile: 60_000, total: 150_000 },
): Promise<FileAtBase[]> {
  const out: FileAtBase[] = [];
  let used = 0;
  for (const raw of paths) {
    const path = normalizeProjectPath(raw);
    if (!path) continue;
    const result = await git(root, ['show', `${sha}:${path}`]);
    if (result.code !== 0 || result.stdout.includes('\0')) {
      out.push({ path, content: null });
      continue;
    }
    const room = Math.min(limits.perFile, limits.total - used);
    if (room <= 0) break;
    const content =
      result.stdout.length > room ? `${result.stdout.slice(0, room)}\n[...cortado: arquivo grande demais]` : result.stdout;
    used += content.length;
    out.push({ path, content });
  }
  return out;
}

/**
 * Grava um arquivo dentro de `root`, sem nunca sair dela.
 * Confere cada pasta do caminho antes de criar: um link simbólico no meio do
 * caminho poderia apontar para fora do projeto.
 */
export async function safeWrite(root: string, rawPath: string, content: string): Promise<string> {
  const path = normalizeProjectPath(rawPath);
  if (!path) throw new Error(`caminho recusado: ${rawPath}`);
  if (content.length > MAX_FILE_CHARS) throw new Error(`arquivo grande demais: ${path}`);

  const realRoot = await realpath(root);
  const segments = path.split('/');
  let current = realRoot;
  for (const segment of segments.slice(0, -1)) {
    current = join(current, segment);
    const info = await lstat(current).catch(() => null);
    if (info?.isSymbolicLink()) throw new Error(`caminho passa por um link simbólico: ${path}`);
    if (info && !info.isDirectory()) throw new Error(`no caminho existe um arquivo onde deveria haver pasta: ${path}`);
    if (!info) await mkdir(current);
  }
  const target = join(realRoot, ...segments);
  const existing = await lstat(target).catch(() => null);
  if (existing?.isSymbolicLink()) throw new Error(`o arquivo é um link simbólico: ${path}`);
  if (existing?.isDirectory()) throw new Error(`existe uma pasta com esse nome: ${path}`);
  const parent = await realpath(dirname(target));
  if (parent !== realRoot && !parent.startsWith(realRoot + sep)) throw new Error(`caminho fora do projeto: ${path}`);
  await writeFile(target, content, 'utf8');
  return path;
}

/** Nome de branch seguro e que ainda não existe. */
async function freeBranch(root: string, hint: string): Promise<string> {
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
  const slug =
    hint
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/g, '') || 'trabalho';
  const base = `vibeforge/${stamp}-${slug}`;
  for (let i = 0; i < 50; i += 1) {
    const name = i === 0 ? base : `${base}-${i + 1}`;
    const exists = await git(root, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`]);
    if (exists.code !== 0) return name;
  }
  return `${base}-${randomBytes(3).toString('hex')}`;
}

export interface Delivery {
  branch: string;
  commit: string;
  base: string;
  /** Arquivos que realmente mudaram em relação ao commit base. */
  changed: string[];
  /** Arquivos que não puderam ser gravados, com o motivo. */
  refused: string[];
}

/**
 * Grava os arquivos numa cópia separada do projeto, a partir do commit base, e
 * entrega como uma branch nova. Nada muda na pasta de trabalho do usuário.
 * Devolve null quando nenhum arquivo mudou de verdade (e não deixa branch para trás).
 */
export async function deliverToBranch(options: {
  root: string;
  base: string;
  files: FileEdit[];
  message: string;
  branchHint: string;
  worktreesDir: string;
}): Promise<Delivery | null> {
  const { root, base, files } = options;
  await mkdir(options.worktreesDir, { recursive: true });
  const dir = join(options.worktreesDir, `wt-${randomBytes(6).toString('hex')}`);
  const branch = await freeBranch(root, options.branchHint);

  const added = await git(root, ['worktree', 'add', '--quiet', '-b', branch, dir, base]);
  if (added.code !== 0) throw new Error(`não foi possível criar a cópia do projeto: ${added.stderr.trim()}`);

  let keepBranch = false;
  try {
    const refused: string[] = [];
    for (const file of files) {
      try {
        await safeWrite(dir, file.path, file.content);
      } catch (error) {
        refused.push(error instanceof Error ? error.message : String(error));
      }
    }
    const staged = await git(dir, ['add', '-A']);
    if (staged.code !== 0) throw new Error(`git add falhou: ${staged.stderr.trim()}`);
    const diff = await git(dir, ['diff', '--cached', '--name-only']);
    const changed = diff.stdout.split('\n').filter(Boolean);
    if (changed.length === 0) return null;

    const commit = await git(dir, [
      '-c',
      'user.name=VibeForge',
      '-c',
      'user.email=vibeforge@localhost',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '--quiet',
      '--no-verify',
      '-m',
      options.message,
    ]);
    if (commit.code !== 0) throw new Error(`commit falhou: ${commit.stderr.trim()}`);
    const sha = await git(dir, ['rev-parse', 'HEAD']);
    keepBranch = true;
    return { branch, commit: sha.stdout.trim(), base, changed, refused };
  } finally {
    await git(root, ['worktree', 'remove', '--force', dir]);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    await git(root, ['worktree', 'prune']);
    if (!keepBranch) await git(root, ['branch', '-D', branch]);
  }
}
