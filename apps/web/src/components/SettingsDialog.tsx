import { Brain, Check, ExternalLink, KeyRound, X, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ProviderId, ProviderStatus, RoutingSettings, SettingsSnapshot, Tier } from '@vibeforge/shared';
import { api } from '../api';

interface Props {
  settings: SettingsSnapshot;
  onClose: () => void;
  onSaved: (settings: SettingsSnapshot) => void;
}

export function SettingsDialog({ settings, onClose, onSaved }: Props) {
  const { providers, routing } = settings;
  const firstReady = providers.find((p) => p.ready);
  const [selected, setSelected] = useState<ProviderId | undefined>((firstReady ?? providers[0])?.id);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  const provider = providers.find((p) => p.id === selected);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => e.target === dialogRef.current && onClose()}
      className="m-auto max-h-[calc(100vh-2rem)] w-[min(680px,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-ink-700 bg-ink-900 p-0 text-ink-100 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm"
      aria-labelledby="settings-title"
    >
      <div className="flex items-center justify-between border-b border-ink-800 px-6 py-4">
        <div>
          <h2 id="settings-title" className="text-lg font-semibold">
            Suas IAs
          </h2>
          <p className="text-sm text-ink-400">Use as suas próprias contas. As chaves ficam no cofre de senhas do seu computador.</p>
        </div>
        <button onClick={onClose} className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-800 hover:text-ink-100" aria-label="Fechar">
          <X size={18} />
        </button>
      </div>

      <RoutingSection providers={providers} routing={routing} onSaved={onSaved} />

      <div className="grid gap-5 border-t border-ink-800 p-6 md:grid-cols-[190px_1fr]">
        <div role="tablist" aria-label="Provedores" className="flex flex-wrap gap-2 md:flex-col md:flex-nowrap">
          {providers.map((p) => (
            <button
              key={p.id}
              role="tab"
              aria-selected={p.id === selected}
              onClick={() => setSelected(p.id)}
              className={`flex flex-1 items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left text-sm transition md:flex-none ${
                p.id === selected
                  ? 'border-forge-500/60 bg-ink-800 text-ink-100'
                  : 'border-ink-800 text-ink-300 hover:border-ink-600 hover:text-ink-100'
              }`}
            >
              <span className="flex items-center gap-2">
                {p.label}
                {p.paid && (
                  <span className="rounded-md border border-forge-500/40 px-1.5 py-px text-[11px] text-forge-300">pago</span>
                )}
              </span>
              {p.ready && <Check size={15} className="shrink-0 text-emerald-400" aria-label="conectado" />}
            </button>
          ))}
        </div>
        {provider && <ProviderForm key={provider.id} provider={provider} onSaved={onSaved} />}
      </div>
    </dialog>
  );
}

