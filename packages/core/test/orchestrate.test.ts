import { describe, expect, it } from 'vitest';
import {
  DIVIDE_MARKER,
  mergeTeamFiles,
  repairPrompt,
  workerPrompt,
  divisionInstructions,
  parseDivision,
  reviewRequest,
  proseOf,
  type DivisionPiece,
} from '../src/orchestrate.js';
import {
  CooldownTracker,
  buildPlan,
  runRoutedChat,
  type Candidate,
  type RoutedEvent,
  type RoutedResult,
} from '../src/routed-chat.js';

const plan = (pieces: unknown) => JSON.stringify({ pedacos: pieces });

describe('parseDivision', () => {
  it('lê um plano válido e numera os pedaços', () => {
    const pieces = parseDivision(
      plan([
        { titulo: 'Schema', instrucao: 'Crie a tabela users', peso: 'leve' },
        { titulo: 'Rota', instrucao: 'Crie POST /users', peso: 'média' },
      ]),
    );
    expect(pieces).toEqual([
      { id: 'p1', title: 'Schema', prompt: 'Crie a tabela users', weight: 'leve', reads: [], writes: [], done: null, contract: null },
      { id: 'p2', title: 'Rota', prompt: 'Crie POST /users', weight: 'media', reads: [], writes: [], done: null, contract: null },
    ]);
  });

  it('aceita o JSON dentro de um bloco de código', () => {
    const raw = '\n```json\n' + plan([{ titulo: 'A', instrucao: 'a' }, { titulo: 'B', instrucao: 'b' }]) + '\n```';
    expect(parseDivision(raw)).toHaveLength(2);
  });

  it('peso desconhecido vira média, em vez de derrubar o plano', () => {
    const pieces = parseDivision(plan([{ titulo: 'A', instrucao: 'a', peso: 'enorme' }, { titulo: 'B', instrucao: 'b' }]));
    expect(pieces?.map((p) => p.weight)).toEqual(['media', 'media']);
  });

  it('um pedaço só não é divisão', () => {
    expect(parseDivision(plan([{ titulo: 'Tudo', instrucao: 'faça tudo' }]))).toBeNull();
  });

  it('pedaço sem instrução invalida o plano inteiro', () => {
    expect(parseDivision(plan([{ titulo: 'A', instrucao: 'a' }, { titulo: 'B' }]))).toBeNull();
  });

  it('JSON quebrado não vira trabalho', () => {
    expect(parseDivision('{"pedacos": [ {"titulo": ')).toBeNull();
    expect(parseDivision('não é json')).toBeNull();
  });

  it('respeita o máximo de pedaços', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ titulo: `T${i}`, instrucao: `i${i}` }));
    expect(parseDivision(plan(many), 4)).toHaveLength(4);
  });
});

describe('divisionInstructions', () => {
  it('nomeia a equipe e explica o formato', () => {
    const text = divisionInstructions(['Groq', 'Google Gemini', 'GPT pela assinatura']);
    expect(text).toContain('Groq, Google Gemini, GPT pela assinatura');
    expect(text).toContain(DIVIDE_MARKER);
    expect(text).toMatch(/autossuficiente/);
  });
});

describe('reviewRequest', () => {
  const piece = (id: string, title: string): DivisionPiece => ({
    done: null,
    contract: null,
    id,
    title,
    prompt: `faça ${title}`,
    weight: 'media',
    reads: [],
    writes: [],
  });

  it('mostra o pedido, cada resultado e quem fez', () => {
    const text = reviewRequest('crie o cadastro', [
      { piece: piece('p1', 'Schema'), label: 'Groq', output: 'CREATE TABLE users', error: null },
      { piece: piece('p2', 'Rota'), label: 'Google Gemini', output: 'app.post(...)', error: null },
    ]);
    expect(text).toContain('crie o cadastro');
    expect(text).toContain('(feito por Groq)');
    expect(text).toContain('CREATE TABLE users');
    expect(text).toContain('app.post(...)');
  });

  it('pedaço que falhou vai para o orquestrador fazer', () => {
    const text = reviewRequest('x', [
      { piece: piece('p1', 'Schema'), label: null, output: null, error: 'limite de uso' },
      { piece: piece('p2', 'Rota'), label: 'Groq', output: 'ok', error: null },
    ]);
    expect(text).toMatch(/ninguém conseguiu fazer \(limite de uso\)\. Faça você mesmo/);
  });

  it('corta resultado gigante para não queimar a cota do orquestrador', () => {
    const text = reviewRequest('x', [
      { piece: piece('p1', 'A'), label: 'Groq', output: 'a'.repeat(50_000), error: null },
      { piece: piece('p2', 'B'), label: 'Groq', output: 'b', error: null },
    ]);
    expect(text.length).toBeLessThan(20_000);
    expect(text).toContain('cortado');
  });
});

