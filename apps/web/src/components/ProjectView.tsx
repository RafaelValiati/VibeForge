import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  GitMerge,
  Menu,
  MessageSquare,
  Pencil,
  Plus,
  Trash2,
  Undo2,
  Wrench,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Conversation, MemoryMetrics, Operation, OperationDiff, ProjectOverview } from '@vibeforge/shared';
import { api, type OperationResult } from '../api';

interface Props {
  projectId: string;
  conversations: Conversation[];
  onOpenSession: (id: string) => void;
  onNewSession: () => void;
  /** Algo mudou que a barra lateral mostra (nome, entregas esperando). */
  onChanged: () => void;
  onRemoved: () => void;
  onOpenSidebar: () => void;
  onOpenTraces: () => void;
  /** Aviso de quando o projeto acabou de chegar (cópia, por exemplo). */
  welcome?: string | null;
}

const ORIGIN: Record<string, string> = {
  pasta: 'Pasta do seu computador',
  copia: 'Cópia guardada pelo VibeForge',
  github: 'Clonado do GitHub',
  novo: 'Criado no VibeForge',
};

/** "há 5 min", "ontem", "3 de dez.": o bastante para saber quando foi. */
export function when(ts: number): string {
  const diff = Date.now() - ts;
  const min = Math.round(diff / 60_000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `há ${hours} h`;
  if (hours < 48) return 'ontem';
  return new Date(ts).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });
}

export function ProjectView(props: Props) {
  const { projectId } = props;
  const [overview, setOverview] = useState<ProjectOverview | null>(null);
  const [operations, setOperations] = useState<Operation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onChangedRef = useRef(props.onChanged);
  onChangedRef.current = props.onChanged;

  const load = useCallback(async () => {
    try {
      const [o, ops] = await Promise.all([api.getProject(projectId), api.listOperations(projectId)]);
      setOverview(o);
      setOperations(ops);
      setError(null);
      // Conferir o histórico pode achar entregas novas (branches antigas): a barra lateral acompanha.
      onChangedRef.current();
    } catch (e) {
      setError((e as Error).message);
    }
  }, [projectId]);

  useEffect(() => {
    setOverview(null);
    setOperations(null);
    void load();
  }, [load]);

  const changed = (next: ProjectOverview) => {
    setOverview(next);
    props.onChanged();
  };

  const sessions = props.conversations.filter((c) => c.projectId === projectId);

  return (
    <main className="relative flex min-w-0 flex-1 flex-col overflow-y-auto bg-ink-950">
      <div className="px-4 pt-3 md:hidden">
        <button onClick={props.onOpenSidebar} className="rounded-lg p-1.5 text-ink-300 hover:bg-ink-800" aria-label="Abrir projetos">
          <Menu size={20} />
        </button>
      </div>
      {error && !overview && (
        <p role="alert" className="mx-auto mt-16 max-w-md text-center text-sm text-red-300">
          {error}
        </p>
      )}
      {!overview && !error && <p className="mx-auto mt-16 text-sm text-ink-400">Abrindo o projeto…</p>}
      {overview && (
        <div className="mx-auto w-full max-w-6xl px-4 pt-4 pb-16 md:px-8 md:pt-8">
          <Header overview={overview} onChanged={changed} onNewSession={props.onNewSession} onRemoved={props.onRemoved} onOpenTraces={props.onOpenTraces} />
          {props.welcome && (
            <p role="status" className="mt-4 rounded-xl border border-emerald-400/20 bg-emerald-400/5 px-4 py-2.5 text-sm text-emerald-200">
              {props.welcome}
            </p>
          )}
          <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="min-w-0 space-y-10">
              <Deliveries
                projectId={projectId}
                operations={operations}
                onResult={(r) => {
                  setOperations((list) => list?.map((o) => (o.id === r.operation.id ? r.operation : o)) ?? list);
                  changed(r.overview);
                }}
              />
              <Sessions sessions={sessions} onOpen={props.onOpenSession} onNew={props.onNewSession} />
            </div>
            <aside className="space-y-6">
              {overview.status.error ? (
                <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200">
                  {overview.status.error}
                </p>
              ) : (
                <>
                  <CheckPanel key={overview.project.id} overview={overview} onChanged={changed} />
                  <AutoApplyPanel overview={overview} onChanged={changed} />
                  <MemoryPanel overview={overview} onChanged={changed} onOperations={() => void load()} />
                </>
              )}
            </aside>
          </div>
        </div>
      )}
    </main>
  );
}

