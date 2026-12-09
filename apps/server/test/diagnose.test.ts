import { describe, expect, it } from 'vitest';
import type { TraceEvent } from '@vibeforge/shared';
import { diagnose } from '../src/diagnose.js';

const piece = (at: number, id: string, status: string, label: string, error: string | null = null): TraceEvent => ({
  at,
  kind: 'evento',
  event: { type: 'piece', piece: { id, title: `Pedaço ${id}`, status, label, error } },
});

describe('diagnose', () => {
  it('pedaço que falhou em todas as tentativas é grave, com a dica do motivo', () => {
    const d = diagnose(
      [
        piece(0, 'p1', 'running', 'Groq'),
        piece(10, 'p1', 'retry', 'Groq', 'src/App.tsx: trecho não encontrado: "const a"'),
        piece(11, 'p1', 'running', 'Gemini'),
        piece(20, 'p1', 'failed', 'Gemini', 'src/App.tsx: trecho não encontrado: "const a"'),
      ],
      'ok',
    );
    expect(d.pieces[0]).toMatchObject({ attempts: 2, executors: ['Groq', 'Gemini'], outcome: 'falhou' });
    expect(d.problems[0]).toMatchObject({ level: 'grave', tip: expect.stringMatching(/copiou errado o trecho/) });
  });

  it('verificação que termina falhando e Claude reescrevendo muito aparecem', () => {
    const d = diagnose(
      [
        { at: 0, kind: 'verificacao', command: 'npm run check', ok: false, ms: 900, stage: 'equipe' },
        { at: 5, kind: 'juntar', stage: 'revisao', written: ['a.ts', 'b.ts', 'c.ts'], deleted: [], refused: [], conflicts: [] },
        { at: 9, kind: 'verificacao', command: 'npm run check', ok: false, ms: 900, stage: 'depois da revisão' },
      ],
      'ok',
    );
    expect(d.reviewFixes).toBe(3);
    expect(d.problems.map((p) => p.level)).toContain('grave');
    expect(d.problems.some((p) => /reescreveu 3 arquivos/.test(p.text))).toBe(true);
  });

  it('conta o texto mandado ao Claude e aos executores', () => {
    const call = (tier: string, input: number): TraceEvent => ({ at: 0, kind: 'ia', tier, chars: { system: 0, input, output: 10 }, tools: { Read: 2 } });
    const d = diagnose([call('smart', 30_000), call('worker', 5_000), call('smart', 20_000), call('smart', 1), call('smart', 1)], 'ok');
    expect(d.totals).toMatchObject({ smartCalls: 4, smartInputChars: 50_002, workerCalls: 1, smartReads: 8 });
    expect(d.problems.some((p) => /chamado 4 vezes/.test(p.text))).toBe(true);
  });
});
