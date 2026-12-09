import type { ProviderId } from '@vibeforge/shared';

/** Um pedaço de trabalho independente, pronto para uma IA executar sozinha. */
export interface DispatchTask {
  id: string;
  title: string;
  prompt: string;
}

/** Uma IA disponível para executar pedaços. */
export interface Executor {
  provider: ProviderId;
  model: string;
  label: string;
}

export type DispatchEvent =
  | { type: 'task-start'; taskId: string; title: string; executor: Executor; attempt: number }
  | { type: 'task-done'; taskId: string; title: string; executor: Executor; output: string; attempts: number }
  | { type: 'task-retry'; taskId: string; title: string; executor: Executor; error: string }
  | { type: 'task-failed'; taskId: string; title: string; error: string; attempts: number };

export interface DispatchOptions {
  tasks: DispatchTask[];
  executors: Executor[];
  /** Quantas IAs trabalham ao mesmo tempo. Acima disso, coordenar custa mais do que economiza. */
  workers: number;
  run: (task: DispatchTask, executor: Executor, signal: AbortSignal) => Promise<string>;
  describeError: (error: unknown) => string;
  signal: AbortSignal;
  /** Tentativas por pedaço, cada uma numa IA diferente. */
  maxAttempts?: number;
  /** Quem pode pegar o pedaço (por exemplo: pedaço forte só no executor forte). Ninguém pode: qualquer um. */
  canRun?: (task: DispatchTask, executor: Executor) => boolean;
}

export const DEFAULT_WORKERS = 3;
export const MAX_WORKERS = 4;

/** Mantém o número de executores dentro do que vale a pena. */
export function clampWorkers(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_WORKERS;
  return Math.min(MAX_WORKERS, Math.max(1, Math.round(value)));
}

const key = (e: Executor) => `${e.provider}:${e.model}`;

/**
 * Reparte os pedaços entre as IAs e vai contando o que acontece.
 *
 * Cada IA cuida de um pedaço por vez: é isso que respeita o teto de requisições
 * por minuto de cada provedor. Um pedaço que falha é tentado em outra IA, porque
 * modelo barato não erra sempre no mesmo lugar — ele erra de forma inconsistente.
 */
export async function* runTasks(options: DispatchOptions): AsyncGenerator<DispatchEvent> {
  const { tasks, executors, run, describeError, signal } = options;
  const maxAttempts = options.maxAttempts ?? 2;
  if (tasks.length === 0 || executors.length === 0) return;

  const queue: DispatchEvent[] = [];
  let wake: (() => void) | null = null;
  const push = (event: DispatchEvent) => {
    queue.push(event);
    const resume = wake;
    wake = null;
    resume?.();
  };

  const slots = executors.slice(0, Math.min(clampWorkers(options.workers), executors.length, tasks.length));
  let cursor = 0;

  const loop = async (owner: Executor) => {
    while (!signal.aborted) {
      const index = cursor;
      cursor += 1;
      if (index >= tasks.length) return;
      const task = tasks[index]!;

      // A IA dona da vaga tenta primeiro; se falhar, outra assume o mesmo pedaço.
      const everyone = [owner, ...executors.filter((e) => key(e) !== key(owner))];
      const allowed = options.canRun ? everyone.filter((e) => options.canRun!(task, e)) : everyone;
      const order = (allowed.length > 0 ? allowed : everyone).slice(0, maxAttempts);
      let lastError = 'não foi possível executar';

      for (let attempt = 0; attempt < order.length; attempt += 1) {
        const executor = order[attempt]!;
        if (signal.aborted) return;
        push({ type: 'task-start', taskId: task.id, title: task.title, executor, attempt: attempt + 1 });
        try {
          const output = await run(task, executor, signal);
          push({ type: 'task-done', taskId: task.id, title: task.title, executor, output, attempts: attempt + 1 });
          lastError = '';
          break;
        } catch (error) {
          lastError = describeError(error);
          const hasNext = attempt + 1 < order.length;
          if (hasNext && !signal.aborted) {
            push({ type: 'task-retry', taskId: task.id, title: task.title, executor, error: lastError });
          }
        }
      }

      if (lastError) {
        push({ type: 'task-failed', taskId: task.id, title: task.title, error: lastError, attempts: order.length });
      }
    }
  };

  let done = false;
  const all = Promise.all(slots.map(loop)).finally(() => {
    done = true;
    const resume = wake;
    wake = null;
    resume?.();
  });

  while (true) {
    while (queue.length > 0) yield queue.shift()!;
    if (done) break;
    await new Promise<void>((resolve) => {
      wake = resolve;
    });
  }
  await all;
}
