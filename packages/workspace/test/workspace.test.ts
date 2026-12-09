import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Workbench,
  deliverToBranch,
  forgetProjectSymbols,
  projectSymbols,
  initRepo,
  inspectProject,
  listFolders,
  listProjectFiles,
  readAtBase,
  readMemoryFile,
  safeDelete,
  safeWrite,
  snapshotWorkingTree,
  staleNotes,
  suggestCheckCommand,
} from '../src/index.js';

let dir: string;
let repo: string;
let outside: string;

const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vibeforge-ws-'));
  repo = join(dir, 'meu-app');
  outside = join(dir, 'fora');
  mkdirSync(repo);
  mkdirSync(outside);
  sh(repo, 'init', '-q', '-b', 'main');
  sh(repo, 'config', 'user.name', 'Rafael');
  sh(repo, 'config', 'user.email', 'r@x');
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'src', 'app.ts'), 'export const app = 1;\n');
  writeFileSync(join(repo, 'README.md'), '# app\n');
  sh(repo, 'add', '-A');
  sh(repo, 'commit', '-q', '-m', 'inicio');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('inspectProject', () => {
  it('reconhece o repositório, a branch e o commit', async () => {
    const info = await inspectProject(join(repo, 'src'));
    expect(info).toMatchObject({ name: 'meu-app', branch: 'main', uncommitted: 0 });
    expect((info as { head: string }).head).toBe(sh(repo, 'rev-parse', 'HEAD'));
  });

  it('conta o que ainda não foi commitado', async () => {
    writeFileSync(join(repo, 'novo.txt'), 'x');
    expect(await inspectProject(repo)).toMatchObject({ uncommitted: 1 });
  });

  it('explica quando não dá para usar a pasta', async () => {
    expect(await inspectProject(join(dir, 'nao-existe'))).toMatchObject({ error: expect.stringMatching(/não existe/) });
    expect(await inspectProject(outside)).toMatchObject({ error: expect.stringMatching(/não é um repositório git/) });
    const vazio = join(dir, 'vazio');
    mkdirSync(vazio);
    sh(vazio, 'init', '-q');
    expect(await inspectProject(vazio)).toMatchObject({ error: expect.stringMatching(/nenhum commit/) });
  });
});

describe('leitura do commit base', () => {
  it('lista e lê os arquivos como estão no commit, não na pasta', async () => {
    const head = sh(repo, 'rev-parse', 'HEAD');
    writeFileSync(join(repo, 'src', 'app.ts'), 'mudança não commitada\n');
    expect(await listProjectFiles(repo, head)).toEqual(['README.md', 'src/app.ts']);
    expect(await readAtBase(repo, head, ['src/app.ts', 'nao/existe.ts', '../fora'])).toEqual([
      { path: 'src/app.ts', content: 'export const app = 1;\n' },
      { path: 'nao/existe.ts', content: null },
    ]);
  });
});

describe('safeWrite', () => {
  it('cria pastas e grava dentro do projeto', async () => {
    await safeWrite(repo, 'src/rotas/usuarios.ts', 'x\n');
    expect(readFileSync(join(repo, 'src', 'rotas', 'usuarios.ts'), 'utf8')).toBe('x\n');
  });

  it('não grava fora do projeto nem dentro do .git', async () => {
    await expect(safeWrite(repo, '../fora/x.ts', 'x')).rejects.toThrow(/recusado/);
    await expect(safeWrite(repo, '.git/hooks/pre-commit', 'x')).rejects.toThrow(/recusado/);
  });

  it('não segue link simbólico que aponta para fora', async () => {
    symlinkSync(outside, join(repo, 'atalho'));
    await expect(safeWrite(repo, 'atalho/x.ts', 'x')).rejects.toThrow(/link simbólico/);
    symlinkSync(join(outside, 'alvo.txt'), join(repo, 'arquivo-link'));
    await expect(safeWrite(repo, 'arquivo-link', 'x')).rejects.toThrow(/link simbólico/);
    expect(existsSync(join(outside, 'x.ts'))).toBe(false);
    expect(existsSync(join(outside, 'alvo.txt'))).toBe(false);
  });
});