function RoutingSection({
  providers,
  routing,
  onSaved,
}: {
  providers: ProviderStatus[];
  routing: RoutingSettings;
  onSaved: (settings: SettingsSnapshot) => void;
}) {
  const ready = providers.filter((p) => p.ready);
  const [error, setError] = useState<string | null>(null);

  const change = async (tier: Tier, value: string) => {
    setError(null);
    const next: RoutingSettings = { ...routing, [tier]: (value || null) as ProviderId | null };
    const other: Tier = tier === 'fast' ? 'smart' : 'fast';
    if (next[tier] && next[tier] === next[other]) next[other] = routing[tier];
    try {
      onSaved(await api.saveRouting(next));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <section className="px-6 pt-5 pb-6" aria-labelledby="routing-title">
      <h3 id="routing-title" className="font-medium">
        Como o VibeForge usa suas IAs
      </h3>
      <p className="mt-1 text-sm text-ink-400">
        Mensagens simples vão para o rápido. Planejamento, código e problemas difíceis vão direto para o inteligente. Na
        dúvida, o rápido avalia e passa para o inteligente se precisar.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <TierSelect
          tier="fast"
          icon={<Zap size={16} className="text-forge-400" />}
          title="Rápido"
          description="Respostas imediatas, de preferência grátis"
          value={routing.fast}
          options={ready}
          onChange={(v) => change('fast', v)}
        />
        <TierSelect
          tier="smart"
          icon={<Brain size={16} className="text-violet-300" />}
          title="Inteligente"
          description="O mais forte que você tiver"
          value={routing.smart}
          options={ready}
          onChange={(v) => change('smart', v)}
        />
      </div>
      {ready.length === 0 && (
        <p className="mt-3 text-sm text-forge-300">Conecte pelo menos uma IA abaixo para começar.</p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}

function TierSelect(props: {
  tier: Tier;
  icon: React.ReactNode;
  title: string;
  description: string;
  value: ProviderId | null;
  options: ProviderStatus[];
  onChange: (value: string) => void;
}) {
  const id = `tier-${props.tier}`;
  return (
    <div className="rounded-xl border border-ink-800 bg-ink-850 p-3.5">
      <label htmlFor={id} className="flex items-center gap-2 text-sm font-medium">
        {props.icon}
        {props.title}
      </label>
      <p className="mt-0.5 mb-2.5 text-xs text-ink-400">{props.description}</p>
      <select
        id={id}
        value={props.value ?? ''}
        onChange={(e) => props.onChange(e.target.value)}
        disabled={props.options.length === 0}
        className="w-full rounded-lg border border-ink-700 bg-ink-950 px-2.5 py-2 text-sm focus:border-forge-500/60 focus:outline-none disabled:opacity-50"
      >
        <option value="">Nenhum</option>
        {props.options.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label} · {p.model}
          </option>
        ))}
      </select>
    </div>
  );
}

function ProviderForm({ provider, onSaved }: { provider: ProviderStatus; onSaved: (s: SettingsSnapshot) => void }) {
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(provider.model ?? (provider.id === 'openrouter' ? 'openrouter/free' : ''));
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [paidAck, setPaidAck] = useState(false);

  const save = async (enabled: boolean) => {
    setStatus(null);
    if (!model.trim()) return setStatus({ kind: 'error', text: 'Informe o ID do modelo.' });
    if (enabled && !provider.hasKey && !apiKey.trim()) return setStatus({ kind: 'error', text: 'Cole a chave de API.' });
    if (enabled && provider.paid && !paidAck) {
      return setStatus({ kind: 'error', text: 'Marque a confirmação de cobrança para usar este provedor.' });
    }
    setSaving(true);
    try {
      const result = await api.saveProvider(provider.id, {
        enabled,
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
        paidAcknowledged: provider.paid ? paidAck : undefined,
      });
      onSaved(result);
      setApiKey('');
      setStatus({ kind: 'ok', text: enabled ? `${provider.label} conectado.` : `${provider.label} desativado.` });
    } catch (e) {
      setStatus({ kind: 'error', text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save(true);
      }}
    >
      <a
        href={provider.keyUrl}
        target="_blank"
        rel="noreferrer noopener"
        className="inline-flex items-center gap-1.5 text-sm text-forge-400 hover:text-forge-300"
      >
        Criar uma chave no site do {provider.label}
        <ExternalLink size={14} />
      </a>

      <div>
        <label htmlFor="api-key" className="mb-1.5 block text-sm font-medium">
          Chave de API
        </label>
        <div className="relative">
          <KeyRound size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-400" />
          <input
            id="api-key"
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={provider.hasKey ? 'Chave já salva (cole outra para trocar)' : 'Cole a chave aqui'}
            className="w-full rounded-xl border border-ink-700 bg-ink-950 py-2.5 pr-3 pl-9 text-sm placeholder:text-ink-400 focus:border-forge-500/60 focus:outline-none"
          />
        </div>
      </div>

      <div>
        <label htmlFor="model" className="mb-1.5 block text-sm font-medium">
          Modelo
        </label>
        <input
          id="model"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="ID do modelo"
          className="w-full rounded-xl border border-ink-700 bg-ink-950 px-3 py-2.5 font-mono text-sm placeholder:text-ink-400 focus:border-forge-500/60 focus:outline-none"
        />
        <p className="mt-1.5 text-xs text-ink-400">{provider.modelHint}</p>
      </div>

      {provider.paid && (
        <div className="rounded-xl border border-forge-500/30 bg-forge-500/5 p-3.5 text-sm">
          <p className="text-ink-300">
            Este provedor cobra por uso desde a primeira mensagem, na sua conta da plataforma de desenvolvedores. A
            assinatura do app (Pro/Max) não serve aqui. Configure um limite de gastos no site do provedor antes de ativar.
          </p>
          <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-ink-100">
            <input
              type="checkbox"
              checked={paidAck}
              onChange={(e) => setPaidAck(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-amber-500"
            />
            Entendo que o uso é cobrado na minha conta.
          </label>
        </div>
      )}

      {status && (
        <p role="status" className={`text-sm ${status.kind === 'ok' ? 'text-emerald-400' : 'text-red-300'}`}>
          {status.text}
        </p>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="submit"
          disabled={saving}
          className="forge-gradient rounded-xl px-4 py-2.5 text-sm font-medium text-ink-950 transition hover:brightness-110 disabled:opacity-50"
        >
          {saving ? 'Salvando...' : provider.ready ? 'Salvar alterações' : 'Conectar'}
        </button>
        {provider.enabled && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void save(false)}
            className="rounded-xl border border-ink-700 px-4 py-2.5 text-sm text-ink-300 transition hover:border-ink-600 hover:text-ink-100 disabled:opacity-50"
          >
            Desativar
          </button>
        )}
      </div>
    </form>
  );
}
