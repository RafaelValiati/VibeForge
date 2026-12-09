import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { codexArgs, codexPrompt, streamCodex } from '../src/codex-agent.js';
import { describeLocalAgentError, type ResolvedBinary } from '../src/local-agent.js';

let dir: string;

/**
 * Binário falso que imita o Codex: lê o prompt da entrada padrão, grava a resposta
 * no arquivo de --output-last-message e guarda os argumentos para o teste conferir.
 */
function fakeCodex(options: { answer?: string; exitCode?: number; stderr?: string; stdout?: string } = {}): ResolvedBinary {
  const path = join(dir, 'fake-codex');
  writeFileSync(
    path,
    `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
let input = '';
process.stdin.on('data', (c) => (input += c));
process.stdin.on('end', () => {
  fs.writeFileSync(${JSON.stringify(join(dir, 'args.json'))}, JSON.stringify({ args, input }));
  const out = args[args.indexOf('--output-last-message') + 1];
  ${options.answer !== undefined ? `fs.writeFileSync(out, ${JSON.stringify(options.answer)});` : ''}
  ${options.stdout ? `process.stdout.write(${JSON.stringify(options.stdout)});` : ''}
  ${options.stderr ? `process.stderr.write(${JSON.stringify(options.stderr)});` : ''}
  process.exit(${options.exitCode ?? 0});
});
`,
  );
  chmodSync(path, 0o755);
  return { path, useShell: false };
}

const run = async (binary: ResolvedBinary, model = 'padrao') => {
  const parts: string[] = [];
  for await (const text of streamCodex({
    binary,
    model,
    systemPrompt: 'SYS',
    history: [{ role: 'user', content: 'oi' }],
    cwd: dir,
    signal: new AbortController().signal,
  })) {
    parts.push(text);
  }
  return parts.join('');
};

const recorded = () => JSON.parse(readFileSync(join(dir, 'args.json'), 'utf8')) as { args: string[]; input: string };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vibeforge-codex-test-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('codexArgs', () => {
  it('roda sem interface, só leitura, sem guardar sessão, com o prompt pela entrada padrão', () => {
    const args = codexArgs('padrao', '/tmp/out.txt');
    expect(args[0]).toBe('exec');
    expect(args).toEqual(expect.arrayContaining(['--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral']));
    expect(args.at(-1)).toBe('-');
  });

  it('"padrao" deixa o Codex escolher o modelo; um ID vai em --model', () => {
    expect(codexArgs('padrao', 'x')).not.toContain('--model');
    const args = codexArgs('gpt-5.5', 'x');
    expect(args[args.indexOf('--model') + 1]).toBe('gpt-5.5');
  });

  it('recusa ID de modelo que poderia virar comando na linha de comando', () => {
    expect(() => codexArgs('gpt & del *', 'x')).toThrow();
  });

  it('nunca libera escrita em arquivos nem pula a proteção', () => {
    const args = codexArgs('padrao', 'x').join(' ');
    expect(args).not.toMatch(/workspace-write|danger-full-access|--yolo|dangerously/);
  });
});

describe('codexPrompt', () => {
  it('põe as instruções no começo, já que o Codex não tem instrução de sistema na linha de comando', () => {
    const text = codexPrompt('Seja breve.', [{ role: 'user', content: 'oi' }]);
    expect(text.indexOf('Seja breve.')).toBeLessThan(text.indexOf('oi'));
  });
});

describe('streamCodex', () => {
  it('entrega a resposta gravada pelo Codex', async () => {
    expect(await run(fakeCodex({ answer: 'Olá do GPT' }))).toBe('Olá do GPT');
  });

  it('a conversa vai pela entrada padrão, não pela linha de comando', async () => {
    await run(fakeCodex({ answer: 'ok' }));
    const { args, input } = recorded();
    expect(input).toContain('oi');
    expect(input).toContain('SYS');
    expect(args.join(' ')).not.toContain('SYS');
  });

  it('sem arquivo mas com saída, usa a saída', async () => {
    expect(await run(fakeCodex({ stdout: 'resposta na saída' }))).toBe('resposta na saída');
  });

  it('sem login, diz como logar', async () => {
    const error = await run(fakeCodex({ exitCode: 1, stderr: 'Error: Not logged in. Please run codex login' })).catch(
      (e: unknown) => e,
    );
    expect(describeLocalAgentError(error)).toMatch(/codex login/);
  });

  it('limite da assinatura vira 429, para o roteador tentar outra IA', async () => {
    const error = (await run(fakeCodex({ exitCode: 1, stderr: 'You have hit your usage limit' })).catch(
      (e: unknown) => e,
    )) as { statusCode?: number };
    expect(error.statusCode).toBe(429);
    expect(describeLocalAgentError(error)).toMatch(/limite de uso/);
  });

  it('modelo fora do plano sugere "padrao"', async () => {
    const error = await run(fakeCodex({ exitCode: 1, stderr: 'model gpt-9 not found' }), 'gpt-9').catch(
      (e: unknown) => e,
    );
    expect(describeLocalAgentError(error)).toMatch(/padrao/);
  });
});

describe('imagens no Codex', () => {
  it('vão com --image, nunca com --add-dir (que no Codex dá escrita)', () => {
    const args = codexArgs('padrao', 'out.txt', ['/anexos/a.png', '/anexos/b.jpg']);
    expect(args).not.toContain('--add-dir');
    expect(args.filter((a, i) => args[i - 1] === '--image')).toEqual(['/anexos/a.png', '/anexos/b.jpg']);
    // Continua só leitura.
    expect(args[args.indexOf('--sandbox') + 1]).toBe('read-only');
  });
});