describe('deliverToBranch', () => {
  const deliver = (files: Array<{ path: string; content: string }>) =>
    deliverToBranch({
      root: repo,
      base: sh(repo, 'rev-parse', 'HEAD'),
      files,
      message: 'VibeForge: cadastro de usuários',
      branchHint: 'Cadastro de usuários!',
      worktreesDir: join(dir, 'worktrees'),
    });

  it('entrega numa branch nova sem tocar na pasta de trabalho do usuário', async () => {
    writeFileSync(join(repo, 'rascunho.txt'), 'trabalho do usuário em andamento\n');
    const before = sh(repo, 'status', '--porcelain');

    const delivery = await deliver([
      { path: 'src/rotas/usuarios.ts', content: 'export const rota = 1;\n' },
      { path: 'src/app.ts', content: 'export const app = 2;\n' },
    ]);

    expect(delivery).not.toBeNull();
    expect(delivery!.branch).toMatch(/^vibeforge\/\d{8}-\d{4}-cadastro-de-usuarios$/);
    expect(delivery!.changed.sort()).toEqual(['src/app.ts', 'src/rotas/usuarios.ts']);

    // A branch tem o trabalho; o autor deixa claro que foi o VibeForge.
    expect(sh(repo, 'show', `${delivery!.branch}:src/app.ts`)).toBe('export const app = 2;');
    expect(sh(repo, 'log', '-1', '--format=%an', delivery!.branch)).toBe('VibeForge');

    // A pasta do usuário, a branch atual e o rascunho continuam iguais.
    expect(sh(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    expect(readFileSync(join(repo, 'src', 'app.ts'), 'utf8')).toBe('export const app = 1;\n');
    expect(existsSync(join(repo, 'src', 'rotas'))).toBe(false);
    expect(sh(repo, 'status', '--porcelain')).toBe(before);

    // Nenhuma cópia temporária fica para trás.
    expect(sh(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
  });

  it('caminho recusado não impede o resto', async () => {
    const delivery = await deliver([
      { path: '.git/config', content: 'x' },
      { path: 'src/ok.ts', content: 'ok\n' },
    ]);
    expect(delivery!.changed).toEqual(['src/ok.ts']);
    expect(delivery!.refused).toHaveLength(1);
  });

  it('nada mudou: não cria branch', async () => {
    const delivery = await deliver([{ path: 'src/app.ts', content: 'export const app = 1;\n' }]);
    expect(delivery).toBeNull();
    expect(sh(repo, 'branch', '--list', 'vibeforge/*')).toBe('');
  });

  it('não roda os hooks do repositório', async () => {
    const hook = join(repo, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, `#!/bin/sh\ntouch ${join(outside, 'hook-rodou')}\nexit 1\n`, { mode: 0o755 });
    const delivery = await deliver([{ path: 'src/novo.ts', content: 'x\n' }]);
    expect(delivery).not.toBeNull();
    expect(existsSync(join(outside, 'hook-rodou'))).toBe(false);
  });

  it('duas entregas seguidas não colidem no nome', async () => {
    const a = await deliver([{ path: 'a.ts', content: 'a\n' }]);
    const b = await deliver([{ path: 'b.ts', content: 'b\n' }]);
    expect(a!.branch).not.toBe(b!.branch);
  });
});

describe('snapshotWorkingTree', () => {
  it('fotografa as mudanças sem commit sem mexer em nada do usuário', async () => {
    const head = sh(repo, 'rev-parse', 'HEAD');
    writeFileSync(join(repo, 'src', 'app.ts'), 'export const app = 99;\n'); // alterado, sem add
    writeFileSync(join(repo, 'novo.ts'), 'export const novo = 1;\n'); // arquivo novo
    sh(repo, 'add', 'novo.ts'); // um no índice, para conferir que o índice real fica igual
    writeFileSync(join(repo, 'rascunho.md'), 'ideias\n'); // novo, fora do índice
    const status = sh(repo, 'status', '--porcelain');
    const index = sh(repo, 'diff', '--cached', '--name-only');

    const snap = await snapshotWorkingTree(repo, head, join(dir, 'scratch'));

    expect(snap).not.toBeNull();
    expect(snap!.included).toBe(3);
    expect(sh(repo, 'show', `${snap!.sha}:src/app.ts`)).toBe('export const app = 99;');
    expect(sh(repo, 'show', `${snap!.sha}:rascunho.md`)).toBe('ideias');
    expect(sh(repo, 'rev-parse', `${snap!.sha}^`)).toBe(head);

    // Nada do usuário mudou: HEAD, branch, pasta, índice, lista de stash.
    expect(sh(repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(sh(repo, 'status', '--porcelain')).toBe(status);
    expect(sh(repo, 'diff', '--cached', '--name-only')).toBe(index);
    expect(sh(repo, 'stash', 'list')).toBe('');
    expect(sh(repo, 'branch', '--list')).toBe('* main');
  });

  it('deixa de fora arquivos novos que parecem segredo', async () => {
    const head = sh(repo, 'rev-parse', 'HEAD');
    writeFileSync(join(repo, '.env'), 'SENHA=123\n');
    writeFileSync(join(repo, '.env.example'), 'SENHA=\n');
    writeFileSync(join(repo, 'chave.pem'), 'x');
    writeFileSync(join(repo, 'ok.ts'), 'x\n');
    const snap = await snapshotWorkingTree(repo, head, join(dir, 'scratch'));
    const files = sh(repo, 'ls-tree', '-r', '--name-only', snap!.sha).split('\n');
    expect(files).toContain('ok.ts');
    expect(files).toContain('.env.example');
    expect(files).not.toContain('.env');
    expect(files).not.toContain('chave.pem');
    expect(snap!.skipped).toEqual(expect.arrayContaining(['.env (parece segredo)', 'chave.pem (parece segredo)']));
  });

  it('sem mudanças, não cria nada', async () => {
    expect(await snapshotWorkingTree(repo, sh(repo, 'rev-parse', 'HEAD'), join(dir, 'scratch'))).toBeNull();
  });

  it('respeita o .gitignore', async () => {
    writeFileSync(join(repo, '.gitignore'), 'dist/\n');
    sh(repo, 'add', '.gitignore');
    sh(repo, 'commit', '-q', '-m', 'ignore');
    mkdirSync(join(repo, 'dist'));
    writeFileSync(join(repo, 'dist', 'bundle.js'), 'x');
    writeFileSync(join(repo, 'a.ts'), 'a\n');
    const snap = await snapshotWorkingTree(repo, sh(repo, 'rev-parse', 'HEAD'), join(dir, 'scratch'));
    expect(sh(repo, 'ls-tree', '-r', '--name-only', snap!.sha)).not.toContain('dist/bundle.js');
  });
});

describe('safeDelete', () => {
  it('apaga um arquivo do projeto', async () => {
    await safeDelete(repo, 'README.md');
    expect(existsSync(join(repo, 'README.md'))).toBe(false);
  });

  it('não apaga pasta, nem fora do projeto, nem o que não existe', async () => {
    await expect(safeDelete(repo, 'src')).rejects.toThrow(/pasta/);
    await expect(safeDelete(repo, '../fora')).rejects.toThrow(/recusado/);
    await expect(safeDelete(repo, 'nao-existe.ts')).rejects.toThrow(/não existe/);
  });

  it('um link é apagado como link: o arquivo de fora fica intacto', async () => {
    writeFileSync(join(outside, 'alvo.txt'), 'importante');
    symlinkSync(join(outside, 'alvo.txt'), join(repo, 'link.txt'));
    await safeDelete(repo, 'link.txt');
    expect(readFileSync(join(outside, 'alvo.txt'), 'utf8')).toBe('importante');
  });
});

describe('Workbench', () => {
  const open = async (base = sh(repo, 'rev-parse', 'HEAD')) =>
    Workbench.open({ root: repo, base, branchHint: 'teste', worktreesDir: join(dir, 'worktrees') });

  it('grava, apaga, verifica e entrega sem tocar no projeto', async () => {
    const bench = await open();
    try {
      const applied = await bench.apply([
        { path: 'src/novo.ts', content: 'export const n = 1;\n' },
        { path: 'README.md', content: '', delete: true },
      ]);
      expect(applied).toMatchObject({ written: ['src/novo.ts'], deleted: ['README.md'], refused: [] });
      expect((await bench.changed()).sort()).toEqual(['README.md', 'src/novo.ts']);
      const check = await bench.check('test -f src/novo.ts && test ! -f README.md');
      expect(check.ok).toBe(true);
      const delivery = await bench.commit('VibeForge: teste');
      expect(sh(repo, 'ls-tree', '-r', '--name-only', delivery!.branch)).not.toContain('README.md');
    } finally {
      await bench.close();
    }
    expect(existsSync(join(repo, 'README.md'))).toBe(true);
    expect(sh(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
  });

  it('a verificação que falha devolve o fim da saída', async () => {
    const bench = await open();
    try {
      const check = await bench.check('echo "começo"; echo "erro: tipo errado em src/x.ts" >&2; exit 2');
      expect(check.ok).toBe(false);
      expect(check.output).toContain('erro: tipo errado em src/x.ts');
    } finally {
      await bench.close();
    }
  });

  it('verificação que trava é encerrada no tempo limite', async () => {
    const bench = await open();
    try {
      const check = await bench.check('sleep 30', 300);
      expect(check).toMatchObject({ ok: false, timedOut: true });
      expect(check.durationMs).toBeLessThan(5_000);
    } finally {
      await bench.close();
    }
  });

  it('empresta as dependências do projeto e devolve tudo como estava', async () => {
    mkdirSync(join(repo, 'node_modules', 'lib'), { recursive: true });
    writeFileSync(join(repo, 'node_modules', 'lib', 'index.js'), 'module.exports = 42;\n');
    const bench = await open();
    try {
      const check = await bench.check(`node -e "process.exit(require('lib') === 42 ? 0 : 1)"`);
      expect(check.ok).toBe(true);
      // O link sai depois da verificação: não entra no commit nem fica na cópia.
      expect(existsSync(join(bench.dir, 'node_modules'))).toBe(false);
    } finally {
      await bench.close();
    }
    expect(readFileSync(join(repo, 'node_modules', 'lib', 'index.js'), 'utf8')).toBe('module.exports = 42;\n');
  });

  it('nasce da foto das mudanças sem commit', async () => {
    writeFileSync(join(repo, 'src', 'app.ts'), 'export const app = 7;\n');
    const snap = await snapshotWorkingTree(repo, sh(repo, 'rev-parse', 'HEAD'), join(dir, 'scratch'));
    const bench = await open(snap!.sha);
    try {
      expect(readFileSync(join(bench.dir, 'src', 'app.ts'), 'utf8')).toBe('export const app = 7;\n');
      await bench.apply([{ path: 'src/b.ts', content: 'b\n' }]);
      const delivery = await bench.commit('VibeForge: b');
      // Na branch: primeiro a foto, depois o trabalho da equipe.
      expect(sh(repo, 'log', '--format=%s', '-2', delivery!.branch).split('\n')[1]).toMatch(/Cópia das mudanças sem commit/);
    } finally {
      await bench.close();
    }
  });
});

describe('suggestCheckCommand', () => {
  it('monta o comando a partir dos scripts e do gerenciador de pacotes', async () => {
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run', typecheck: 'tsc', build: 'vite' } }));
    writeFileSync(join(repo, 'pnpm-lock.yaml'), '');
    expect(await suggestCheckCommand(repo)).toBe('pnpm run typecheck && pnpm test');
  });

  it('ignora o script de teste vazio que o npm cria', async () => {
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
    expect(await suggestCheckCommand(repo)).toBeNull();
  });

  it('reconhece outras linguagens', async () => {
    writeFileSync(join(repo, 'Cargo.toml'), '[package]');
    expect(await suggestCheckCommand(repo)).toBe('cargo test');
  });
});

describe('memória no projeto', () => {
  it('lê o arquivo da pasta, sem seguir link', async () => {
    mkdirSync(join(repo, '.vibeforge'));
    writeFileSync(join(repo, '.vibeforge', 'memoria.md'), '## Básico\n- x\n');
    expect(await readMemoryFile(repo)).toBe('## Básico\n- x\n');
    rmSync(join(repo, '.vibeforge'), { recursive: true });
    writeFileSync(join(outside, 'falsa.md'), 'segredo');
    symlinkSync(outside, join(repo, '.vibeforge'));
    expect(await readMemoryFile(repo)).toBeNull();
  });

  it('sem arquivo, null', async () => {
    expect(await readMemoryFile(repo)).toBeNull();
  });

  it('anotação vira possivelmente velha quando os arquivos dela mudam bastante', async () => {
    const commit = sh(repo, 'rev-parse', 'HEAD');
    const big = Array.from({ length: 60 }, (_, i) => `export const linha${i} = ${i};`).join('\n');
    writeFileSync(join(repo, 'src', 'app.ts'), `${big}\n`);
    const stale = await staleNotes(repo, [
      { commit, files: ['src/app.ts'] },
      { commit, files: ['README.md'] },
      { commit: 'deadbeef', files: ['src/app.ts'] },
    ]);
    expect(stale.has(`${commit}|src/app.ts`)).toBe(true);
    expect(stale.has(`${commit}|README.md`)).toBe(false);
    // Commit desconhecido: sem como saber, sem aviso.
    expect(stale.has('deadbeef|src/app.ts')).toBe(false);
  });

  it('arquivo que sumiu deixa a anotação velha', async () => {
    const commit = sh(repo, 'rev-parse', 'HEAD');
    rmSync(join(repo, 'README.md'));
    expect((await staleNotes(repo, [{ commit, files: ['README.md'] }])).has(`${commit}|README.md`)).toBe(true);
  });

  it('commitMore põe um segundo commit na mesma branch', async () => {
    const bench = await Workbench.open({ root: repo, base: sh(repo, 'rev-parse', 'HEAD'), branchHint: 'm', worktreesDir: join(dir, 'wt') });
    try {
      await bench.apply([{ path: 'a.ts', content: 'a\n' }]);
      const first = await bench.commit('trabalho');
      expect(await bench.commitMore('nada mudou')).toBeNull();
      await bench.apply([{ path: '.vibeforge/memoria.md', content: '# Memória\n' }]);
      const second = await bench.commitMore('memória');
      expect(second).not.toBeNull();
      expect(sh(repo, 'log', '--format=%s', '-2', first!.branch)).toBe('memória\ntrabalho');
    } finally {
      await bench.close();
    }
  });
});

describe('projectSymbols', () => {
  it('lê o que cada arquivo de código oferece e respeita o .gitignore', async () => {
    writeFileSync(join(repo, 'src', 'app.ts'), 'export function iniciar() {}\nexport const porta = 3000;\n');
    mkdirSync(join(repo, 'dist'));
    writeFileSync(join(repo, 'dist', 'bundle.js'), 'export function gerado() {}');
    writeFileSync(join(repo, '.gitignore'), 'dist/\n');
    forgetProjectSymbols();
    const files = await projectSymbols(repo);
    expect(files.find((f) => f.path === 'src/app.ts')?.symbols).toEqual(['iniciar', 'porta']);
    expect(files.find((f) => f.path === 'README.md')?.symbols).toEqual([]);
    expect(files.some((f) => f.path.startsWith('dist/'))).toBe(false);
  });

  it('para de ler depois do limite, mas ainda lista os arquivos', async () => {
    for (let i = 0; i < 5; i += 1) writeFileSync(join(repo, `m${i}.ts`), `export const v${i} = ${i};\n`);
    forgetProjectSymbols();
    const files = await projectSymbols(repo, { maxFiles: 2, maxBytes: 150_000, ttlMs: 0 });
    expect(files.filter((f) => f.symbols.length > 0)).toHaveLength(2);
    expect(files.filter((f) => /^m\d\.ts$/.test(f.path))).toHaveLength(5);
  });
});

describe('projectSymbols reaproveita só enquanto nada muda', () => {
  it('arquivo novo ou alterado aparece na hora', async () => {
    forgetProjectSymbols();
    const first = await projectSymbols(repo);
    expect(first.find((f) => f.path === 'novo.ts')).toBeUndefined();
    writeFileSync(join(repo, 'novo.ts'), 'export const a = 1;\n');
    expect((await projectSymbols(repo)).find((f) => f.path === 'novo.ts')?.symbols).toEqual(['a']);
    writeFileSync(join(repo, 'novo.ts'), 'export const a = 1;\nexport const b = 2;\n');
    expect((await projectSymbols(repo)).find((f) => f.path === 'novo.ts')?.symbols).toEqual(['a', 'b']);
  });
});

describe('listFolders', () => {
  it('lista só pastas, marca as que já são repositório e sabe voltar', async () => {
    mkdirSync(join(dir, 'outro-projeto'));
    writeFileSync(join(dir, 'um-arquivo.txt'), 'x');
    const listing = await listFolders(dir);
    expect(listing.error).toBeNull();
    expect(listing.entries.map((e) => e.name).sort()).toEqual(['fora', 'meu-app', 'outro-projeto']);
    expect(listing.entries.find((e) => e.name === 'meu-app')?.isRepo).toBe(true);
    expect(listing.entries.find((e) => e.name === 'outro-projeto')?.isRepo).toBe(false);
    expect(listing.parent).toBe(dirname(dir));
  });

  it('não entra em .git nem em node_modules, e põe as ocultas no fim', async () => {
    mkdirSync(join(dir, 'node_modules'));
    mkdirSync(join(dir, '.cache'));
    const names = (await listFolders(dir)).entries.map((e) => e.name);
    expect(names).not.toContain('node_modules');
    expect(names.at(-1)).toBe('.cache');
  });

  it('pasta que não existe vira um aviso, não um erro bruto', async () => {
    expect(await listFolders(join(dir, 'nao-existe'))).toMatchObject({ entries: [], error: expect.stringMatching(/não existe/) });
  });

  it('sem caminho, começa na pasta pessoal e oferece atalhos', async () => {
    const listing = await listFolders();
    expect(listing.path).toBeTruthy();
    expect(listing.shortcuts[0]).toMatchObject({ name: 'Pasta pessoal' });
  });
});

describe('initRepo', () => {
  let nova: string;
  let previousConfig: string | undefined;
  beforeEach(() => {
    // Identidade do git só para o teste: o resultado não depende da máquina de quem roda.
    previousConfig = process.env.GIT_CONFIG_GLOBAL;
    const config = join(dir, 'gitconfig');
    writeFileSync(config, '[user]\n\tname = Rafael\n\temail = r@x\n');
    process.env.GIT_CONFIG_GLOBAL = config;
    nova = join(dir, 'projeto-novo');
    mkdirSync(join(nova, 'src'), { recursive: true });
    writeFileSync(join(nova, 'src', 'app.ts'), 'export const app = 1;\n');
    writeFileSync(join(nova, 'package.json'), '{"name":"novo"}');
  });
  afterEach(() => {
    if (previousConfig === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = previousConfig;
  });

  it('cria o repositório, o .gitignore e o primeiro commit', async () => {
    const result = (await initRepo(nova)) as { root: string; files: number; gitignoreCreated: boolean; warning: null };
    expect(result.warning).toBeNull();
    expect(result.files).toBe(3);
    expect(sh(nova, 'log', '--format=%s', '-1')).toBe('Primeiro commit');
    expect(result.gitignoreCreated).toBe(true);
    // O .gitignore reconhece o ecossistema e protege os segredos.
    const ignore = readFileSync(join(nova, '.gitignore'), 'utf8');
    expect(ignore).toContain('node_modules/');
    expect(ignore).toContain('.env');
    expect(ignore).not.toContain('target/');
  });

  it('não toca num .gitignore que já existe', async () => {
    writeFileSync(join(nova, '.gitignore'), 'meu-proprio\n');
    const result = (await initRepo(nova)) as { gitignoreCreated: boolean };
    expect(result.gitignoreCreated).toBe(false);
    expect(readFileSync(join(nova, '.gitignore'), 'utf8')).toBe('meu-proprio\n');
  });

  it('recusa pasta que já é repositório, dizendo que é só escolher', async () => {
    expect(await initRepo(repo)).toMatchObject({ error: expect.stringMatching(/já faz parte de um repositório/) });
    // E recusa uma subpasta dele também.
    expect(await initRepo(join(repo, 'src'))).toMatchObject({ error: expect.stringMatching(/já faz parte/) });
  });

  it('pasta vazia vira repositório pronto para usar, com o .gitignore no primeiro commit', async () => {
    const vazia = join(dir, 'vazia');
    mkdirSync(vazia);
    expect(await initRepo(vazia)).toMatchObject({ files: 1, gitignoreCreated: true, warning: null });
    expect(sh(vazia, 'ls-tree', '-r', '--name-only', 'HEAD')).toBe('.gitignore');
  });

  it('pasta vazia e sem .gitignore pedido: repositório criado, sem commit, com aviso', async () => {
    const vazia = join(dir, 'vazia2');
    mkdirSync(vazia);
    expect(await initRepo(vazia, { gitignore: false })).toMatchObject({ files: 0, warning: expect.stringMatching(/vazia/) });
    expect(existsSync(join(vazia, '.git'))).toBe(true);
  });

  it('arquivos demais: não commita e explica o que fazer', async () => {
    const grande = join(dir, 'grande');
    mkdirSync(join(grande, 'muitos'), { recursive: true });
    for (let i = 0; i < 5_001; i += 1) writeFileSync(join(grande, 'muitos', `a${i}.txt`), 'x');
    const result = (await initRepo(grande)) as { warning: string };
    expect(result.warning).toMatch(/pasta de dependências entrou junto/);
    expect(sh(grande, 'status', '--porcelain', '--untracked-files=no')).toBe('');
  });

  it('pasta que não existe', async () => {
    expect(await initRepo(join(dir, 'fantasma'))).toMatchObject({ error: expect.stringMatching(/não existe/) });
  });
});
