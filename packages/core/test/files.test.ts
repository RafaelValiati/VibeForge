import { describe, expect, it } from 'vitest';
import { normalizeProjectPath, parseFileBlocks } from '../src/files.js';

describe('normalizeProjectPath', () => {
  it('aceita caminhos relativos normais e normaliza barras', () => {
    expect(normalizeProjectPath('src/rotas/usuarios.ts')).toBe('src/rotas/usuarios.ts');
    expect(normalizeProjectPath('./src//a.ts')).toBe('src/a.ts');
    expect(normalizeProjectPath('src\\windows\\b.ts')).toBe('src/windows/b.ts');
  });

  it('recusa tudo que poderia sair do projeto ou mexer no git', () => {
    for (const bad of [
      '../fora.ts',
      'src/../../fora.ts',
      '/etc/passwd',
      'C:\\Windows\\x.dll',
      '~/.bashrc',
      '.git/config',
      'sub/.GIT/hooks/pre-commit',
      'nome.',
      'a\0b',
      '',
      'con<x>.ts',
    ]) {
      expect(normalizeProjectPath(bad), bad).toBeNull();
    }
  });
});

describe('parseFileBlocks', () => {
  it('lê os arquivos e ignora blocos sem caminho', () => {
    const { files, rejected } = parseFileBlocks(
      [
        'Criei a rota.',
        '```ts arquivo=src/rota.ts',
        'export const a = 1;',
        '```',
        'Exemplo de uso:',
        '```bash',
        'curl localhost',
        '```',
        '```sql file="db/schema.sql"',
        'CREATE TABLE x();',
        '```',
      ].join('\n'),
    );
    expect(files).toEqual([
      { path: 'src/rota.ts', content: 'export const a = 1;\n' },
      { path: 'db/schema.sql', content: 'CREATE TABLE x();\n' },
    ]);
    expect(rejected).toEqual([]);
  });

  it('cerca de quatro crases guarda um conteúdo que tem três', () => {
    const { files } = parseFileBlocks(['````md arquivo=README.md', '# Uso', '```bash', 'pnpm dev', '```', '````'].join('\n'));
    expect(files[0]!.content).toBe('# Uso\n```bash\npnpm dev\n```\n');
  });

  it('caminho perigoso é recusado e avisado, o resto passa', () => {
    const { files, rejected } = parseFileBlocks(
      ['```ts arquivo=../../fora.ts', 'mal', '```', '```ts arquivo=src/ok.ts', 'bem', '```'].join('\n'),
    );
    expect(files.map((f) => f.path)).toEqual(['src/ok.ts']);
    expect(rejected).toEqual(['../../fora.ts']);
  });

  it('o mesmo arquivo duas vezes: vale a última versão', () => {
    const { files } = parseFileBlocks(['```ts arquivo=a.ts', 'v1', '```', '```ts arquivo=a.ts', 'v2', '```'].join('\n'));
    expect(files).toEqual([{ path: 'a.ts', content: 'v2\n' }]);
  });

  it('bloco sem fechamento vai até o fim do texto', () => {
    const { files } = parseFileBlocks(['```ts arquivo=a.ts', 'linha 1', 'linha 2'].join('\n'));
    expect(files[0]!.content).toBe('linha 1\nlinha 2\n');
  });

  it('aceita quebras de linha do Windows', () => {
    const { files } = parseFileBlocks('```ts arquivo=a.ts\r\nx\r\n```\r\n');
    expect(files).toEqual([{ path: 'a.ts', content: 'x\n' }]);
  });
});
