import { describe, expect, it } from 'vitest';
import type { ProviderId } from '@vibeforge/shared';
import { DEFAULT_WORKERS, clampWorkers, runTasks, type DispatchEvent, type Executor } from '../src/dispatcher.js';

const ex = (provider: ProviderId): Executor => ({ provider, model: 'm', label: provider });
const task = (id: string) => ({ id, title: `pedaço ${id}`, prompt: 'faça' });
const describeError = (e: unknown) => (e instanceof Error ? e.message : 'erro');

const collect = async (gen: AsyncGenerator<DispatchEvent>) => {
  const out: DispatchEvent[] = [];
  for await (const event of gen) out.push(event);
  return out;
};

describe('clampWorkers', () => {
  it('três é o padrão e quatro é o teto', () => {
    expect(clampWorkers(3)).toBe(3);
    expect(DEFAULT_WORKERS).toBe(3);
    expect(clampWorkers(9)).toBe(4);
    expect(clampWorkers(0)).toBe(1);
    expect(clampWorkers(Number.NaN)).toBe(3);
  });
});

describe('runTasks', () => {
  it('reparte os pedaços entre as IAs, uma por vez em cada', async () => {
    let active = 0;
    let peak = 0;
    const byExecutor = new Map<ProviderId, number>();
    const events = await collect(
      runTasks({
        tasks: [task('a'), task('b'), task('c'), task('d'), task('e'), task('f')],
        executors: [ex('groq'), ex('gemini'), ex('openrouter')],
        workers: 3,
        describeError,
        signal: new AbortController().signal,
        run: async (t, executor) => {
          active += 1;
          peak = Math.max(peak, active);
          byExecutor.set(executor.provider, (byExecutor.get(executor.provider) ?? 0) + 1);
          await new Promise((r) => setTimeout(r, 5));
          active -= 1;
          return `pronto ${t.id}`;
        },
      }),
    );

    expect(events.filter((e) => e.type === 'task-done')).toHaveLength(6);
    expect(peak).toBe(3);
    // As três trabalharam: nenhuma ficou parada enquanto havia pedaço na fila.
    expect([...byExecutor.keys()].sort()).toEqual(['gemini', 'groq', 'openrouter']);
  });

  it('respeita o teto de executores mesmo com mais IAs conectadas', async () => {
    let active = 0;
    let peak = 0;
    await collect(
      runTasks({
        tasks: [task('a'), task('b'), task('c'), task('d')],
        executors: [ex('groq'), ex('gemini'), ex('openrouter'), ex('openai')],
        workers: 2,
        describeError,
        signal: new AbortController().signal,
        run: async () => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 5));
          active -= 1;
          return 'ok';
        },
      }),
    );
    expect(peak).toBe(2);
  });

  it('um pedaço que falha é tentado em outra IA', async () => {
    const tries: ProviderId[] = [];
    const events = await collect(
      runTasks({
        tasks: [task('a')],
        executors: [ex('groq'), ex('gemini')],
        workers: 3,
        describeError,
        signal: new AbortController().signal,
        run: async (_t, executor) => {
          tries.push(executor.provider);
          if (executor.provider === 'groq') throw new Error('deu ruim');
          return 'salvo pela segunda';
        },
      }),
    );
    expect(tries).toEqual(['groq', 'gemini']);
    expect(events.some((e) => e.type === 'task-retry')).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: 'task-done', output: 'salvo pela segunda', attempts: 2 });
  });

  it('avisa qual pedaço ninguém conseguiu fazer, sem derrubar os outros', async () => {
    const events = await collect(
      runTasks({
        tasks: [task('a'), task('b')],
        executors: [ex('groq'), ex('gemini')],
        workers: 2,
        describeError,
        signal: new AbortController().signal,
        run: async (t) => {
          if (t.id === 'a') throw new Error('impossível');
          return 'ok';
        },
      }),
    );
    expect(events.filter((e) => e.type === 'task-failed')).toMatchObject([{ taskId: 'a', error: 'impossível' }]);
    expect(events.filter((e) => e.type === 'task-done')).toHaveLength(1);
  });

  it('para quando o usuário interrompe', async () => {
    const abort = new AbortController();
    const events = await collect(
      runTasks({
        tasks: [task('a'), task('b'), task('c'), task('d')],
        executors: [ex('groq')],
        workers: 3,
        describeError,
        signal: abort.signal,
        run: async (t) => {
          if (t.id === 'b') abort.abort();
          return 'ok';
        },
      }),
    );
    expect(events.filter((e) => e.type === 'task-done').length).toBeLessThan(4);
  });

  it('sem IA nenhuma, não inventa trabalho', async () => {
    const events = await collect(
      runTasks({
        tasks: [task('a')],
        executors: [],
        workers: 3,
        describeError,
        signal: new AbortController().signal,
        run: async () => 'ok',
      }),
    );
    expect(events).toEqual([]);
  });
});