describe('runRoutedChat com divisão', () => {
  const ready = [
    { id: 'groq' as const, model: 'g', label: 'Groq', paid: false },
    { id: 'claude-code' as const, model: 'sonnet', label: 'Claude', paid: false, local: true },
  ];

  async function run(chunks: string[], division: string | undefined, tier: 'fast' | 'smart' = 'smart') {
    const systems: string[] = [];
    const events: RoutedEvent[] = [];
    const gen = runRoutedChat({
      decision: { tier, reason: 'teste', triage: false },
      plan: buildPlan({ fast: 'groq', smart: 'claude-code' }, ready),
      systemPrompt: 'SYS',
      division,
      stream: async function* (_c: Candidate, req) {
        systems.push(req.system);
        for (const text of chunks) yield { type: 'text' as const, text };
      },
      signal: new AbortController().signal,
      cooldowns: new CooldownTracker(),
      describeError: () => 'erro',
      retries: 0,
      waitMs: () => 0,
    });
    let step = await gen.next();
    while (!step.done) {
      events.push(step.value);
      step = await gen.next();
    }
    const result: RoutedResult = step.value;
    const shown = events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text).join('');
    return { result, shown, systems };
  }

  it('o plano nunca aparece na tela, nem com o marcador chegando aos pedaços', async () => {
    const json = plan([{ titulo: 'A', instrucao: 'a' }, { titulo: 'B', instrucao: 'b' }]);
    const { result, shown } = await run(['[[DIV', 'IDIR]]', json.slice(0, 10), json.slice(10)], 'DIVIDA');
    expect(shown).toBe('');
    expect(result.text).toBe('');
    expect(parseDivision(result.division!)).toHaveLength(2);
  });

  it('sem o marcador, responde normalmente em streaming', async () => {
    const { result, shown } = await run(['Resposta ', 'direta.'], 'DIVIDA');
    expect(shown).toBe('Resposta direta.');
    expect(result.division).toBeUndefined();
  });

  it('um texto que começa parecido com o marcador não é engolido', async () => {
    const { shown } = await run(['[[', 'nota]] isto é texto'], 'DIVIDA');
    expect(shown).toBe('[[nota]] isto é texto');
  });

  it('a instrução de divisão só vai para o inteligente', async () => {
    const smart = await run(['ok'], 'DIVIDA', 'smart');
    expect(smart.systems[0]).toContain('DIVIDA');
    const fast = await run(['ok'], 'DIVIDA', 'fast');
    expect(fast.systems[0]).not.toContain('DIVIDA');
  });

  it('sem instrução de divisão, o marcador é só texto', async () => {
    const { shown, result } = await run(['[[DIVIDIR]] {}'], undefined);
    expect(shown).toBe('[[DIVIDIR]] {}');
    expect(result.division).toBeUndefined();
  });
});

