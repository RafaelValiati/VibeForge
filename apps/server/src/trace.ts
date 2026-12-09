import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TraceDiagnosis, TraceEvent, TraceFile, TraceKind, TraceMeta, TraceSummary } from '@vibeforge/shared';
import { diagnose } from './diagnose.js';

/**
 * O rastro de um pedido: tudo o que aconteceu, em ordem, para quem desenvolve o
 * VibeForge ver onde a equipe errou e por quê. Fica só no computador do usuário.
 */

/** Teto por texto guardado (prompt ou resposta): o bastante para entender, sem arquivos de centenas de MB. */
const MAX_TEXT = 60_000;
/** Quantos rastros ficam guardados; os mais antigos saem. */
export const MAX_TRACES = 40;

export const clip = (text: string, max = MAX_TEXT) =>
  text.length > max ? `${text.slice(0, max)}\n[… ${(text.length - max).toLocaleString('pt-BR')} caracteres cortados no rastro]` : text;

export class Trace {
  readonly id: string;
  readonly startedAt = Date.now();
  private readonly t0 = performance.now();
  readonly events: TraceEvent[] = [];
  status: TraceSummary['status'] = 'andamento';

  constructor(readonly meta: TraceMeta) {
    const stamp = new Date(this.startedAt).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    this.id = `${stamp}-${randomBytes(3).toString('hex')}`;
  }

  add(kind: TraceKind, data: Record<string, unknown>): void {
    this.events.push({ at: Math.round(performance.now() - this.t0), kind, ...data });
  }

  /** Uma chamada a uma IA: quem, o que entrou, o que saiu, quanto tempo. */
  llm(call: {
    role: string;
    tier: 'fast' | 'smart' | 'worker';
    provider: string;
    model: string;
    what?: string | null;
    system: string;
    input: string;
    output: string;
    ms: number;
    error?: string | null;
    tools?: Record<string, number>;
  }): void {
    this.add('ia', {
      ...call,
      system: clip(call.system, 20_000),
      input: clip(call.input),
      output: clip(call.output),
      chars: { system: call.system.length, input: call.input.length, output: call.output.length },
    });
  }

  toFile(): TraceFile {
    const endedAt = Date.now();
    return {
      version: 1,
      id: this.id,
      startedAt: this.startedAt,
      endedAt,
      status: this.status,
      meta: this.meta,
      events: this.events,
      diagnosis: diagnose(this.events, this.status),
    };
  }
}

const storage = new AsyncLocalStorage<Trace>();

/** O rastro do pedido em andamento, se houver: qualquer ponto do fluxo grava nele sem receber parâmetro. */
export const currentTrace = (): Trace | undefined => storage.getStore();

/** Faz o rastro valer para tudo o que roda daqui em diante neste pedido. */
export const enterTrace = (trace: Trace): void => storage.enterWith(trace);

export class TraceStore {
  constructor(private readonly dir: string) {}

  async save(trace: Trace): Promise<TraceFile> {
    const file = trace.toFile();
    await mkdir(this.dir, { recursive: true });
    const summary: TraceSummary = {
      id: file.id,
      startedAt: file.startedAt,
      endedAt: file.endedAt,
      status: file.status,
      meta: file.meta,
      diagnosis: file.diagnosis,
    };
    await writeFile(join(this.dir, `${file.id}.json`), JSON.stringify(file));
    await writeFile(join(this.dir, `${file.id}.resumo.json`), JSON.stringify(summary));
    await this.prune();
    return file;
  }

  async list(projectId?: string): Promise<TraceSummary[]> {
    const names = (await readdir(this.dir).catch(() => [] as string[])).filter((n) => n.endsWith('.resumo.json'));
    const all: TraceSummary[] = [];
    for (const name of names) {
      try {
        all.push(JSON.parse(await readFile(join(this.dir, name), 'utf8')) as TraceSummary);
      } catch {
        // resumo quebrado: some da lista
      }
    }
    return all.filter((t) => !projectId || t.meta.projectId === projectId).sort((a, b) => b.startedAt - a.startedAt);
  }

  async get(id: string): Promise<TraceFile | null> {
    if (!/^[\w-]+$/.test(id)) return null;
    try {
      return JSON.parse(await readFile(join(this.dir, `${id}.json`), 'utf8')) as TraceFile;
    } catch {
      return null;
    }
  }

  private async prune(): Promise<void> {
    const all = await this.list();
    for (const old of all.slice(MAX_TRACES)) {
      await rm(join(this.dir, `${old.id}.json`), { force: true });
      await rm(join(this.dir, `${old.id}.resumo.json`), { force: true });
    }
  }
}

export type { TraceDiagnosis };
