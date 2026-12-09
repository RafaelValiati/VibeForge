import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, parse, sep } from 'node:path';
import { homedir, platform } from 'node:os';
import { CODE_FILE, MAX_FILE_CHARS, MEMORY_PATH, extractSymbols, normalizeProjectPath, type FileEdit, type FileSymbols } from '@vibeforge/core';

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

export function git(cwd: string, args: string[], timeoutMs = 60_000, extraEnv: Record<string, string> = {}): Promise<GitResult> {
  return new Promise((resolve) => {
    const child = spawn('git', args, {
      cwd,
      shell: false,
      timeout: timeoutMs,
      // Nada de editor, paginador ou pedido de senha travando o processo.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_PAGER: 'cat', LC_ALL: 'C', ...extraEnv },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => (stdout += c.toString()));
    child.stderr.on('data', (c: Buffer) => (stderr += c.toString()));
    child.on('error', (error) => resolve({ code: -1, stdout, stderr: String(error) }));
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

export interface FolderEntry {
  name: string;
  path: string;
  /** Já é um repositório git: dá para usar como projeto na hora. */
  isRepo: boolean;
  hidden: boolean;
}

export interface FolderListing {
  path: string;
  /** Null na raiz do disco. */
  parent: string | null;
  entries: FolderEntry[];
  /** Atalhos: a pasta pessoal, a área de trabalho, e por aí vai. */
  shortcuts: Array<{ name: string; path: string }>;
  /** Por que não deu para abrir a pasta, em linguagem simples. */
  error: string | null;
}

const COMMON_FOLDERS = ['Desktop', 'Área de Trabalho', 'Documents', 'Documentos', 'Projects', 'Projetos', 'dev', 'code', 'src', 'repos', 'git'];

/** Atalhos que existem de verdade neste computador. */
async function shortcutsFor(home: string): Promise<Array<{ name: string; path: string }>> {
  const found = [{ name: 'Pasta pessoal', path: home }];
  for (const name of COMMON_FOLDERS) {
    const path = join(home, name);
    if ((await stat(path).catch(() => null))?.isDirectory()) found.push({ name, path });
  }
  return found;
}

/**
 * Lista as subpastas de um caminho, para o usuário escolher o projeto navegando
 * em vez de digitar. Só pastas: arquivos não aparecem. Nada é alterado.
 */
export async function listFolders(path?: string): Promise<FolderListing> {
  const home = homedir();
  const shortcuts = await shortcutsFor(home);
  const target = path?.trim() ? path.trim() : home;

  const info = await stat(target).catch(() => null);
  if (!info?.isDirectory()) {
    return { path: target, parent: null, entries: [], shortcuts, error: 'Essa pasta não existe neste computador.' };
  }
  let here: string;
  try {
    here = await realpath(target);
  } catch {
    here = target;
  }
  const up = dirname(here);
  const parent = up === here ? null : up;

  let names: string[];
  try {
    names = (await readdir(here, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return { path: here, parent, entries: [], shortcuts, error: 'Sem permissão para abrir esta pasta.' };
  }

  const entries: FolderEntry[] = [];
  for (const name of names.slice(0, 500)) {
    if (name === '.git' || name === 'node_modules') continue;
    const full = join(here, name);
    entries.push({
      name,
      path: full,
      isRepo: Boolean((await stat(join(full, '.git')).catch(() => null))),
      hidden: name.startsWith('.'),
    });
  }
  entries.sort((a, b) => Number(a.hidden) - Number(b.hidden) || a.name.localeCompare(b.name, 'pt-BR'));
  return { path: here, parent, entries, shortcuts, error: null };
}

/** O que entra no .gitignore, conforme o que existe na pasta. */
async function gitignoreFor(root: string): Promise<string> {
  const has = async (name: string) => Boolean(await stat(join(root, name)).catch(() => null));
  const blocks: string[] = ['# Criado pelo VibeForge. Pode editar à vontade.', '', '.env', '.env.*', '!.env.example', ''];
  if (await has('package.json')) blocks.push('node_modules/', 'dist/', 'build/', '.next/', '.turbo/', 'coverage/', '*.log', '');
  if ((await has('pyproject.toml')) || (await has('requirements.txt'))) {
    blocks.push('__pycache__/', '*.py[cod]', '.venv/', 'venv/', '.pytest_cache/', '');
  }
  if (await has('Cargo.toml')) blocks.push('target/', '');
  if (await has('go.mod')) blocks.push('bin/', '');
  blocks.push('# Coisas do sistema', '.DS_Store', 'Thumbs.db', '');
  return blocks.join('\n');
}

export interface InitResult {
  root: string;
  branch: string;
  /** Arquivos no primeiro commit. */
  files: number;
  gitignoreCreated: boolean;
  /** Preenchido quando o repositório foi criado mas o commit não saiu. */
  warning: string | null;
}

/** Arquivos demais no primeiro commit quase sempre é pasta de dependência entrando junto. */
const MAX_FIRST_COMMIT = 5_000;

/**
 * Transforma uma pasta comum em repositório git: init, um .gitignore conforme o
 * projeto (quando ainda não existe) e o primeiro commit. Não mexe em nada que já
 * esteja lá, e recusa se a pasta já for um repositório.
 */
export async function initRepo(path: string, options: { gitignore?: boolean } = {}): Promise<InitResult | { error: string }> {
  const folder = path.trim();
  if (!folder) return { error: 'Informe a pasta do projeto.' };
  const info = await stat(folder).catch(() => null);
  if (!info?.isDirectory()) return { error: 'Essa pasta não existe neste computador.' };
  if ((await git(folder, ['--version'])).code !== 0) {
    return { error: 'O git não foi encontrado. Instale o git e abra o VibeForge de novo.' };
  }

  const existing = await git(folder, ['rev-parse', '--show-toplevel']);
  if (existing.code === 0) {
    const root = existing.stdout.trim();
    return { error: `Esta pasta já faz parte de um repositório git (${root}). É só escolher ela.` };
  }
  if (parse(folder).root === await realpath(folder).catch(() => folder)) {
    return { error: 'Não dá para criar um repositório na raiz do disco. Escolha a pasta do projeto.' };
  }

  const started = await git(folder, ['init', '-q', '-b', 'main']);
  if (started.code !== 0) return { error: `Não foi possível criar o repositório: ${started.stderr.trim()}` };
  const root = await realpath(folder);

  let gitignoreCreated = false;
  if (options.gitignore !== false && !(await stat(join(root, '.gitignore')).catch(() => null))) {
    await writeFile(join(root, '.gitignore'), await gitignoreFor(root), 'utf8');
    gitignoreCreated = true;
  }

  const added = await git(root, ['add', '-A'], 180_000);
  if (added.code !== 0) {
    return { root, branch: 'main', files: 0, gitignoreCreated, warning: `O git não conseguiu preparar os arquivos: ${added.stderr.trim()}` };
  }
  const staged = await git(root, ['diff', '--cached', '--name-only']);
  const files = staged.stdout.split('\n').filter(Boolean).length;
  if (files === 0) {
    return { root, branch: 'main', files: 0, gitignoreCreated, warning: 'A pasta está vazia, então o repositório ficou sem o primeiro commit. Coloque os arquivos e peça de novo.' };
  }
  if (files > MAX_FIRST_COMMIT) {
    await git(root, ['reset', '-q']);
    return {
      root,
      branch: 'main',
      files: 0,
      gitignoreCreated,
      warning: `Seriam ${files.toLocaleString('pt-BR')} arquivos no primeiro commit, o que quase sempre quer dizer que uma pasta de dependências entrou junto. O repositório foi criado, mas sem commit: ajuste o .gitignore e rode "git add -A" e "git commit" quando quiser.`,
    };
  }

  const name = (await git(root, ['config', 'user.name'])).stdout.trim();
  const email = (await git(root, ['config', 'user.email'])).stdout.trim();
  if (!name || !email) {
    return {
      root,
      branch: 'main',
      files: 0,
      gitignoreCreated,
      warning:
        'O repositório foi criado, mas o git ainda não sabe quem é você, então o primeiro commit não saiu. No terminal, rode: git config --global user.name "Seu Nome" e git config --global user.email "voce@exemplo.com", e depois peça de novo.',
    };
  }
  const commit = await git(root, ['commit', '--quiet', '--no-verify', '-m', 'Primeiro commit'], 180_000);
  if (commit.code !== 0) {
    return { root, branch: 'main', files: 0, gitignoreCreated, warning: `O repositório foi criado, mas o primeiro commit falhou: ${commit.stderr.trim()}` };
  }
  return { root, branch: 'main', files, gitignoreCreated, warning: null };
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

/** Lista os arquivos como estão na pasta agora, incluindo os novos ainda sem commit (respeita o .gitignore). */
export async function listWorkingFiles(root: string, limit = 400): Promise<string[]> {
  const result = await git(root, ['ls-files', '--cached', '--others', '--exclude-standard']);
  if (result.code !== 0) return [];
  return [...new Set(result.stdout.split('\n').filter(Boolean))].slice(0, limit);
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

/** Apaga um arquivo dentro de `root`. Nunca uma pasta, nunca através de um link. */
export async function safeDelete(root: string, rawPath: string): Promise<string> {
  const path = normalizeProjectPath(rawPath);
  if (!path) throw new Error(`caminho recusado: ${rawPath}`);
  const realRoot = await realpath(root);
  const segments = path.split('/');
  let current = realRoot;
  for (const segment of segments.slice(0, -1)) {
    current = join(current, segment);
    const info = await lstat(current).catch(() => null);
    if (!info) throw new Error(`não existe: ${path}`);
    if (info.isSymbolicLink()) throw new Error(`caminho passa por um link simbólico: ${path}`);
  }
  const target = join(realRoot, ...segments);
  const info = await lstat(target).catch(() => null);
  if (!info) throw new Error(`não existe: ${path}`);
  if (info.isDirectory()) throw new Error(`é uma pasta, não um arquivo: ${path}`);
  // Um link simbólico é apagado como link: o arquivo para onde ele aponta fica intacto.
  await unlink(target);
  return path;
}

/** Arquivos que nunca entram na foto das mudanças sem commit, mesmo sem estar no .gitignore. */
const SECRET_FILE = /^(\.env(?!\.(example|sample|template)$)(\..*)?|.*\.(pem|key|p12|pfx|keystore|jks)|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|credentials.*\.json|secrets?\..*|\.npmrc|\.pypirc|\.netrc)$/i;
const MAX_UNTRACKED_BYTES = 2 * 1024 * 1024;

export interface Snapshot {
  /** Commit que não está em branch nenhuma: o ponto de partida da equipe. */
  sha: string;
  /** Arquivos com mudança que entraram na foto. */
  included: number;
  /** Arquivos novos deixados de fora, com o motivo. */
  skipped: string[];
}

/**
 * Tira uma foto das mudanças sem commit, sem mexer nelas.
 *
 * Usa um índice temporário: a pasta de trabalho, o índice de verdade e as branches
 * do usuário ficam exatamente como estavam. O resultado é um commit solto, filho do
 * HEAD, que serve de ponto de partida para a equipe. Arquivos novos que parecem
 * segredo (.env, chaves) ou que são grandes demais ficam de fora.
 */
export async function snapshotWorkingTree(root: string, head: string, scratchDir: string): Promise<Snapshot | null> {
  const status = await git(root, ['status', '--porcelain']);
  if (status.code !== 0 || !status.stdout.trim()) return null;

  await mkdir(scratchDir, { recursive: true });
  const index = join(scratchDir, `indice-${randomBytes(6).toString('hex')}`);
  const env = { GIT_INDEX_FILE: index };
  try {
    const read = await git(root, ['read-tree', head], 60_000, env);
    if (read.code !== 0) throw new Error(read.stderr.trim());
    const added = await git(root, ['add', '-A'], 120_000, env);
    if (added.code !== 0) throw new Error(added.stderr.trim());

    const skipped: string[] = [];
    const untracked = await git(root, ['ls-files', '--others', '--exclude-standard', '-z']);
    for (const path of untracked.stdout.split('\0').filter(Boolean)) {
      const size = (await stat(join(root, path)).catch(() => null))?.size ?? 0;
      const reason = SECRET_FILE.test(basename(path)) ? 'parece segredo' : size > MAX_UNTRACKED_BYTES ? 'grande demais' : null;
      if (!reason) continue;
      await git(root, ['rm', '--cached', '--quiet', '--ignore-unmatch', '--', path], 60_000, env);
      skipped.push(`${path} (${reason})`);
    }

    const changed = await git(root, ['diff', '--cached', '--name-only', head], 60_000, env);
    const included = changed.stdout.split('\n').filter(Boolean).length;
    if (included === 0) return null;

    const tree = await git(root, ['write-tree'], 60_000, env);
    if (tree.code !== 0) throw new Error(tree.stderr.trim());
    const branch = (await git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim() || 'HEAD';
    const commit = await git(root, [
      '-c', 'user.name=VibeForge', '-c', 'user.email=vibeforge@localhost', '-c', 'commit.gpgsign=false',
      'commit-tree', tree.stdout.trim(), '-p', head, '-m', `Cópia das mudanças sem commit de ${branch} (feita pelo VibeForge)`,
    ]);
    if (commit.code !== 0) throw new Error(commit.stderr.trim());
    return { sha: commit.stdout.trim(), included, skipped };
  } finally {
    await rm(index, { force: true }).catch(() => undefined);
    await rm(`${index}.lock`, { force: true }).catch(() => undefined);
  }
}

/**
 * Lê a memória como está na pasta agora: o que o usuário acabou de editar já vale.
 * Não segue link simbólico e recusa arquivo grande demais.
 */
export async function readProjectFile(root: string, rawPath: string, maxBytes = 200_000): Promise<string | null> {
  const path = normalizeProjectPath(rawPath);
  if (!path) return null;
  let current = await realpath(root);
  for (const segment of path.split('/')) {
    current = join(current, segment);
    const info = await lstat(current).catch(() => null);
    if (!info || info.isSymbolicLink()) return null;
  }
  const info = await stat(current).catch(() => null);
  if (!info?.isFile() || info.size > maxBytes) return null;
  return readFile(current, 'utf8');
}

export const readMemoryFile = (root: string) => readProjectFile(root, MEMORY_PATH);

const symbolCache = new Map<string, { at: number; signature: string; files: FileSymbols[] }>();

/**
 * Uma assinatura barata do estado da pasta: o commit atual, a lista do que mudou e a
 * hora da última mudança de cada arquivo alterado. Mudou a assinatura, o mapa lê de novo.
 */
async function folderSignature(root: string): Promise<string> {
  const head = await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  const status = await git(root, ['status', '--porcelain', '--untracked-files=all']);
  const times: string[] = [];
  for (const row of status.stdout.split('\n').filter(Boolean).slice(0, 500)) {
    const path = row.slice(3).split(' -> ').at(-1)!.replace(/^"|"$/g, '');
    const info = await lstat(join(root, ...path.split('/'))).catch(() => null);
    times.push(`${path}:${info?.mtimeMs ?? 0}:${info?.size ?? 0}`);
  }
  return `${head.stdout.trim()}|${status.stdout}|${times.join(',')}`;
}

/**
 * Os arquivos do projeto e o que cada um oferece, lidos do código sem IA. Respeita o
 * .gitignore, pula arquivos grandes e para depois de um número de arquivos lidos.
 * Reaproveita a última leitura enquanto a pasta não muda: o mapa é pedido a cada
 * mensagem do Inteligente, e reler tudo toda vez seria desperdício.
 */
export async function projectSymbols(root: string, options = { maxFiles: 3_000, maxBytes: 150_000, ttlMs: 10 * 60_000 }): Promise<FileSymbols[]> {
  const signature = await folderSignature(root);
  const cached = symbolCache.get(root);
  if (cached && cached.signature === signature && Date.now() - cached.at < options.ttlMs) return cached.files;
  const files: FileSymbols[] = [];
  let read = 0;
  for (const path of await listWorkingFiles(root, 20_000)) {
    if (!CODE_FILE.test(path) || read >= options.maxFiles) {
      files.push({ path, symbols: [] });
      continue;
    }
    const full = join(root, ...path.split('/'));
    const info = await lstat(full).catch(() => null);
    if (!info?.isFile() || info.size > options.maxBytes) {
      files.push({ path, symbols: [] });
      continue;
    }
    read += 1;
    const content = await readFile(full, 'utf8').catch(() => '');
    files.push({ path, symbols: extractSymbols(path, content) });
  }
  symbolCache.set(root, { at: Date.now(), signature, files });
  return files;
}

/** Esquece o que foi lido, para o próximo mapa ler de novo. */
export function forgetProjectSymbols(root?: string): void {
  if (root) symbolCache.delete(root);
  else symbolCache.clear();
}

/** Quantas linhas mudar nos arquivos de uma anotação para ela contar como possivelmente velha. */
export const STALE_LINES = 40;

/**
 * Quais anotações podem ter ficado velhas: as que apontam para arquivos que mudaram
 * bastante (ou sumiram) desde o commit em que foram escritas. Só o git, nenhuma IA.
 * A chave de cada resultado é `commit|arquivo,arquivo`.
 */
export async function staleNotes(root: string, notes: Array<{ commit: string; files: string[] }>, limit = 40): Promise<Set<string>> {
  const stale = new Set<string>();
  const seen = new Set<string>();
  for (const note of notes) {
    if (seen.size >= limit) break;
    const key = `${note.commit}|${note.files.join(',')}`;
    if (seen.has(key) || note.files.length === 0) continue;
    seen.add(key);
    // Commit que não existe aqui (branch não trazida, histórico reescrito): sem como saber, sem aviso.
    const known = await git(root, ['cat-file', '-e', `${note.commit}^{commit}`]);
    if (known.code !== 0) continue;
    const diff = await git(root, ['diff', '--numstat', note.commit, '--', ...note.files]);
    if (diff.code !== 0) continue;
    let lines = 0;
    for (const row of diff.stdout.split('\n').filter(Boolean)) {
      const [added, removed] = row.split('\t');
      // Arquivo binário aparece como "-": conta como mudança grande.
      lines += added === '-' || removed === '-' ? STALE_LINES : Number(added) + Number(removed);
    }
    const missing = await Promise.all(note.files.map((f) => lstat(join(root, ...f.split('/'))).then(() => false, () => true)));
    if (lines >= STALE_LINES || missing.some(Boolean)) stale.add(key);
  }
  return stale;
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
  /** Arquivos que realmente mudaram em relação ao ponto de partida. */
  changed: string[];
  /** Arquivos que não puderam ser gravados ou apagados, com o motivo. */
  refused: string[];
}

export interface CheckResult {
  ok: boolean;
  command: string;
  /** O fim da saída: é onde os erros costumam estar. */
  output: string;
  timedOut: boolean;
  durationMs: number;
}

const MAX_CHECK_OUTPUT = 8_000;

/** Encerra o processo e tudo o que ele abriu (testes costumam abrir processos filhos). */
function killTree(pid: number | undefined): void {
  if (!pid) return;
  try {
    if (platform() === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-pid, 'SIGKILL');
  } catch {
    // já tinha terminado
  }
}

/**
 * Pastas de dependências instaladas no projeto do usuário (node_modules, .venv).
 * A cópia separada nasce sem elas; em vez de instalar de novo, ela usa as do projeto.
 */
async function dependencyDirs(root: string, depth = 4): Promise<string[]> {
  const found: string[] = [];
  const walk = async (rel: string, level: number) => {
    if (level > depth) return;
    const entries = await readdir(join(root, rel), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === '.git') continue;
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.name === 'node_modules' || (level === 0 && (entry.name === '.venv' || entry.name === 'venv'))) {
        found.push(child);
        continue; // nunca entra dentro de node_modules
      }
      if (entry.name.startsWith('.')) continue;
      await walk(child, level + 1);
    }
  };
  await walk('', 0);
  return found;
}

/**
 * Uma cópia separada do projeto, aberta durante o trabalho da equipe.
 *
 * Nasce de um ponto de partida (o último commit ou a foto das mudanças sem commit),
 * recebe os arquivos, roda a verificação e vira uma branch nova. A pasta do usuário
 * nunca é tocada. `close()` sempre apaga a cópia; a branch só fica se houve commit.
 */
export class Workbench {
  private committed = false;
  private constructor(
    readonly root: string,
    readonly dir: string,
    readonly branch: string,
    readonly base: string,
  ) {}

  static async open(options: { root: string; base: string; branchHint: string; worktreesDir: string }): Promise<Workbench> {
    await mkdir(options.worktreesDir, { recursive: true });
    const dir = join(options.worktreesDir, `wt-${randomBytes(6).toString('hex')}`);
    const branch = await freeBranch(options.root, options.branchHint);
    const added = await git(options.root, ['worktree', 'add', '--quiet', '-b', branch, dir, options.base]);
    if (added.code !== 0) throw new Error(`não foi possível criar a cópia do projeto: ${added.stderr.trim()}`);
    return new Workbench(options.root, dir, branch, options.base);
  }

  /** Grava e apaga, conferindo cada caminho. O que for recusado volta com o motivo. */
  async apply(edits: FileEdit[]): Promise<{ written: string[]; deleted: string[]; refused: string[] }> {
    const written: string[] = [];
    const deleted: string[] = [];
    const refused: string[] = [];
    for (const edit of edits) {
      try {
        if (edit.delete) deleted.push(await safeDelete(this.dir, edit.path));
        else written.push(await safeWrite(this.dir, edit.path, edit.content));
      } catch (error) {
        refused.push(error instanceof Error ? error.message : String(error));
      }
    }
    return { written, deleted, refused };
  }

  /** Arquivos que mudaram em relação ao ponto de partida (criados, alterados ou apagados). */
  async changed(): Promise<string[]> {
    await git(this.dir, ['add', '-A']);
    const diff = await git(this.dir, ['diff', '--cached', '--name-only', this.base]);
    return diff.stdout.split('\n').filter(Boolean);
  }

  /** Lê arquivos como estão agora na cópia (para quem vai consertar). */
  async read(paths: string[], limits = { perFile: 60_000, total: 150_000 }): Promise<Array<{ path: string; content: string | null }>> {
    const out: Array<{ path: string; content: string | null }> = [];
    let used = 0;
    for (const raw of paths) {
      const path = normalizeProjectPath(raw);
      if (!path) continue;
      const info = await lstat(join(this.dir, ...path.split('/'))).catch(() => null);
      if (!info?.isFile()) {
        out.push({ path, content: null });
        continue;
      }
      const room = Math.min(limits.perFile, limits.total - used);
      if (room <= 0) break;
      const text = await readFile(join(this.dir, ...path.split('/')), 'utf8');
      const content = text.length > room ? `${text.slice(0, room)}\n[...cortado: arquivo grande demais]` : text;
      used += content.length;
      out.push({ path, content });
    }
    return out;
  }

  /**
   * Roda o comando de verificação escolhido pelo usuário dentro da cópia.
   * As dependências já instaladas no projeto são emprestadas por link e removidas no fim.
   */
  async check(command: string, timeoutMs = 5 * 60_000): Promise<CheckResult> {
    const links: string[] = [];
    for (const rel of await dependencyDirs(this.root)) {
      const target = join(this.dir, ...rel.split('/'));
      const parent = await lstat(dirname(target)).catch(() => null);
      if (!parent?.isDirectory() || (await lstat(target).catch(() => null))) continue;
      try {
        await symlink(join(this.root, ...rel.split('/')), target, platform() === 'win32' ? 'junction' : 'dir');
        links.push(target);
      } catch {
        // sem permissão para criar o link: a verificação roda sem ele
      }
    }

    const started = Date.now();
    try {
      return await new Promise<CheckResult>((resolve) => {
        const child = spawn(command, {
          cwd: this.dir,
          shell: true,
          detached: platform() !== 'win32',
          // CI liga o modo "roda uma vez e sai" da maioria das ferramentas de teste.
          env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let output = '';
        const take = (c: Buffer) => {
          output = (output + c.toString()).slice(-MAX_CHECK_OUTPUT * 2);
        };
        child.stdout.on('data', take);
        child.stderr.on('data', take);
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          killTree(child.pid);
        }, timeoutMs);
        const finish = (code: number | null) => {
          clearTimeout(timer);
          resolve({
            ok: code === 0 && !timedOut,
            command,
            output: output.slice(-MAX_CHECK_OUTPUT).trim(),
            timedOut,
            durationMs: Date.now() - started,
          });
        };
        child.on('error', (error) => {
          output += String(error);
          finish(-1);
        });
        child.on('close', finish);
      });
    } finally {
      for (const link of links) await unlink(link).catch(() => undefined);
    }
  }

  /** Faz o commit na branch nova. Null quando nada mudou em relação ao ponto de partida. */
  async commit(message: string, refused: string[] = []): Promise<Delivery | null> {
    const changed = await this.changed();
    if (changed.length === 0) return null;
    const commit = await git(this.dir, [
      '-c', 'user.name=VibeForge', '-c', 'user.email=vibeforge@localhost', '-c', 'commit.gpgsign=false',
      'commit', '--quiet', '--no-verify', '-m', message,
    ]);
    if (commit.code !== 0) throw new Error(`commit falhou: ${commit.stderr.trim()}`);
    const sha = await git(this.dir, ['rev-parse', 'HEAD']);
    this.committed = true;
    return { branch: this.branch, commit: sha.stdout.trim(), base: this.base, changed, refused };
  }

  /** Um commit a mais na mesma branch. Null quando nada mudou desde o último. */
  async commitMore(message: string): Promise<string | null> {
    await git(this.dir, ['add', '-A']);
    const pending = await git(this.dir, ['diff', '--cached', '--quiet']);
    if (pending.code === 0) return null;
    const commit = await git(this.dir, [
      '-c', 'user.name=VibeForge', '-c', 'user.email=vibeforge@localhost', '-c', 'commit.gpgsign=false',
      'commit', '--quiet', '--no-verify', '-m', message,
    ]);
    if (commit.code !== 0) throw new Error(`commit falhou: ${commit.stderr.trim()}`);
    this.committed = true;
    return (await git(this.dir, ['rev-parse', 'HEAD'])).stdout.trim();
  }

  /** Apaga a cópia. A branch fica só se houve commit. */
  async close(): Promise<void> {
    await git(this.root, ['worktree', 'remove', '--force', this.dir]);
    await rm(this.dir, { recursive: true, force: true }).catch(() => undefined);
    await git(this.root, ['worktree', 'prune']);
    if (!this.committed) await git(this.root, ['branch', '-D', this.branch]);
  }
}

/**
 * Grava os arquivos numa cópia separada do projeto e entrega como uma branch nova,
 * de uma vez só. Nada muda na pasta de trabalho do usuário.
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
  const bench = await Workbench.open(options);
  try {
    const { refused } = await bench.apply(options.files);
    return await bench.commit(options.message, refused);
  } finally {
    await bench.close();
  }
}

/**
 * Sugere um comando de verificação olhando o projeto. Só uma sugestão: quem liga
 * a verificação é o usuário, porque ela executa o código que a equipe escreveu.
 */
export async function suggestCheckCommand(root: string): Promise<string | null> {
  const has = async (name: string) => Boolean(await stat(join(root, name)).catch(() => null));
  const pkgText = await readFile(join(root, 'package.json'), 'utf8').catch(() => null);
  if (pkgText) {
    let scripts: Record<string, string> = {};
    try {
      scripts = (JSON.parse(pkgText) as { scripts?: Record<string, string> }).scripts ?? {};
    } catch {
      scripts = {};
    }
    const pm = (await has('pnpm-lock.yaml')) ? 'pnpm' : (await has('yarn.lock')) ? 'yarn' : (await has('bun.lockb')) || (await has('bun.lock')) ? 'bun' : 'npm';
    const run = (name: string) => (pm === 'npm' ? (name === 'test' ? 'npm test' : `npm run ${name}`) : `${pm} ${name === 'test' ? 'test' : `run ${name}`}`);
    const usable = (name: string) => Boolean(scripts[name]) && !/no test specified/i.test(scripts[name]!);
    const steps = ['typecheck', 'lint', 'test'].filter(usable).map(run);
    return steps.length > 0 ? steps.join(' && ') : null;
  }
  if ((await has('pyproject.toml')) || (await has('pytest.ini')) || (await has('setup.cfg'))) return 'python -m pytest -q';
  if (await has('Cargo.toml')) return 'cargo test';
  if (await has('go.mod')) return 'go test ./...';
  return null;
}
