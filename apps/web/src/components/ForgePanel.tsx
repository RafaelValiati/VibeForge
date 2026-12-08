import { Brain, Palette, X, Zap } from 'lucide-react';
import { PROVIDER_INFO, TIER_LABEL, type ChatMessage, type ProviderId, type SettingsSnapshot, type Tier } from '@vibeforge/shared';
import type { StreamingState } from '../App';
import { MalhoAtAnvil } from './Malho';

interface Props {
  messages: ChatMessage[];
  streaming: StreamingState | null;
  settings: SettingsSnapshot;
  /** Gaveta sobre o chat (telas estreitas) ou coluna fixa (telas largas). */
  overlay: boolean;
  onClose: () => void;
}

const TIER_ICON: Record<Tier, typeof Zap> = { fast: Zap, smart: Brain, frontend: Palette };
const TIER_COLOR: Record<Tier, string> = { fast: 'text-forge-400', smart: 'text-violet-300', frontend: 'text-sky-300' };

/** Itens da última lista numerada que a IA propôs (o "plano" mais recente da conversa). */
export function latestPlan(messages: ChatMessage[]): string[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'assistant') continue;
    const items = [...m.content.matchAll(/^\s{0,3}\d+[.)]\s+(.+)$/gm)].map((match) =>
      match[1]!
        .replace(/\*\*|__|`/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .trim(),
    );
    if (items.length >= 2) return items.slice(0, 8);
  }
  return [];
}

export function ForgePanel({ messages, streaming, settings, overlay, onClose }: Props) {
  const answers = messages.filter((m) => m.role === 'assistant' && m.tier && m.provider);
  const byTier = (tier: Tier) => answers.filter((m) => m.tier === tier);
  const free = answers.filter((m) => m.provider && !PROVIDER_INFO[m.provider].paid).length;
  const plan = latestPlan(messages);
  const route = streaming?.route ?? null;
  const tiers: Tier[] = ['fast', 'smart', ...(settings.routing.frontend || byTier('frontend').length ? (['frontend'] as Tier[]) : [])];

  const providersOf = (tier: Tier) => {
    const used = [...new Set(byTier(tier).map((m) => m.provider as ProviderId))];
    const configured = settings.routing[tier];
    const names = (used.length ? used : configured ? [configured] : []).map((id) => PROVIDER_INFO[id].label);
    return names.join(', ') || 'não configurado';
  };

  const panel = (
    <aside
      aria-label="Na bigorna: o que está acontecendo no projeto"
      className={`flex h-full w-80 shrink-0 flex-col overflow-y-auto border-l border-ink-800 bg-ink-900 ${
        overlay ? 'fixed inset-y-0 right-0 z-40 shadow-2xl shadow-black/60' : ''
      }`}
    >
      <div className="flex items-center justify-between px-5 pt-4 pb-2">
        <h2 className="font-display text-[17px] font-semibold">Na bigorna</h2>
        <button onClick={onClose} className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-800 hover:text-ink-100" aria-label="Fechar painel">
          <X size={16} />
        </button>
      </div>

      {/* Agora */}
      <section className="forge-floor mx-4 rounded-2xl bg-ink-850 px-3.5 pt-1 pb-3.5" aria-live="polite">
        <MalhoAtAnvil working={Boolean(streaming)} className="mx-auto h-auto w-44" />
        <p className="text-center text-sm leading-snug">
          {route ? (
            <>
              Martelando com <strong className="font-semibold text-ink-100">{PROVIDER_INFO[route.provider].label}</strong>
              <span className="block text-xs text-ink-400">{route.reason}</span>
            </>
          ) : streaming ? (
            'Escolhendo quem vai responder...'
          ) : (
            <span className="text-ink-300">Esperando a sua próxima ideia.</span>
          )}
        </p>
      </section>

      {/* Quem trabalhou */}
      <section className="px-5 pt-6" aria-labelledby="panel-team">
        <h3 id="panel-team" className="font-display text-sm text-ink-300">
          Quem trabalhou nesta conversa
        </h3>
        <ul className="mt-3 space-y-2">
          {tiers.map((tier) => {
            const Icon = TIER_ICON[tier];
            const active = route?.tier === tier;
            return (
              <li
                key={tier}
                className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 transition ${
                  active ? 'border-forge-500/60 bg-forge-500/10' : 'border-ink-800'
                }`}
              >
                <Icon size={16} className={TIER_COLOR[tier]} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-ink-100">{TIER_LABEL[tier]}</span>
                  <span className="block truncate text-xs text-ink-400">{providersOf(tier)}</span>
                </span>
                <span className="font-display text-lg font-semibold tabular-nums text-ink-100">{byTier(tier).length}</span>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Economia */}
      {answers.length > 0 && (
        <section className="px-5 pt-6" aria-labelledby="panel-savings">
          <h3 id="panel-savings" className="font-display text-sm text-ink-300">
            Quanto saiu de graça
          </h3>
          <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-ink-800" role="presentation">
            <div className="forge-gradient h-full rounded-full transition-all" style={{ width: `${(free / answers.length) * 100}%` }} />
          </div>
          <p className="mt-2 text-sm text-ink-300">
            {free} de {answers.length} {answers.length === 1 ? 'resposta saiu' : 'respostas saíram'} de IAs gratuitas.
          </p>
        </section>
      )}

      {/* Plano */}
      <section className="px-5 pt-6 pb-6" aria-labelledby="panel-plan">
        <h3 id="panel-plan" className="font-display text-sm text-ink-300">
          Plano na bigorna
        </h3>
        {plan.length > 0 ? (
          <ol className="mt-3 space-y-2">
            {plan.map((item, i) => (
              <li key={i} className="flex gap-3 text-sm text-ink-100">
                <span className="font-display flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-ink-800 text-xs font-semibold text-forge-400">
                  {i + 1}
                </span>
                <span className="pt-0.5 leading-snug">{item}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-2 text-sm text-ink-400">Quando o Malho propuser etapas, elas aparecem aqui para você acompanhar.</p>
        )}
      </section>
    </aside>
  );

  if (!overlay) return panel;
  return (
    <>
      <div className="fixed inset-0 z-30 bg-black/50" onClick={onClose} aria-hidden="true" />
      {panel}
    </>
  );
}
