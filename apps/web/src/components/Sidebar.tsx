import { Brain, MessageSquare, Palette, Plus, Settings, X, Zap } from 'lucide-react';
import { PROVIDER_INFO, type Conversation, type SettingsSnapshot } from '@vibeforge/shared';
import { Logo } from './Logo';

interface Props {
  conversations: Conversation[];
  currentId: string | null;
  settings: SettingsSnapshot;
  open: boolean;
  onClose: () => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onOpenSettings: () => void;
}

export function Sidebar(props: Props) {
  const { conversations, currentId, settings, open } = props;
  const { fast, smart, frontend } = settings.routing;
  const connected = Boolean(fast || smart || frontend);
  return (
    <>
      {open && (
        <div className="fixed inset-0 z-30 bg-black/60 md:hidden" onClick={props.onClose} aria-hidden="true" />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-ink-800 bg-ink-900 transition-transform md:static md:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-label="Conversas"
      >
        <div className="flex items-center gap-3 px-5 pt-5 pb-4">
          <Logo />
          <span className="text-[17px] font-semibold tracking-tight">
            Vibe<span className="forge-text">Forge</span>
          </span>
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
            onClick={props.onNew}
            className="flex w-full items-center gap-2 rounded-xl border border-ink-700 bg-ink-850 px-3.5 py-2.5 text-sm font-medium text-ink-100 transition hover:border-forge-500/60 hover:bg-ink-800"
          >
            <Plus size={16} className="text-forge-400" />
            Nova conversa
          </button>
        </div>

        <nav className="mt-4 flex-1 overflow-y-auto px-3 pb-3">
          {conversations.length > 0 && (
            <p className="px-2 pb-2 text-xs font-medium tracking-wide text-ink-400 uppercase">Projetos e ideias</p>
          )}
          <ul className="space-y-0.5">
            {conversations.map((c) => {
              const selected = c.id === currentId;
              return (
                <li key={c.id}>
                  <button
                    onClick={() => props.onSelect(c.id)}
                    aria-current={selected ? 'page' : undefined}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition ${
                      selected ? 'bg-ink-800 text-ink-100' : 'text-ink-300 hover:bg-ink-850 hover:text-ink-100'
                    }`}
                  >
                    <MessageSquare size={15} className={selected ? 'text-forge-400' : 'text-ink-600'} />
                    <span className="truncate">{c.title}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="border-t border-ink-800 p-3">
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