describe('modo projeto', () => {
  const piece = (title: string, writes: string[] = [], reads: string[] = []): DivisionPiece => ({
    done: null,
    contract: null,
    id: title,
    title,
    prompt: `faça ${title}`,
    weight: 'media',
    reads,
    writes,
  });

  it('o plano traz o que ler e o que escrever, com caminhos conferidos', () => {
    const pieces = parseDivision(
      JSON.stringify({
        pedacos: [
          { titulo: 'A', instrucao: 'a', ler: ['src/x.ts', '../fora.ts'], escrever: ['src/a.ts'] },
          { titulo: 'B', instrucao: 'b', escrever: ['.git/config', 'src/b.ts'] },
        ],
      }),
    );
    expect(pieces![0]).toMatchObject({ reads: ['src/x.ts'], writes: ['src/a.ts'] });
    expect(pieces![1]).toMatchObject({ reads: [], writes: ['src/b.ts'] });
  });

  it('as instruções listam os arquivos do projeto e pedem ler e escrever', () => {
    const text = divisionInstructions(['Groq'], 6, { name: 'meu-app', files: ['src/app.ts', 'README.md'] });
    expect(text).toContain('MODO PROJETO');
    expect(text).toContain('"meu-app"');
    expect(text).toContain('src/app.ts');
    expect(text).toMatch(/Dois pedaços nunca podem escrever o mesmo arquivo/);
  });

  it('o executor recebe os arquivos atuais e o formato de resposta', () => {
    const text = workerPrompt(piece('Rota', ['src/rota.ts'], ['src/app.ts']), [
      { path: 'src/app.ts', content: 'export const app = 1;' },
      { path: 'src/rota.ts', content: null },
    ]);
    expect(text).toContain('faça Rota');
    expect(text).toContain('arquivo-atual=src/app.ts');
    expect(text).toContain('export const app = 1;');
    expect(text).toMatch(/src\/rota\.ts: ainda não existe/);
    expect(text).toContain('FORMATO DOS ARQUIVOS');
  });

  it('sem projeto, o executor recebe só a instrução', () => {
    expect(workerPrompt(piece('Rota'))).toBe('faça Rota');
  });

  it('junta os arquivos e aponta conflitos', () => {
    const merged = mergeTeamFiles([
      { piece: piece('A'), label: 'Groq', output: 'x', error: null, files: [{ path: 'a.ts', content: '1' }, { path: 'c.ts', content: 'A' }] },
      { piece: piece('B'), label: 'Gemini', output: 'y', error: null, files: [{ path: 'b.ts', content: '2' }, { path: 'c.ts', content: 'B' }] },
      { piece: piece('C'), label: null, output: null, error: 'falhou' },
    ]);
    expect(merged.files.map((f) => f.path).sort()).toEqual(['a.ts', 'b.ts', 'c.ts']);
    expect(merged.conflicts).toEqual([{ path: 'c.ts', pieces: ['A', 'B'] }]);
  });

  it('a revisão no modo projeto explica como corrigir e exige resolver conflitos', () => {
    const text = reviewRequest('x', [{ piece: piece('A'), label: 'Groq', output: 'ok', error: null }], {
      conflicts: [{ path: 'c.ts', pieces: ['A', 'B'] }],
    });
    expect(text).toContain('MODO PROJETO');
    expect(text).toMatch(/CONFLITOS/);
    expect(text).toContain('c.ts (A, B)');
  });
});

describe('verificação', () => {
  const piece: DivisionPiece = { id: 'p1', title: 'A', prompt: 'a', weight: 'media', reads: [], writes: [], done: null, contract: null };
  const check = { command: 'pnpm test', ok: false, output: 'FAIL src/a.test.ts: esperado 2, veio 3', repairs: 2 };

  it('o conserto recebe o comando, a saída e os arquivos atuais', () => {
    const text = repairPrompt(check, [
      { path: 'src/a.ts', content: 'export const a = 3;' },
      { path: 'src/velho.ts', content: null },
    ]);
    expect(text).toContain('pnpm test');
    expect(text).toContain('esperado 2, veio 3');
    expect(text).toContain('arquivo-atual=src/a.ts');
    expect(text).toMatch(/src\/velho\.ts: foi apagado/);
    expect(text).toMatch(/não apague testes/);
  });

  it('a revisão sabe que a verificação falhou e vê a saída', () => {
    const text = reviewRequest('x', [{ piece, label: 'Groq', output: 'ok', error: null }], { conflicts: [], check });
    expect(text).toMatch(/FALHOU mesmo depois de 2 conserto/);
    expect(text).toContain('esperado 2, veio 3');
  });

  it('a revisão sabe que a verificação passou', () => {
    const text = reviewRequest('x', [{ piece, label: 'Groq', output: 'ok', error: null }], {
      conflicts: [],
      check: { ...check, ok: true, repairs: 0 },
    });
    expect(text).toMatch(/`pnpm test` passou\. Não quebre/);
  });
});

