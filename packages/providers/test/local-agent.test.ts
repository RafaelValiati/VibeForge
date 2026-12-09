import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  describeLocalAgentError,
  detectLocalAgent,
  renderConversation,
  resolveBinary,
  streamLocalAgent,
  type ResolvedBinary,
} from '../src/local-agent.js';

let dir: string;

/** Binário falso que imita o Claude Code: escreve as linhas pedidas e sai com o código dado. */
function fakeAgent(lines: string[], exitCode = 0, stderr = ''): ResolvedBinary {
  const path = join(dir, 'fake-claude');
  const body = lines.map((l) => `console.log(${JSON.stringify(l)});`).join('\n');
  writeFileSync(
    path,
    `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on('end', () => {
  ${body}
  ${stderr ? `process.stderr.write(${JSON.stringify(stderr)});` : ''}
  process.exit(${exitCode});
});
`,
  );
  chmodSync(path, 0o755);
  return { path, useShell: false };
}

const run = async (binary: ResolvedBinary, content = 'oi') => {
  const parts: string[] = [];
  for await (const text of streamLocalAgent({
    binary,
    model: 'sonnet',
    systemPrompt: 'SYS',
    history: [{ role: 'user', content }],
    cwd: dir,
    signal: new AbortController().signal,
  })) {
    parts.push(text);
  }
  return parts;
};

const delta = (text: string) =>
  JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vibeforge-local-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('streamLocalAgent', () => {
  it('entrega os pedaços de texto na ordem', async () => {
    const binary = fakeAgent([
      JSON.stringify({ type: 'system', subtype: 'init', tools: [] }),
      delta('Olá'),
      delta(', mundo'),
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Olá, mundo' }),
    ]);
    expect((await run(binary)).join('')).toBe('Olá, mundo');
  });

  it('sem pedaços parciais, usa os blocos da mensagem sem repetir', async () => {
    const binary = fakeAgent([
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Primeira parte.' }] } }),
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Primeira parte.' }, { type: 'text', text: ' Segunda.' }] },
      }),
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ignorado' }),
    ]);
    expect((await run(binary)).join('')).toBe('Primeira parte. Segunda.');
  });

  it('usa o resultado final quando não veio nenhum texto antes', async () => {
    const binary = fakeAgent([JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'só o final' })]);
    expect((await run(binary)).join('')).toBe('só o final');
  });

  it('explica em português quando o Claude Code não está logado', async () => {
    const binary = fakeAgent(
      [JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'Authentication error · not signed in' })],
      1,
    );
    await expect(run(binary)).rejects.toThrow();
    try {
      await run(binary);
    } catch (error) {
      expect(describeLocalAgentError(error)).toMatch(/rode: claude, entre com a sua conta/);
    }
  });

  it('explica o limite de uso da assinatura', async () => {
    const binary = fakeAgent([JSON.stringify({ type: 'result', is_error: true, result: 'Usage limit reached' })], 1);
    try {
      await run(binary);
      expect.unreachable();
    } catch (error) {
      expect(describeLocalAgentError(error)).toMatch(/limite de uso/);
    }
  });

  it('falha com mensagem útil quando o programa morre sem responder', async () => {
    const binary = fakeAgent([], 1, 'boom');
    try {
      await run(binary);
      expect.unreachable();
    } catch (error) {
      expect(describeLocalAgentError(error)).toBeTruthy();
    }
  });

  it('ignora linhas que não são JSON', async () => {
    const binary = fakeAgent(['aviso solto do terminal', delta('ok')]);
    expect((await run(binary)).join('')).toBe('ok');
  });
});

describe('renderConversation', () => {
  it('coloca o histórico antes da mensagem atual', () => {
    const text = renderConversation([
      { role: 'user', content: 'quero um app' },
      { role: 'assistant', content: 'de que tipo?' },
      { role: 'user', content: 'de receitas' },
    ]);
    expect(text).toContain('<conversa_ate_agora>');
    expect(text).toContain('Pessoa: quero um app');
    expect(text).toContain('Você: de que tipo?');
    expect(text.trim().endsWith('de receitas')).toBe(true);
  });

  it('manda só a mensagem quando a conversa está começando', () => {
    expect(renderConversation([{ role: 'user', content: 'oi' }])).toBe('oi');
  });
});

describe('detecção', () => {
  it('avisa quando o programa não está instalado', async () => {
    // `dir` está vazio, então nenhum "claude" é encontrado; o resto do PATH fica para achar o `which`.
    const original = process.env.PATH;
    process.env.PATH = `${dir}:${original}`;
    try {
      expect(await resolveBinary('nao-existe-mesmo-vibeforge')).toBeNull();
    } finally {
      process.env.PATH = original;
    }
  });

  it('encontra e lê a versão de um programa instalado', async () => {
    writeFileSync(join(dir, 'claude'), '#!/bin/sh\necho "2.1.339 (Claude Code)"\n');
    chmodSync(join(dir, 'claude'), 0o755);
    const original = process.env.PATH;
    process.env.PATH = `${dir}:${original}`;
    try {
      const status = await detectLocalAgent();
      expect(status).toMatchObject({ installed: true, problem: null });
      expect(status.version).toContain('2.1.339');
    } finally {
      process.env.PATH = original;
    }
  });
});

