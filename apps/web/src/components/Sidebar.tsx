import { Activity, Brain, ChevronRight, FolderGit2, FolderPlus, MessageSquare, Palette, Plus, Settings, X, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PROVIDER_INFO, type Conversation, type Project, type SettingsSnapshot } from '@vibeforge/shared';
import { Logo, Wordmark } from './Logo';

interface Props {
  projects: Project[];
  conversations: Conversation[];
  currentId: string | null;
  /** Projeto da tela aberta: a tela do projeto ou a sessão (nova ou existente) dentro dele. */
  activeProjectId: string | null;
  /** A tela do projeto está aberta (e não uma sessão). */
  projectPageOpen: boolean;
  settings: SettingsSnapshot;
  open: boolean;
  onClose: () => void;
  onSelect: (id: string) => void;
  onOpenProject: (id: string) => void;
  onNewSession: (projectId: string | null) => void;
  onNewProject: () => void;
  onOpenSettings: () => void;
  onOpenTraces: () => void;
  tracesOpen: boolean;
}

/** Sessões mostradas por projeto na barra; o resto fica na tela do projeto. */
const SHOWN = 6;

export function Sidebar(props: Props) {
  const { projects, conversations, currentId, activeProjectId, settings, open } = props;
  const { fast, smart, frontend } = settings.routing;
  const connected = Boolean(fast || smart || frontend);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(activeProjectId ? [activeProjectId] : []));
  const loose = conversations.filter((c) => !c.projectId || !projects.some((p) => p.id === c.projectId));

  // O projeto em que a pessoa está fica aberto na barra.
  useEffect(() => {
    if (activeProjectId) setExpanded((set) => (set.has(activeProjectId) ? set : new Set(set).add(activeProjectId)));
  }, [activeProjectId]);

  const toggle = (id: string) =>
    setExpanded((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const session = (c: Conversation) => {
    const selected = c.id === currentId;
    return (
      <li key={c.id}>
        <button
          onClick={() => props.onSelect(c.id)}
          aria-current={selected ? 'page' : undefined}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm transition ${
            selected ? 'bg-ink-800 text-ink-100' : 'text-ink-300 hover:bg-ink-850 hover:text-ink-100'
          }`}
        >
          <MessageSquare size={14} className={`shrink-0 ${selected ? 'text-forge-400' : 'text-ink-600'}`} aria-hidden="true" />
          <span className="truncate">{c.title}</span>
        </button>
      </li>
    );
  };

  return (
    <>
      {open && <div className="fixed inset-0 z-30 bg-black/60 md:hidden" onClick={props.onClose} aria-hidden="true" />}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-ink-800 bg-ink-900 transition-transform md:static md:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-label="Projetos e conversas"
      >
        <div className="flex items-center gap-3 px-5 pt-5 pb-4">
          <Logo />
          <Wordmark />
          <button
            className="ml-auto rounded-lg p-1.5 text-ink-400 hover:bg-ink-800 hover:text-ink-100 md:hidden"
            onClick={props.onClose}
            aria-label="Fechar menu"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-3">
          <button
            onClick={props.onNewProject}
            className="flex w-full items-center gap-2 rounded-xl border border-ink-700 bg-ink-850 px-3.5 py-2.5 text-sm font-medium text-ink-100 transition hover:border-forge-500/60 hover:bg-ink-800"
          >
            <FolderPlus size={15} className="text-forge-500" />
            Novo projeto
          </button>
        </div>

        <nav className="mt-4 flex-1 overflow-y-auto px-3 pb-3">
          <p className="font-display px-2 pb-1.5 text-[13px] text-ink-400">Projetos</p>
          {projects.length === 0 && (
            <p className="px-2 pb-3 text-xs leading-relaxed text-ink-400">
              Nenhum projeto ainda. Num projeto, o Claude lê o código e a equipe entrega o trabalho em branches.
            </p>
          )}
          <ul className="space-y-0.5">
            {projects.map((p) => {
              const isOpen = expanded.has(p.id);
              const sessions = conversations.filter((c) => c.projectId === p.id);
              const pageSelected = props.projectPageOpen && activeProjectId === p.id;
              return (
                <li key={p.id}>
                  <div
                    className={`group flex items-center rounded-lg transition ${pageSelected ? 'bg-ink-800' : 'hover:bg-ink-850'}`}
                  >
                    <button
                      onClick={() => toggle(p.id)}
                      aria-expanded={isOpen}
                      aria-label={isOpen ? `Recolher ${p.name}` : `Mostrar sessões de ${p.name}`}
                      className="rounded-lg p-1.5 text-ink-600 transition hover:text-ink-300"
                    >
                      <ChevronRight size={14} className={`transition ${isOpen ? 'rotate-90' : ''}`} />
                    </button>
                    <button
                      onClick={() => props.onOpenProject(p.id)}
                      aria-current={pageSelected ? 'page' : undefined}
                      className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pr-1 text-left text-sm"
                    >
                      <FolderGit2
                        size={15}
                        className={`shrink-0 ${activeProjectId === p.id ? 'text-forge-400' : 'text-ink-400'}`}
                        aria-hidden="true"
                      />
                      <span className={`truncate ${activeProjectId === p.id ? 'text-ink-100' : 'text-ink-300 group-hover:text-ink-100'}`}>
                        {p.name}
                      </span>
                      {p.waiting > 0 && (
                        <span
                          className="ml-auto shrink-0 rounded-full bg-forge-500/15 px-1.5 text-[11px] font-medium text-forge-300"
                          title={`${p.waiting} ${p.waiting === 1 ? 'entrega esperando' : 'entregas esperando'} você`}
                        >
                          {p.waiting}
                        </span>
                      )}
                    </button>
                    <button
                      onClick={() => props.onNewSession(p.id)}
                      aria-label={`Nova sessão em ${p.name}`}
                      title="Nova sessão"
                      className="rounded-lg p-1.5 text-ink-600 transition hover:text-forge-400 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
                    >
                      <Plus size={15} />
                    </button>
                  </div>
                  {isOpen && (
                    <ul className="mt-0.5 mb-1.5 ml-[18px] space-y-0.5 border-l border-ink-800 pl-2">
                      {sessions.length === 0 && (
                        <li>
                          <button
                            onClick={() => props.onNewSession(p.id)}
                            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs text-ink-400 transition hover:bg-ink-850 hover:text-ink-100"
                          >
                            Começar a primeira sessão
                          </button>
                        </li>
                      )}
                      {sessions.slice(0, SHOWN).map(session)}
                      {sessions.length > SHOWN && (
                        <li>
                          <button
                            onClick={() => props.onOpenProject(p.id)}
                            className="w-full rounded-lg px-2.5 py-1 text-left text-xs text-ink-400 transition hover:text-ink-100"
                          >
                            Ver todas as {sessions.length} sessões
                          </button>
                        </li>
                      )}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="mt-5 flex items-center justify-between px-2 pb-1.5">
            <p className="font-display text-[13px] text-ink-400">Conversas soltas</p>
            <button
              onClick={() => props.onNewSession(null)}
              aria-label="Nova conversa solta"
              title="Nova conversa, sem projeto"
              className="rounded-lg p-1 text-ink-600 transition hover:text-forge-400"
            >
              <Plus size={15} />
            </button>
          </div>
          {loose.length === 0 ? (
            <p className="px-2 text-xs text-ink-400">Para perguntas que não são de nenhum projeto.</p>
          ) : (
            <ul className="space-y-0.5">{loose.map(session)}</ul>
          )}
        </nav>

        <div className="border-t border-ink-800 p-3">
          <button
            onClick={props.onOpenTraces}
            aria-current={props.tracesOpen ? 'page' : undefined}
            className={`mb-1 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition ${
              props.tracesOpen ? 'bg-ink-800 text-ink-100' : 'text-ink-400 hover:bg-ink-850 hover:text-ink-100'
            }`}
          >
            <Activity size={15} className="shrink-0" aria-hidden="true" />
            Rastros
            <span className="ml-auto text-[11px] text-ink-600">desenvolvimento</span>
          </button>
          <button
            onClick={props.onOpenSettings}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition hover:bg-ink-850"
          >
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${connected ? 'bg-emerald-400 shadow-[0_0_10px] shadow-emerald-400/50' : 'bg-ink-600'}`}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1">
              {connected ? (
                <>
                  <span className="flex items-center gap-1.5 truncate text-ink-100">
                    <Zap size={12} className="shrink-0 text-forge-400" />
                    {fast ? PROVIDER_INFO[fast].label : <span className="text-ink-400">sem modelo rápido</span>}
                  </span>
                  <span className="flex items-center gap-1.5 truncate text-xs text-ink-300">
                    <Brain size={12} className="shrink-0 text-violet-300" />
                    {smart ? PROVIDER_INFO[smart].label : <span className="text-ink-400">sem modelo inteligente</span>}
                  </span>
                  {frontend && (
                    <span className="flex items-center gap-1.5 truncate text-xs text-ink-300">
                      <Palette size={12} className="shrink-0 text-sky-300" />
                      {PROVIDER_INFO[frontend].label}
                    </span>
                  )}
                </>
              ) : (
                <>
                  <span className="block truncate text-ink-100">Nenhuma IA conectada</span>
                  <span className="block truncate text-xs text-ink-400">Clique para conectar</span>
                </>
              )}
            </span>
            <Settings size={16} className="text-ink-400" />
          </button>
        </div>
      </aside>
    </>
  );
}