describe('esteira de qualidade', () => {
  const raw = `{"contrato":"type Dia = { data: string; feito: boolean }\\nexport function sequencia(dias: Dia[]): number","pedacos":[
    {"titulo":"Selo","instrucao":"Crie o selo","pronto":"mostra 0 como 'Comece hoje'","peso":"media","escrever":["src/Selo.tsx"]},
    {"titulo":"Testes","instrucao":"Teste sequencia()","pronto":"cobre lista vazia","peso":"leve","escrever":["tests/seq.test.ts"]}]}`;

  it('o plano traz o contrato para todos e o critério de pronto de cada pedaço', () => {
    const pieces = parseDivision(raw)!;
    expect(pieces.map((p) => p.done)).toEqual(["mostra 0 como 'Comece hoje'", 'cobre lista vazia']);
    expect(pieces.every((p) => p.contract?.includes('sequencia(dias: Dia[])'))).toBe(true);
    const prompt = workerPrompt({ ...pieces[0]!, critique: 'o selo sumia no fundo escuro' }, []);
    expect(prompt).toContain('CONTRATO');
    expect(prompt).toContain('PRONTO QUANDO');
    expect(prompt).toContain('A REVISÃO PEDIU PARA REFAZER');
    expect(prompt).toContain('trocar arquivo=');
  });

  it('a revisão aceita um pedaço só para refazer', () => {
    const one = '{"pedacos":[{"titulo":"Selo","instrucao":"refaça"}]}';
    expect(parseDivision(one)).toBeNull();
    expect(parseDivision(one, 6, 1)).toHaveLength(1);
  });

  it('trocas de pedaços diferentes no mesmo arquivo somam, sem conflito', () => {
    const p = (title: string) => ({ id: title, title, prompt: '', weight: 'media' as const, reads: [], writes: [], done: null, contract: null });
    const merged = mergeTeamFiles([
      { piece: p('A'), label: 'Groq', output: 'x', error: null, files: [{ path: 'src/App.tsx', content: '', replacements: [{ search: 'a', replace: 'b' }] }] },
      { piece: p('B'), label: 'Gemini', output: 'x', error: null, files: [{ path: 'src/App.tsx', content: '', replacements: [{ search: 'c', replace: 'd' }] }] },
    ]);
    expect(merged.conflicts).toEqual([]);
    expect(merged.files[0]!.replacements).toHaveLength(2);
  });

  it('revisão pelo diff: o Claude lê o que mudou e o recado, não o código das respostas', () => {
    const p = { id: 'p1', title: 'Selo', prompt: 'Crie o selo', weight: 'media' as const, reads: [], writes: [], done: 'aparece', contract: null };
    const output = 'Fiz o selo.\n```tsx arquivo=src/Selo.tsx\nexport const CODIGO_GIGANTE = 1;\n```';
    const text = reviewRequest('faça o selo', [{ piece: p, label: 'Groq', output, error: null, files: [{ path: 'src/Selo.tsx', content: 'x' }] }], {
      conflicts: [],
      diff: '+export const Selo = 1;',
      refused: ['src/App.tsx (cortado: o bloco não fechou)'],
    });
    expect(text).toContain('Recado do executor: Fiz o selo.');
    expect(text).toContain('+export const Selo = 1;');
    expect(text).not.toContain('CODIGO_GIGANTE');
    expect(text).toContain('RECUSADOS');
  });

  it('o recado tira os blocos de código', () => {
    expect(proseOf('Antes.\n```ts arquivo=a.ts\ncodigo\n```\nDepois.')).toBe('Antes.\n\nDepois.');
  });
});
