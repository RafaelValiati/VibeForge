import { AlertTriangle, ChevronRight, Copy, Download, Menu, OctagonAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { TraceDiagnosis, TraceEvent, TraceFile, TraceSummary } from '@vibeforge/shared';
import { api } from '../api';
import { when } from './ProjectView';

/**
 * Rastros: o modo de desenvolvimento. Cada pedido, passo a passo: quem a equipe chamou,
 * o que entrou e o que saiu de cada IA, o que foi recusado, a verificação, e um
 * diagnóstico do que atrapalhou, com o que mudar.
 */

const STATUS: Record<TraceSummary['status'], { label: string; className: string }> = {
  ok: { label: 'ok', className: 'bg-emerald-400/10 text-emerald-300' },
  incompleta: { label: 'incompleta', className: 'bg-amber-400/10 text-amber-300' },
  falhou: { label: 'falhou', className: 'bg-red-400/10 text-red-300' },
  parado: { label: 'parado', className: 'bg-ink-800 text-ink-300' },
  andamento: { label: 'em andamento', className: 'bg-ink-800 text-ink-300' },
};

const kb = (chars: number) => (chars < 1000 ? `${chars} caracteres` : `${(chars / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil caracteres`);
const secs = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s`);

/** Texto pronto para colar numa conversa: o essencial do rastro, sem os prompts. */
function summaryText(file: TraceFile): string {
  const d = file.diagnosis;
  return [
    `Rastro ${file.id} (${file.status})`,
    `Pedido: ${file.meta.question}`,
    file.meta.projectName ? `Projeto: ${file.meta.projectName}` : null,
    `Tempo: ${secs(d.totals.ms)}. Claude: ${d.totals.smartCalls} chamadas, ${kb(d.totals.smartInputChars)} enviados, ${d.totals.smartReads} arquivos abertos. Executores: ${d.totals.workerCalls} chamadas, ${kb(d.totals.workerInputChars)}.`,
    d.pieces.length > 0 ? `Pedaços:\n${d.pieces.map((p) => `- ${p.title}: ${p.outcome}, ${p.attempts} tentativa(s) (${p.executors.join(', ')})${p.errors.length > 0 ? `. Erros: ${p.errors.join(' | ')}` : ''}`).join('\n')}` : null,
    d.checks.length > 0 ? `Verificação:\n${d.checks.map((c) => `- ${c.stage}: ${c.command} ${c.ok ? 'passou' : 'falhou'}`).join('\n')}` : null,
    d.problems.length > 0 ? `Problemas:\n${d.problems.map((p) => `- [${p.level}] ${p.text}`).join('\n')}` : 'Nenhum problema apontado.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function TraceView({ projectId, onOpenSidebar }: { projectId: string | null; onOpenSidebar: () => void }) {
  const [list, setList] = useState<TraceSummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listTraces(projectId)
      .then((items) => {
        setList(items);
        setSelected((s) => s ?? items[0]?.id ?? null);
      })
      .catch((e: Error) => setError(e.message));
  }, [projectId]);

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-ink-950">
      <header className="flex items-center gap-3 border-b border-ink-800 px-4 py-4 md:px-8">
        <button onClick={onOpenSidebar} className="rounded-lg p-1.5 text-ink-300 hover:bg-ink-800 md:hidden" aria-label="Abrir projetos">
          <Menu size={20} />
        </button>
        <div>
          <h1 className="font-display text-2xl font-bold">Rastros</h1>
          <p className="text-sm text-ink-400">
            Cada pedido, passo a passo: quem fez o quê, o que deu errado e o que mudar. Fica só no seu computador (os últimos 40).
          </p>
        </div>
      </header>
      {error && (
        <p role="alert" className="px-8 py-4 text-sm text-red-300">
          {error}
        </p>
      )}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav aria-label="Pedidos" className="max-h-64 shrink-0 overflow-y-auto border-b border-ink-800 md:max-h-none md:w-80 md:border-r md:border-b-0">
          {list === null && <p className="p-4 text-sm text-ink-400">Abrindo…</p>}
          {list?.length === 0 && (
            <p className="p-4 text-sm text-ink-400">Nenhum rastro ainda. Faça um pedido numa sessão e ele aparece aqui.</p>
          )}
          <ul>
            {list?.map((t) => {
              const grave = t.diagnosis.problems.filter((p) => p.level === 'grave').length;
              const warn = t.diagnosis.problems.length - grave;
              return (
                <li key={t.id}>
                  <button
                    onClick={() => setSelected(t.id)}
                    aria-current={selected === t.id ? 'true' : undefined}
                    className={`w-full border-b border-ink-850 px-4 py-3 text-left transition ${selected === t.id ? 'bg-ink-900' : 'hover:bg-ink-900/60'}`}
                  >
                    <span className="line-clamp-2 text-sm text-ink-100">{t.meta.question}</span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-400">
                      <span className={`rounded-full px-1.5 py-px ${STATUS[t.status].className}`}>{STATUS[t.status].label}</span>
                      <span>{when(t.startedAt)}</span>
                      <span>Claude {t.diagnosis.totals.smartCalls}×</span>
                      {grave > 0 && <span className="text-red-300">{grave} grave{grave > 1 ? 's' : ''}</span>}
                      {warn > 0 && <span className="text-amber-300">{warn} atenção</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto">{selected && <TraceDetail key={selected} id={selected} />}</div>
      </div>
    </main>
  );
}

function TraceDetail({ id }: { id: string }) {
  const [file, setFile] = useState<TraceFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api
      .getTrace(id)
      .then(setFile)
      .catch((e: Error) => setError(e.message));
  }, [id]);

  if (error) return <p className="p-8 text-sm text-red-300">{error}</p>;
  if (!file) return <p className="p-8 text-sm text-ink-400">Abrindo o rastro…</p>;
  const d = file.diagnosis;

  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `rastro-${file.id}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const copy = async () => {
    await navigator.clipboard.writeText(summaryText(file));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 md:px-8">
      <p className="text-xs text-ink-400">
        {file.meta.kind === 'conserto' ? 'Conserto de entrega' : 'Pedido'}
        {file.meta.projectName ? ` em ${file.meta.projectName}` : ', conversa solta'}, {new Date(file.startedAt).toLocaleString('pt-BR')}
      </p>
      <h2 className="font-display mt-1 text-xl leading-snug font-semibold">{file.meta.question}</h2>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          onClick={download}
          className="inline-flex items-center gap-1.5 rounded-lg border border-ink-700 px-3 py-1.5 text-sm text-ink-300 hover:border-ink-600 hover:text-ink-100"
        >
          <Download size={14} />
          Baixar rastro
        </button>
        <button
          onClick={() => void copy()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-ink-700 px-3 py-1.5 text-sm text-ink-300 hover:border-ink-600 hover:text-ink-100"
        >
          <Copy size={14} />
          {copied ? 'Copiado' : 'Copiar resumo'}
        </button>
      </div>

      <Numbers d={d} />

      <section className="mt-8" aria-labelledby="problems-title">
        <h3 id="problems-title" className="font-display text-lg font-semibold">
          Diagnóstico
        </h3>
        {d.problems.length === 0 ? (
          <p className="mt-2 text-sm text-emerald-300">Nada atrapalhou neste pedido.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {d.problems.map((p, i) => (
              <li key={i} className={`rounded-xl border p-3.5 ${p.level === 'grave' ? 'border-red-500/30 bg-red-500/5' : 'border-amber-400/25 bg-amber-400/5'}`}>
                <p className="flex gap-2 text-sm text-ink-100">
                  {p.level === 'grave' ? (
                    <OctagonAlert size={16} className="mt-0.5 shrink-0 text-red-300" aria-label="grave" />
                  ) : (
                    <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-300" aria-label="atenção" />
                  )}
                  {p.text}
                </p>
                <p className="mt-1.5 pl-6 text-sm text-ink-400">{p.tip}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {d.pieces.length > 0 && (
        <section className="mt-8" aria-labelledby="pieces-title">
          <h3 id="pieces-title" className="font-display text-lg font-semibold">
            Pedaços
          </h3>
          <ul className="mt-3 divide-y divide-ink-800 rounded-xl border border-ink-800">
            {d.pieces.map((p, i) => (
              <li key={i} className="px-4 py-3 text-sm">
                <p className="flex items-center gap-2">
                  <span className={p.outcome === 'feito' ? 'text-emerald-300' : 'text-red-300'}>{p.outcome}</span>
                  <span className="text-ink-100">{p.title}</span>
                </p>
                <p className="mt-0.5 text-xs text-ink-400">
                  {p.attempts} tentativa{p.attempts === 1 ? '' : 's'}: {p.executors.join(' → ') || 'ninguém pegou'}
                </p>
                {p.errors.map((e, j) => (
                  <p key={j} className="mt-0.5 text-xs text-red-300/90">
                    {e}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-8" aria-labelledby="timeline-title">
        <h3 id="timeline-title" className="font-display text-lg font-semibold">
          Linha do tempo
        </h3>
        <p className="mt-1 text-sm text-ink-400">Abra uma chamada para ver o que a IA recebeu e o que devolveu.</p>
        <ol className="mt-3 space-y-1.5">
          {file.events.map((e, i) => (
            <TimelineItem key={i} event={e} />
          ))}
        </ol>
      </section>
    </div>
  );
}

function Numbers({ d }: { d: TraceDiagnosis }) {
  const t = d.totals;
  const items: Array<[string, string, string?]> = [
    ['Tempo', secs(t.ms)],
    ['Chamadas do Claude', String(t.smartCalls), `${kb(t.smartInputChars)} enviados, ${t.smartReads} arquivos abertos`],
    ['Chamadas dos executores', String(t.workerCalls), `${kb(t.workerInputChars)} enviados`],
    ['Voltas da revisão', String(d.redoRounds), `${d.reviewFixes} ${d.reviewFixes === 1 ? 'arquivo reescrito' : 'arquivos reescritos'} pelo Claude`],
  ];
  return (
    <dl className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
      {items.map(([label, value, hint]) => (
        <div key={label} className="rounded-xl border border-ink-800 p-3">
          <dt className="text-xs text-ink-400">{label}</dt>
          <dd className="font-display mt-1 text-2xl font-semibold text-ink-100">{value}</dd>
          {hint && <dd className="mt-0.5 text-xs text-ink-400">{hint}</dd>}
        </div>
      ))}
    </dl>
  );
}

const s = (v: unknown) => (typeof v === 'string' ? v : '');

const PIECE_STATUS: Record<string, string> = {
  queued: 'na fila',
  running: 'começou',
  retry: 'vai para outra IA',
  done: 'pronto',
  failed: 'falhou',
};

function TimelineItem({ event: e }: { event: TraceEvent }) {
  const time = <span className="w-14 shrink-0 text-right font-mono text-[11px] text-ink-600">{secs(e.at)}</span>;
  const line = (text: string, tone = 'text-ink-300') => (
    <li className="flex gap-3 text-sm">
      {time}
      <span className={`min-w-0 ${tone}`}>{text}</span>
    </li>
  );

  if (e.kind === 'ia') {
    const chars = (e.chars ?? {}) as { system: number; input: number; output: number };
    const tools = Object.entries((e.tools ?? {}) as Record<string, number>);
    const who = e.tier === 'smart' ? 'Claude' : e.tier === 'fast' ? 'Rápido' : 'Executor';
    return (
      <li className="flex gap-3 text-sm">
        {time}
        <details className="group min-w-0 flex-1 rounded-lg border border-ink-800">
          <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 marker:content-none">
            <ChevronRight size={13} className="shrink-0 text-ink-600 transition group-open:rotate-90" aria-hidden="true" />
            <span className={e.tier === 'smart' ? 'text-violet-300' : 'text-forge-300'}>{who}</span>
            <span className="min-w-0 truncate text-ink-300">
              {s(e.provider)} {s(e.model)}
              {e.what ? `: ${s(e.what)}` : ''}
            </span>
            <span className="ml-auto shrink-0 text-xs text-ink-400">
              {secs(Number(e.ms) || 0)}, entrou {kb(chars.system + chars.input)}, saiu {kb(chars.output)}
            </span>
          </summary>
          <div className="space-y-2 border-t border-ink-800 p-3">
            {e.error ? <p className="text-sm text-red-300">Erro: {s(e.error)}</p> : null}
            {tools.length > 0 && <p className="text-xs text-ink-400">Ferramentas: {tools.map(([n, c]) => `${n} ×${c}`).join(', ')}</p>}
            <Block title="Instrução de sistema" text={s(e.system)} />
            <Block title="O que entrou" text={s(e.input)} />
            <Block title="O que saiu" text={s(e.output)} open />
          </div>
        </details>
      </li>
    );
  }
  if (e.kind === 'evento') {
    const ev = e.event as { type: string; message?: string; reason?: string; tier?: string; provider?: string; piece?: { title: string; status: string; label: string | null; error: string | null } };
    if (ev.type === 'notice') return line(ev.message ?? '');
    if (ev.type === 'route') return line(`Rota: ${ev.tier === 'smart' ? 'Inteligente' : 'Rápido'} (${ev.provider}), ${ev.reason ?? ''}`, 'text-ink-400');
    if (ev.type === 'piece' && ev.piece) {
      const p = ev.piece;
      const tone = p.status === 'failed' ? 'text-red-300' : p.status === 'retry' ? 'text-amber-300' : p.status === 'done' ? 'text-emerald-300' : 'text-ink-400';
      return line(`Pedaço "${p.title}": ${PIECE_STATUS[p.status] ?? p.status}${p.label ? ` (${p.label})` : ''}${p.error ? `: ${p.error}` : ''}`, tone);
    }
    if (ev.type === 'error') return line(`Erro: ${ev.message ?? ''}`, 'text-red-300');
    return line(ev.type, 'text-ink-600');
  }
  if (e.kind === 'pedaco') {
    const files = (e.files ?? []) as Array<{ path: string; mode: string; lines?: number; hunks?: number }>;
    const rejected = (e.rejected ?? []) as string[];
    return line(
      `${s(e.executor)} devolveu "${s(e.title)}": ${files.map((f) => `${f.path} (${f.mode}${f.hunks ? `, ${f.hunks} troca(s)` : f.lines ? `, ${f.lines} linhas` : ''})`).join(', ') || 'nenhum arquivo'}${rejected.length > 0 ? `. Recusado: ${rejected.join('; ')}` : ''}`,
    );
  }
  if (e.kind === 'checagem') return line(`Checagem recusou "${s(e.title)}" de ${s(e.executor)}: ${s(e.reason)}`, 'text-amber-300');
  if (e.kind === 'juntar') {
    const written = (e.written ?? []) as string[];
    const refused = (e.refused ?? []) as string[];
    const deleted = (e.deleted ?? []) as string[];
    return line(
      `Juntar (${s(e.stage)}): ${written.length} gravado(s)${deleted.length > 0 ? `, ${deleted.length} apagado(s)` : ''}${refused.length > 0 ? `, recusado: ${refused.join('; ')}` : ''}`,
      refused.length > 0 ? 'text-amber-300' : 'text-ink-300',
    );
  }
  if (e.kind === 'verificacao') {
    return (
      <li className="flex gap-3 text-sm">
        {time}
        <details className="group min-w-0 flex-1">
          <summary className={`cursor-pointer marker:content-none ${e.ok ? 'text-emerald-300' : 'text-red-300'}`}>
            Verificação ({s(e.stage)}): {s(e.command)} {e.ok ? 'passou' : 'falhou'} em {secs(Number(e.ms) || 0)}
          </summary>
          <Block title="Saída" text={s(e.output)} open />
        </details>
      </li>
    );
  }
  if (e.kind === 'inicio') {
    const decision = (e.decision ?? {}) as { tier?: string; reason?: string };
    return line(`Começo: modo ${s(e.mode)}, rota ${decision.tier === 'smart' ? 'Inteligente' : 'Rápido'} (${decision.reason ?? ''})`, 'text-ink-400');
  }
  if (e.kind === 'fim') return line(e.error ? `Fim com erro: ${s(e.error)}` : `Fim: ${e.smartCalls ?? 0} chamada(s) do Claude`, e.error ? 'text-red-300' : 'text-ink-400');
  return line(e.kind, 'text-ink-600');
}

function Block({ title, text, open }: { title: string; text: string; open?: boolean }) {
  if (!text) return null;
  return (
    <details open={open}>
      <summary className="cursor-pointer text-xs text-ink-400">
        {title} ({kb(text.length)})
      </summary>
      <pre className="mt-1 max-h-96 overflow-auto rounded-lg bg-ink-900 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink-300">{text}</pre>
    </details>
  );
}
