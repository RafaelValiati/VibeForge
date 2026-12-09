import { useEffect, useRef, useState } from 'react';
import { Users } from 'lucide-react';
import type { LiveRole, TeamLive as TeamLiveView } from '@vibeforge/shared';
import { api } from '../api';

const ROLE: Record<LiveRole, string> = {
  rapido: 'Rápido',
  inteligente: 'Inteligente',
  interface: 'Interface',
  executor: 'Executando um pedaço',
  conserto: 'Consertando a verificação',
  memoria: 'Cuidando da memória',
};

const seconds = (from: number) => `${Math.max(0, Math.round((Date.now() - from) / 1000))}s`;

/**
 * O time agora: quem está no rodízio do Rápido, quem atende a próxima mensagem
 * simples e quem está trabalhando neste momento. Atualiza sozinho.
 */
export function TeamLive() {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<TeamLiveView | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .teamLive()
        .then((v) => alive && setView(v))
        .catch(() => undefined);
    void load();
    // Aberto: quase em tempo real. Fechado: só para o número no botão.
    const timer = setInterval(load, open ? 1_500 : 4_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const onClick = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  const active = view?.active ?? [];
  const working = (provider: string, role: LiveRole) => active.some((a) => a.provider === provider && a.role === role);

  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm transition ${
          open ? 'bg-ink-800 text-ink-100' : 'text-ink-400 hover:bg-ink-850 hover:text-ink-100'
        }`}
      >
        <Users size={16} className="text-forge-500" aria-hidden="true" />
        <span className="sr-only sm:not-sr-only">Equipe</span>
        {active.length > 0 && (
          <span className="rounded-full bg-forge-500/20 px-1.5 text-xs text-forge-300">
            {active.length}
            <span className="sr-only"> trabalhando</span>
          </span>
        )}
      </button>

      {open && view && (
        <div className="absolute right-0 z-30 mt-2 w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-ink-800 bg-ink-900 p-4 text-sm shadow-xl">
          <p className="font-medium text-ink-100">Rápido</p>
          <p className="mt-0.5 text-xs text-ink-400">
            {view.fastPool.some((f) => f.inRotation)
              ? 'As gratuitas se revezam a cada mensagem simples: os limites por minuto de cada uma somam.'
              : 'Uma IA só no Rápido. Conecte outra gratuita para elas se revezarem.'}
          </p>
          <ul className="mt-2 space-y-1.5">
            {view.fastPool.length === 0 && <li className="text-ink-400">Nenhuma IA no Rápido.</li>}
            {view.fastPool.map((f) => (
              <li key={f.provider} className="flex items-center gap-2">
                <Dot on={working(f.provider, 'rapido')} />
                <span className="shrink-0 whitespace-nowrap text-ink-100">{f.label}</span>
                <code className="min-w-0 truncate font-mono text-[11px] text-steel-400">{f.model}</code>
                {f.next && f.inRotation && (
                  <span className="ml-auto shrink-0 rounded-full bg-ink-800 px-2 py-0.5 text-xs text-ink-300">próxima da vez</span>
                )}
              </li>
            ))}
          </ul>

          <p className="mt-4 font-medium text-ink-100">Inteligente</p>
          {view.smart ? (
            <p className="mt-1.5 flex items-center gap-2">
              <Dot on={working(view.smart.provider, 'inteligente')} />
              <span className="text-ink-100">{view.smart.label}</span>
              <code className="truncate font-mono text-[11px] text-steel-400">{view.smart.model}</code>
            </p>
          ) : (
            <p className="mt-1 text-ink-400">Nenhum.</p>
          )}

          <p className="mt-4 font-medium text-ink-100">Trabalhando agora</p>
          {active.length === 0 ? (
            <p className="mt-1 text-ink-400">Ninguém. O time está esperando você.</p>
          ) : (
            <ul className="mt-1.5 space-y-2">
              {active.map((a) => (
                <li key={a.id} className="flex items-start gap-2">
                  <Dot on />
                  <span className="min-w-0 flex-1">
                    <span className="text-ink-100">{a.label}</span>
                    <span className="text-ink-400">, {ROLE[a.role].toLowerCase()}</span>
                    {a.what && <span className="block truncate text-xs text-ink-400">{a.what}</span>}
                  </span>
                  <span className="shrink-0 font-mono text-xs text-ink-400">{seconds(a.startedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function Dot({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`mt-0.5 h-2 w-2 shrink-0 rounded-full ${
        on ? 'bg-forge-400 shadow-[0_0_8px_var(--color-forge-500)] animate-pulse motion-reduce:animate-none' : 'border border-steel-600'
      }`}
    />
  );
}