function Header({
  overview,
  onChanged,
  onNewSession,
  onRemoved,
  onOpenTraces,
}: {
  overview: ProjectOverview;
  onChanged: (o: ProjectOverview) => void;
  onNewSession: () => void;
  onRemoved: () => void;
  onOpenTraces: () => void;
}) {
  const { project, status } = overview;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(project.name);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setName(project.name), [project.name]);

  const rename = async () => {
    const next = name.trim();
    setEditing(false);
    if (!next || next === project.name) return setName(project.name);
    try {
      onChanged(await api.updateProject(project.id, { name: next }));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async () => {
    try {
      await api.deleteProject(project.id);
      onRemoved();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <header>
      <p className="text-sm text-ink-400">{ORIGIN[project.origin] ?? 'Projeto'}</p>
      <div className="mt-1 flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          {editing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void rename();
              }}
            >
              <label htmlFor="rename" className="sr-only">
                Nome do projeto
              </label>
              <input
                id="rename"
                value={name}
                autoFocus
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => void rename()}
                onKeyDown={(e) => e.key === 'Escape' && (setName(project.name), setEditing(false))}
                className="font-display w-full rounded-lg border border-ink-700 bg-ink-900 px-2 py-1 text-3xl font-bold focus:border-forge-500/60 focus:outline-none"
              />
            </form>
          ) : (
            <h1 className="font-display flex items-center gap-2 text-3xl leading-tight font-bold tracking-tight md:text-[40px]">
              <span className="truncate">{project.name}</span>
              <button
                onClick={() => setEditing(true)}
                className="shrink-0 rounded-lg p-1.5 text-ink-600 transition hover:bg-ink-850 hover:text-ink-300"
                aria-label="Renomear projeto"
              >
                <Pencil size={16} />
              </button>
            </h1>
          )}
          <p className="mt-1 truncate font-mono text-xs text-steel-400" title={project.path}>
            {project.path}
          </p>
          {!status.error && (
            <p className="mt-2 text-sm text-ink-300">
              Na branch <code className="font-mono text-[13px] text-steel-300">{status.branch}</code>
              {status.uncommitted > 0
                ? `, com ${status.uncommitted} ${status.uncommitted === 1 ? 'arquivo mexido' : 'arquivos mexidos'} ainda sem commit.`
                : ', tudo salvo no git.'}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            onClick={() => void api.openFolder(project.id).catch((e: Error) => setError(e.message))}
            className="inline-flex items-center gap-2 rounded-xl border border-ink-700 px-3.5 py-2 text-sm text-ink-300 transition hover:border-ink-600 hover:text-ink-100"
          >
            <FolderOpen size={15} />
            Abrir pasta
          </button>
          <button
            onClick={onNewSession}
            className="forge-gradient inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-ink-950 transition hover:brightness-110"
          >
            <Plus size={16} strokeWidth={2.4} />
            Nova sessão
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {error}
        </p>
      )}
      <div className="mt-3 text-xs text-ink-400">
        {confirmRemove ? (
          <span className="inline-flex flex-wrap items-center gap-2">
            Tirar do VibeForge? A pasta e as branches ficam no seu computador; as sessões viram conversas soltas.
            <button onClick={() => void remove()} className="rounded-lg border border-red-400/40 px-2 py-0.5 text-red-200 hover:bg-red-400/10">
              Tirar
            </button>
            <button onClick={() => setConfirmRemove(false)} className="rounded-lg px-2 py-0.5 text-ink-300 hover:text-ink-100">
              Cancelar
            </button>
          </span>
        ) : (
          <span className="inline-flex gap-4">
            <button onClick={onOpenTraces} className="hover:text-ink-300">
              Rastros deste projeto
            </button>
            <button onClick={() => setConfirmRemove(true)} className="hover:text-ink-300">
              Tirar projeto do VibeForge
            </button>
          </span>
        )}
      </div>
    </header>
  );
}

