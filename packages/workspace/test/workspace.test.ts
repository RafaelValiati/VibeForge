import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deliverToBranch, inspectProject, listProjectFiles, readAtBase, safeWrite } from '../src/index.js';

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
