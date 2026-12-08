import { Brain, Palette, Zap } from 'lucide-react';
import { PROVIDER_INFO, TIER_LABEL, type ProviderId, type Tier } from '@vibeforge/shared';

/** Etiqueta discreta mostrando qual nível respondeu e por quê. */
export function TierBadge({
  tier,
  provider,
  reason,
  live = false,
}: {
  tier: Tier;
  provider: ProviderId | null;
  reason: string | null;
  live?: boolean;
}) {
  const Icon = { fast: Zap, smart: Brain, frontend: Palette }[tier];
  const color = {
    fast: 'border-forge-500/30 bg-forge-500/10 text-forge-300',
    smart: 'border-violet-400/30 bg-violet-400/10 text-violet-200',
    frontend: 'border-sky-400/30 bg-sky-400/10 text-sky-200',
  }[tier];
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${color}`}
      title={reason ? `Motivo: ${reason}` : undefined}
    >
      <Icon size={12} className={live ? 'animate-pulse' : ''} aria-hidden="true" />
      <span className="font-medium">{TIER_LABEL[tier]}</span>
      {provider && <span className="opacity-75">{PROVIDER_INFO[provider].label}</span>}
      {reason && <span className="hidden truncate border-l border-current/25 pl-1.5 opacity-60 sm:inline">{reason}</span>}
    </span>
  );
}