function Sessions({ sessions, onOpen, onNew }: { sessions: Conversation[]; onOpen: (id: string) => void; onNew: () => void }) {
  return (
    <section aria-labelledby="sessions-title">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="sessions-title" className="font-display text-xl font-semibold">
          Sessões
        </h2>
        <span className="text-sm text-ink-400">{sessions.length === 0 ? 'nenhuma ainda' : `${sessions.length}`}</span>
      </div>
      {sessions.length === 0 ? (
        <button
          onClick={onNew}
          className="mt-3 w-full rounded-xl border border-dashed border-ink-700 px-4 py-6 text-sm text-ink-400 transition hover:border-forge-500/50 hover:text-ink-100"
        >
          Comece uma sessão: o Claude já entra lendo este projeto.
        </button>
      ) : (
        <ul className="mt-3 divide-y divide-ink-800 rounded-xl border border-ink-800">
          {sessions.map((s) => (
            <li key={s.id}>
              <button onClick={() => onOpen(s.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-ink-900">
                <MessageSquare size={15} className="shrink-0 text-ink-600" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-sm text-ink-100">{s.title}</span>
                <span className="shrink-0 text-xs text-ink-400">{when(s.updatedAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const KIND: Record<Operation['kind'], string> = {
  entrega: 'Trabalho da equipe',
  memoria: 'Memória do projeto',
  antiga: 'Branch antiga do VibeForge',
};

const STATUS: Record<Operation['status'], { label: string; className: string }> = {
  aguardando: { label: 'Esperando você', className: 'border-forge-500/40 bg-forge-500/10 text-forge-300' },
  aplicada: { label: 'Aplicada', className: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' },
  desfeita: { label: 'Desfeita', className: 'border-ink-700 bg-ink-850 text-ink-300' },
  descartada: { label: 'Descartada', className: 'border-ink-800 bg-transparent text-ink-400' },
};

function Deliveries({
  projectId,
  operations,
  onResult,
}: {
  projectId: string;
  operations: Operation[] | null;
  onResult: (r: OperationResult) => void;
}) {
  const waiting = operations?.filter((o) => o.status === 'aguardando') ?? [];
  const past = operations?.filter((o) => o.status !== 'aguardando') ?? [];
  return (
    <section aria-labelledby="deliveries-title">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="deliveries-title" className="font-display text-xl font-semibold">
          Entregas
        </h2>
        {waiting.length > 0 && (
          <span className="text-sm text-forge-300">
            {waiting.length} esperando você
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-ink-400">
        A equipe entrega cada trabalho numa branch separada. Nada entra no seu projeto até você aplicar, e dá para desfazer depois.
      </p>
      {operations === null ? (
        <p className="mt-4 text-sm text-ink-400">Conferindo as branches…</p>
      ) : operations.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-ink-700 px-4 py-6 text-center text-sm text-ink-400">
          Nada entregue ainda. Quando a equipe dividir um trabalho numa sessão, a entrega aparece aqui.
        </p>
      ) : (
        <>
          {waiting.length > 0 && (
            <ul className="mt-4 space-y-3">
              {waiting.map((op) => (
                <OperationItem key={op.id} projectId={projectId} op={op} onResult={onResult} />
              ))}
            </ul>
          )}
          {past.length > 0 && (
            <>
              <h3 className="mt-8 text-sm font-medium text-ink-300">Histórico</h3>
              <ul className="mt-3 space-y-3">
                {past.map((op) => (
                  <OperationItem key={op.id} projectId={projectId} op={op} onResult={onResult} />
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}

function OperationItem({ projectId, op, onResult }: { projectId: string; op: Operation; onResult: (r: OperationResult) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'apply' | 'undo' | 'discard' | 'fix' | null>(null);
  const [confirm, setConfirm] = useState<'undo' | 'discard' | null>(null);
  const [fixing, setFixing] = useState(false);
  const [fixNote, setFixNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const status = STATUS[op.status];
  const facts = [
    KIND[op.kind],
    `${op.files} ${op.files === 1 ? 'arquivo' : 'arquivos'}`,
    op.check === 'passou' ? 'verificação passou' : op.check === 'falhou' ? 'verificação falhou' : null,
    op.smartCalls > 0 ? `${op.smartCalls} ${op.smartCalls === 1 ? 'chamada' : 'chamadas'} do Claude` : null,
    when(op.createdAt),
  ].filter(Boolean);

  const act = async (kind: 'apply' | 'undo' | 'discard' | 'fix') => {
    setBusy(kind);
    setError(null);
    setConfirm(null);
    try {
      if (kind === 'fix') {
        onResult(await api.fixOperation(projectId, op.id, fixNote.trim() || undefined));
        setFixing(false);
        setFixNote('');
        return;
      }
      const run = kind === 'apply' ? api.applyOperation : kind === 'undo' ? api.undoOperation : api.discardOperation;
      onResult(await run(projectId, op.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const quiet = op.status === 'descartada' || op.status === 'desfeita';

  return (
    <li className={`rounded-2xl border p-4 ${op.status === 'aguardando' ? 'border-ink-700 bg-ink-900' : 'border-ink-800'}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className={`text-[15px] leading-snug ${quiet ? 'text-ink-300' : 'text-ink-100'}`}>{op.title}</p>
          <p className="mt-1 text-xs text-ink-400">{facts.join(', ')}</p>
          {op.note && <p className="mt-1 text-xs text-ink-400">{op.note}</p>}
        </div>
        <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs ${status.className}`}>{status.label}</span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {op.status !== 'descartada' && (
          <button
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-ink-300 transition hover:bg-ink-850 hover:text-ink-100"
          >
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            Ver mudanças
          </button>
        )}
        {op.status === 'aguardando' && (
          <>
            <button
              onClick={() => void act('apply')}
              disabled={busy !== null}
              className="forge-gradient inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-ink-950 transition hover:brightness-110 disabled:opacity-50"
            >
              <GitMerge size={14} />
              {busy === 'apply' ? 'Aplicando…' : 'Aplicar no projeto'}
            </button>
            <button
              onClick={() => setFixing(!fixing)}
              aria-expanded={fixing}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-ink-300 transition hover:bg-ink-850 hover:text-ink-100 disabled:opacity-50"
            >
              <Wrench size={14} />
              Consertar
            </button>
            {confirm === 'discard' ? (
              <span className="inline-flex items-center gap-1.5 text-sm text-ink-300">
                Apagar a branch?
                <button onClick={() => void act('discard')} className="rounded-lg border border-red-400/40 px-2 py-1 text-red-200 hover:bg-red-400/10">
                  Descartar
                </button>
                <button onClick={() => setConfirm(null)} className="rounded-lg p-1 text-ink-400 hover:text-ink-100" aria-label="Cancelar">
                  <X size={14} />
                </button>
              </span>
            ) : (
              <button
                onClick={() => setConfirm('discard')}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-ink-400 transition hover:bg-ink-850 hover:text-ink-100 disabled:opacity-50"
              >
                <Trash2 size={14} />
                Descartar
              </button>
            )}
          </>
        )}
        {op.status === 'aplicada' && op.target && (
          confirm === 'undo' ? (
            <span className="inline-flex items-center gap-1.5 text-sm text-ink-300">
              Desfazer com um commit novo?
              <button onClick={() => void act('undo')} className="rounded-lg border border-forge-500/40 px-2 py-1 text-forge-300 hover:bg-forge-500/10">
                Desfazer
              </button>
              <button onClick={() => setConfirm(null)} className="rounded-lg p-1 text-ink-400 hover:text-ink-100" aria-label="Cancelar">
                <X size={14} />
              </button>
            </span>
          ) : (
            <button
              onClick={() => setConfirm('undo')}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-ink-400 transition hover:bg-ink-850 hover:text-ink-100 disabled:opacity-50"
            >
              <Undo2 size={14} />
              {busy === 'undo' ? 'Desfazendo…' : 'Desfazer'}
            </button>
          )
        )}
        {op.branch && op.status === 'aguardando' && <code className="ml-auto truncate font-mono text-xs text-ink-600">{op.branch}</code>}
      </div>

      {fixing && op.status === 'aguardando' && (
        <form
          className="mt-3 border-t border-ink-800 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            void act('fix');
          }}
        >
          <label htmlFor={`fix-${op.id}`} className="text-sm text-ink-300">
            O que está errado? (opcional: sem nada, o Claude confere a entrega e a verificação)
          </label>
          <textarea
            id={`fix-${op.id}`}
            value={fixNote}
            onChange={(e) => setFixNote(e.target.value)}
            rows={2}
            maxLength={2000}
            placeholder="Ex.: o selo da sequência não aparece no celular"
            className="mt-2 w-full resize-y rounded-xl border border-ink-700 bg-ink-950 px-3 py-2 text-sm placeholder:text-ink-600 focus:border-forge-500/60 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy !== null}
            className="mt-2 rounded-lg border border-forge-500/50 px-3 py-1.5 text-sm text-forge-300 transition hover:bg-forge-500/10 disabled:opacity-50"
          >
            {busy === 'fix' ? 'O Claude está consertando…' : 'Pedir conserto'}
          </button>
          <p className="mt-1.5 text-xs text-ink-400">O conserto entra como mais um commit nesta entrega. Nada muda no seu projeto até você aplicar.</p>
        </form>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">
          {error}
        </p>
      )}
      {open && <DiffView key={op.updatedAt} projectId={projectId} opId={op.id} />}
    </li>
  );
}

function DiffView({ projectId, opId }: { projectId: string; opId: string }) {
  const [diff, setDiff] = useState<OperationDiff | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .operationDiff(projectId, opId)
      .then((d) => alive && setDiff(d))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [projectId, opId]);

  if (error) return <p className="mt-3 text-sm text-red-300">{error}</p>;
  if (!diff) return <p className="mt-3 text-sm text-ink-400">Abrindo as mudanças…</p>;
  const added = diff.files.reduce((n, f) => n + f.added, 0);
  const removed = diff.files.reduce((n, f) => n + f.removed, 0);

  return (
    <div className="mt-3 border-t border-ink-800 pt-3">
      <p className="text-xs text-ink-400">
        {diff.totalFiles} {diff.totalFiles === 1 ? 'arquivo' : 'arquivos'},{' '}
        <span className="text-emerald-300">+{added.toLocaleString('pt-BR')}</span>{' '}
        <span className="text-red-300">−{removed.toLocaleString('pt-BR')}</span> linhas
        {diff.truncated && '. Arquivos grandes aparecem cortados.'}
      </p>
      <ul className="mt-2 space-y-1.5">
        {diff.files.map((file) => (
          <li key={file.path}>
            <details className="group rounded-lg border border-ink-800">
              <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm marker:content-none">
                <ChevronRight size={13} className="shrink-0 text-ink-600 transition group-open:rotate-90" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-100">{file.path}</span>
                <span className="shrink-0 text-xs text-ink-400">{file.status}</span>
                {!file.binary && (
                  <span className="shrink-0 font-mono text-xs">
                    <span className="text-emerald-300">+{file.added}</span> <span className="text-red-300">−{file.removed}</span>
                  </span>
                )}
              </summary>
              {file.binary ? (
                <p className="border-t border-ink-800 px-3 py-2 text-xs text-ink-400">Arquivo binário: sem prévia.</p>
              ) : file.patch ? (
                <pre className="max-h-96 overflow-auto border-t border-ink-800 px-3 py-2 font-mono text-xs leading-relaxed">
                  {file.patch.split('\n').map((line, i) => (
                    <span
                      key={i}
                      className={`block ${
                        line.startsWith('+') ? 'bg-emerald-400/5 text-emerald-200' : line.startsWith('-') ? 'bg-red-400/5 text-red-200' : line.startsWith('@@') ? 'text-steel-400' : 'text-ink-300'
                      }`}
                    >
                      {line || ' '}
                    </span>
                  ))}
                  {file.truncated && <span className="block text-ink-400">[…cortado]</span>}
                </pre>
              ) : (
                <p className="border-t border-ink-800 px-3 py-2 text-xs text-ink-400">Prévia só dos primeiros arquivos.</p>
              )}
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * A memória do projeto: quanto tem, o que espera a próxima entrega e se ela está
 * economizando de verdade (respostas do Inteligente com e sem memória).
 */
function MemoryPanel({
  overview,
  onChanged,
  onOperations,
}: {
  overview: ProjectOverview;
  onChanged: (o: ProjectOverview) => void;
  onOperations: () => void;
}) {
  const id = overview.project.id;
  const memory = overview.status.memory;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [metrics, setMetrics] = useState<MemoryMetrics | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .getMetrics(id)
      .then((m) => alive && setMetrics(m))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [id]);

  const run = async (action: (id: string) => ReturnType<typeof api.saveMemory>) => {
    setBusy(true);
    setNote(null);
    try {
      const result = await action(id);
      onChanged(result.overview);
      setNote({ kind: 'ok', text: result.message });
      if (result.branch) onOperations();
    } catch (e) {
      setNote({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const total = (metrics?.withMemory.responses ?? 0) + (metrics?.withoutMemory.responses ?? 0);
  const cell = (n: number, show: (n: number) => string, responses: number) => (responses === 0 ? '—' : show(n));
  const rows: Array<[string, (g: MemoryMetrics['withMemory']) => string]> = [
    ['Respostas do Inteligente', (g) => String(g.responses)],
    ['Arquivos lidos por resposta', (g) => cell(g.avgProjectReads, (n) => n.toLocaleString('pt-BR'), g.responses)],
    ['Refeitas com “Gerar de novo”', (g) => cell(g.regenerateRate, (n) => `${Math.round(n * 100)}%`, g.responses)],
  ];

  return (
    <section className="rounded-2xl border border-ink-800 p-4" aria-labelledby="memory-title">
      <h2 id="memory-title" className="flex items-center gap-2 font-medium text-ink-100">
        Memória
        <span className="rounded-full bg-ink-800 px-2 py-0.5 text-xs text-ink-300">
          {memory && memory.entries > 0 ? `${memory.entries} ${memory.entries === 1 ? 'anotação' : 'anotações'}` : 'vazia'}
        </span>
      </h2>
      <p className="mt-1 text-sm text-ink-400">
        Fica em <code className="font-mono text-xs text-steel-300">.vibeforge/memoria.md</code>, dentro do projeto. Diga “lembra que…” ou
        “esquece…” numa sessão.
      </p>

      {memory && memory.pending > 0 && (
        <div className="mt-3 border-t border-ink-800 pt-3">
          <p className="text-sm text-ink-300">
            {memory.pending} {memory.pending === 1 ? 'pedido seu espera' : 'pedidos seus esperam'} a próxima entrega. Já valem nas respostas.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(api.saveMemory)}
            className="mt-2 rounded-xl border border-forge-500/50 px-3.5 py-2 text-sm text-forge-300 transition hover:bg-forge-500/10 disabled:opacity-50"
          >
            Salvar memória agora
          </button>
        </div>
      )}
      {memory && memory.mapFolders > 0 && (
        <div className="mt-3 border-t border-ink-800 pt-3">
          <p className="text-sm text-ink-300">
            Mapa: {memory.mapDescribed} de {memory.mapFolders} {memory.mapFolders === 1 ? 'pasta descrita' : 'pastas descritas'}.
          </p>
          <p className="text-xs text-ink-400">As funções vêm do código; a frase de cada pasta é escrita por uma IA grátis.</p>
          {memory.mapDescribed < memory.mapFolders && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(api.buildMap)}
              className="mt-2 rounded-xl border border-forge-500/50 px-3.5 py-2 text-sm text-forge-300 transition hover:bg-forge-500/10 disabled:opacity-50"
            >
              {busy ? 'Montando…' : 'Montar mapa'}
            </button>
          )}
        </div>
      )}
      {memory && memory.mapFolders === 0 && (
        <p className="mt-3 border-t border-ink-800 pt-3 text-xs text-ink-400">
          Nenhum arquivo de código encontrado, então não há mapa. Pastas só com programas já compilados (como .dll) não têm o que ler.
        </p>
      )}
      {note && (
        <p role="status" className={`mt-2 text-sm ${note.kind === 'ok' ? 'text-emerald-300' : 'text-red-300'}`}>
          {note.kind === 'ok' && <CheckCircle2 size={13} className="mr-1 inline" aria-hidden="true" />}
          {note.text}
        </p>
      )}

      {metrics && total > 0 && (
        <div className="mt-4 border-t border-ink-800 pt-3">
          <p className="text-sm text-ink-100">Está economizando?</p>
          <p className="text-xs text-ink-400">Neste projeto, nos últimos 30 dias.</p>
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-400">
                <th className="py-1 pr-2 font-normal">Medida</th>
                <th className="py-1 pr-2 text-right font-normal">Com memória</th>
                <th className="py-1 text-right font-normal">Sem</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, value]) => (
                <tr key={label} className="border-t border-ink-800">
                  <td className="py-1.5 pr-2 text-xs text-ink-300">{label}</td>
                  <td className="py-1.5 pr-2 text-right font-mono text-xs text-ink-100">{value(metrics.withMemory)}</td>
                  <td className="py-1.5 text-right font-mono text-xs text-ink-100">{value(metrics.withoutMemory)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/**
 * O comando que confere o trabalho da equipe antes da revisão. Desligado até o
 * usuário ligar: ele executa no computador o código que as IAs escreveram.
 */
function CheckPanel({ overview, onChanged }: { overview: ProjectOverview; onChanged: (o: ProjectOverview) => void }) {
  const { project, status } = overview;
  const [command, setCommand] = useState(project.checkCommand ?? status.suggestedCheck ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = Boolean(project.checkCommand);
  const auto = !on && project.autoCheck ? status.autoCheckCommand : null;

  const save = async (value: string) => {
    setBusy(true);
    setError(null);
    try {
      onChanged(await api.updateProject(project.id, { checkCommand: value }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const setAuto = async (value: boolean) => {
    setBusy(true);
    setError(null);
    try {
      onChanged(await api.updateProject(project.id, { autoCheck: value }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-ink-800 p-4" aria-labelledby="check-title">
      <h2 id="check-title" className="flex items-center gap-2 font-medium text-ink-100">
        Verificação antes da revisão
        <span className={`rounded-full px-2 py-0.5 text-xs ${on || auto ? 'bg-emerald-400/10 text-emerald-300' : 'bg-ink-800 text-ink-400'}`}>
          {on ? 'ligada' : auto ? 'automática' : 'desligada'}
        </span>
      </h2>
      {auto && (
        <p className="mt-1 text-sm text-ink-300">
          Sem um comando seu, o VibeForge roda sozinho <code className="font-mono text-xs text-steel-300">{auto}</code>: só confere os tipos, sem
          executar o código do projeto.{' '}
          <button onClick={() => void setAuto(false)} disabled={busy} className="text-ink-400 underline-offset-2 hover:text-ink-100 hover:underline">
            Não rodar sozinho
          </button>
        </p>
      )}
      {!on && !project.autoCheck && (
        <p className="mt-1 text-sm text-ink-400">
          A checagem automática de tipos está desligada.{' '}
          <button onClick={() => void setAuto(true)} disabled={busy} className="text-forge-300 underline-offset-2 hover:underline">
            Voltar a rodar sozinha
          </button>
        </p>
      )}
      <p className="mt-1 text-sm text-ink-400">
        Roda na cópia do projeto depois que a equipe escreve. Se falhar, as IAs grátis e depois o GPT tentam consertar antes do Claude. Um
        comando seu (como testes) executa no seu computador o código que as IAs escreveram: use só em projetos em que você confia.
      </p>
      <form
        className="mt-3 space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save(command.trim());
        }}
      >
        <label htmlFor="check-command" className="sr-only">
          Comando de verificação
        </label>
        <input
          id="check-command"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder="pnpm test"
          spellCheck={false}
          className="w-full rounded-xl border border-ink-700 bg-ink-950 px-3 py-2 font-mono text-sm placeholder:text-ink-600 focus:border-forge-500/60 focus:outline-none"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={busy || !command.trim() || command.trim() === project.checkCommand}
            className="rounded-xl border border-forge-500/50 px-3.5 py-2 text-sm text-forge-300 transition hover:bg-forge-500/10 disabled:opacity-50"
          >
            {on ? 'Salvar comando' : 'Ligar verificação'}
          </button>
          {on && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void save('')}
              className="rounded-xl border border-ink-700 px-3.5 py-2 text-sm text-ink-300 transition hover:border-ink-600 hover:text-ink-100 disabled:opacity-50"
            >
              Desligar
            </button>
          )}
        </div>
      </form>
      {!on && status.suggestedCheck && command === status.suggestedCheck && (
        <p className="mt-2 text-xs text-ink-400">Sugestão a partir do seu projeto. Confira antes de ligar.</p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}

/** Entrega que passa em tudo entra sozinha na branch. Desligado até a pessoa ligar; Desfazer continua valendo. */
function AutoApplyPanel({ overview, onChanged }: { overview: ProjectOverview; onChanged: (o: ProjectOverview) => void }) {
  const { project, status } = overview;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasCheck = Boolean(project.checkCommand || (project.autoCheck && status.autoCheckCommand));

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      onChanged(await api.updateProject(project.id, { autoApply: !project.autoApply }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-ink-800 p-4" aria-labelledby="auto-apply-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="auto-apply-title" className="font-medium text-ink-100">
          Aplicar sozinho
        </h2>
        <button
          role="switch"
          aria-checked={project.autoApply}
          aria-labelledby="auto-apply-title"
          onClick={() => void toggle()}
          disabled={busy}
          className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-50 ${project.autoApply ? 'bg-forge-500' : 'bg-ink-700'}`}
        >
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-ink-100 transition-all ${project.autoApply ? 'left-[22px]' : 'left-0.5'}`} />
        </button>
      </div>
      <p className="mt-1 text-sm text-ink-400">
        A entrega entra na sua branch sem esperar o seu clique, mas só quando a verificação passou e nenhum arquivo foi recusado. Dá para
        desfazer em Entregas.
      </p>
      {project.autoApply && !hasCheck && (
        <p className="mt-2 text-xs text-amber-300">Sem verificação neste projeto, nada é aplicado sozinho. Ligue a verificação acima.</p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}