describe('instalação fora do PATH', () => {
  it('encontra o programa no lugar padrão do instalador', async () => {
    // Caso real do Windows: instalou em ~/.local/bin, mas a pasta não entrou no PATH.
    const { homedir } = await import('node:os');
    const { join } = await import('node:path');
    const { mkdirSync, writeFileSync, chmodSync, rmSync: remove, existsSync: exists } = await import('node:fs');
    const binDir = join(homedir(), '.local', 'bin');
    const binPath = join(binDir, 'claude');
    const existedBefore = exists(binPath);
    if (existedBefore) return; // não mexe num Claude Code de verdade

    const original = process.env.PATH;
    mkdirSync(binDir, { recursive: true });
    writeFileSync(binPath, '#!/bin/sh\necho "9.9.9 (Claude Code)"\n');
    chmodSync(binPath, 0o755);
    process.env.PATH = '/usr/bin:/bin'; // o programa não está aqui
    try {
      const resolved = await resolveBinary();
      expect(resolved?.path).toBe(binPath);
      const status = await detectLocalAgent();
      expect(status.installed).toBe(true);
    } finally {
      process.env.PATH = original;
      remove(binPath, { force: true });
    }
  });
});

describe('leitura do projeto', () => {
  it('com projeto, libera só ler: escrever e executar continuam bloqueados', async () => {
    const path = join(dir, 'args-claude');
    writeFileSync(
      path,
      `#!/usr/bin/env node
require('fs').writeFileSync(${JSON.stringify(join(dir, 'args.json'))}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));
process.stdin.resume();
process.stdin.on('end', () => { console.log(JSON.stringify({ type: 'result', is_error: false, result: 'ok' })); });
`,
    );
    chmodSync(path, 0o755);
    const project = mkdtempSync(join(tmpdir(), 'vibeforge-proj-'));
    for await (const _ of streamLocalAgent({
      binary: { path, useShell: false },
      model: 'sonnet',
      systemPrompt: 'S',
      history: [{ role: 'user', content: 'oi' }],
      cwd: project,
      readProject: true,
      signal: new AbortController().signal,
    })) {
      // consome
    }
    const { args, cwd } = JSON.parse(readFileSync(join(dir, 'args.json'), 'utf8')) as { args: string[]; cwd: string };
    const blocked = args.slice(args.indexOf('--disallowedTools') + 1, args.indexOf('--disable-slash-commands'));
    expect(blocked).toEqual(expect.arrayContaining(['Bash', 'Edit', 'Write', 'NotebookEdit']));
    expect(blocked).not.toContain('Read');
    expect(blocked).not.toContain('Grep');
    expect(realpathSync(cwd)).toBe(realpathSync(project));
    rmSync(project, { recursive: true, force: true });
  });
});

describe('medida de leitura', () => {
  it('conta cada ferramenta uma vez, mesmo repetida nas mensagens', async () => {
    const tool = (id: string, name: string) =>
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input: {} }] } });
    const binary = fakeAgent([
      tool('t1', 'Read'),
      tool('t1', 'Read'),
      tool('t2', 'Grep'),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'pronto' }] } }),
      JSON.stringify({ type: 'result', is_error: false, result: 'pronto' }),
    ]);
    const used: string[] = [];
    for await (const _ of streamLocalAgent({
      binary,
      model: 'sonnet',
      systemPrompt: 'S',
      history: [{ role: 'user', content: 'oi' }],
      cwd: dir,
      onToolUse: (name) => used.push(name),
      signal: new AbortController().signal,
    })) {
      // consome
    }
    expect(used).toEqual(['Read', 'Grep']);
  });
});

describe('mensagens de erro com o motivo real', () => {
  const fail = async (stderr: string) => {
    const binary = fakeAgent([], 1, stderr);
    const error = await run(binary).catch((e: unknown) => e);
    return describeLocalAgentError(error) ?? '';
  };

  it('sem login: diz como entrar e mostra o que o Claude Code disse', async () => {
    const text = await fail('Invalid API key · Please run /login');
    expect(text).toMatch(/não está logado/);
    expect(text).toContain('Mensagem do Claude Code: "Invalid API key · Please run /login"');
  });

  it('modelo fora do plano não é confundido com falta de login nem com programa ausente', async () => {
    const text = await fail('Error: model "opus" not available on your plan. Upgrade to Max.');
    expect(text).toMatch(/Esse modelo não está disponível no seu plano/);
    expect(text).toMatch(/sonnet/);
  });

  it('erro desconhecido mostra a linha que interessa, sem códigos de cor', async () => {
    const text = await fail('\u001b[31mcarregando...\u001b[0m\nError: something unexpected happened\n');
    expect(text).toBe('O Claude Code não conseguiu responder. Mensagem do Claude Code: "Error: something unexpected happened"');
  });
});

describe('anexos no Claude Code', () => {
  it('a pasta dos anexos entra com --add-dir, mas escrever e executar continuam bloqueados', async () => {
    const path = join(dir, 'args-claude-2');
    writeFileSync(
      path,
      `#!/usr/bin/env node
require('fs').writeFileSync(${JSON.stringify(join(dir, 'args2.json'))}, JSON.stringify(process.argv.slice(2)));
process.stdin.resume();
process.stdin.on('end', () => { console.log(JSON.stringify({ type: 'result', is_error: false, result: 'ok' })); });
`,
    );
    chmodSync(path, 0o755);
    for await (const _ of streamLocalAgent({
      binary: { path, useShell: false },
      model: 'sonnet',
      systemPrompt: 'S',
      history: [{ role: 'user', content: 'veja' }],
      cwd: dir,
      readDirs: ['/anexos'],
      signal: new AbortController().signal,
    })) {
      // consome
    }
    const args = JSON.parse(readFileSync(join(dir, 'args2.json'), 'utf8')) as string[];
    expect(args[args.indexOf('--add-dir') + 1]).toBe('/anexos');
    const blocked = args.slice(args.indexOf('--disallowedTools') + 1, args.indexOf('--disable-slash-commands'));
    expect(blocked).toEqual(expect.arrayContaining(['Bash', 'Edit', 'Write', 'NotebookEdit']));
    expect(blocked).not.toContain('Read');
  });
});
