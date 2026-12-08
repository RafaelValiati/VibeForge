import { Check, ExternalLink, KeyRound, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ProviderId, ProviderStatus } from '@vibeforge/shared';
import { api } from '../api';

interface Props {
  providers: ProviderStatus[];
  onClose: () => void;
  onSaved: (providers: ProviderStatus[]) => void;
}

export function SettingsDialog({ providers, onClose, onSaved }: Props) {
  const initial = providers.find((p) => p.active) ?? providers[0];
  const [selected, setSelected] = useState<ProviderId | undefined>(initial?.id);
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
      className="m-auto w-[min(640px,calc(100vw-2rem))] rounded-2xl border border-ink-700 bg-ink-900 p-0 text-ink-100 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm"
      aria-labelledby="settings-title"
    >
      <div className="flex items-center justify-between border-b border-ink-800 px-6 py-4">
        <div>
          <h2 id="settings-title" className="text-lg font-semibold">
            Conectar uma IA
          </h2>
          <p className="text-sm text-ink-400">Use a sua própria conta. A chave fica no cofre de senhas do seu computador.</p>
        </div>
        <button onClick={onClose} className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-800 hover:text-ink-100" aria-label="Fechar">
          <X size={18} />
        </button>
      </div>

      <div className="grid gap-5 p-6 md:grid-cols-[180px_1fr]">
        <div role="tablist" aria-label="Provedores" className="flex gap-2 md:flex-col">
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
              {p.active && p.enabled && p.hasKey && <Check size={15} className="text-emerald-400" aria-label="em uso" />}
            </button>
          ))}
        </div>
        {provider && <ProviderForm key={provider.id} provider={provider} onSaved={onSaved} />}
      </div>
    </dialog>
  );
}

function ProviderForm({ provider, onSaved }: { provider: ProviderStatus; onSaved: (p: ProviderStatus[]) => void }) {
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(provider.model ?? (provider.id === 'openrouter' ? 'openrouter/free' : ''));
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [paidAck, setPaidAck] = useState(false);

  const save = async (use: boolean) => {
    setStatus(null);
    const enabled = use || provider.enabled;
    if (!model.trim()) return setStatus({ kind: 'error', text: 'Informe o ID do modelo.' });
    if (use && !provider.hasKey && !apiKey.trim()) return setStatus({ kind: 'error', text: 'Cole a chave de API.' });
    if (enabled && provider.paid && !paidAck) {
      return setStatus({ kind: 'error', text: 'Marque a confirmação de cobrança para usar este provedor.' });
    }
    setSaving(true);
    try {
      const result = await api.saveProvider(provider.id, {
        enabled,
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
        active: use,
        paidAcknowledged: provider.paid ? paidAck : undefined,
      });
      onSaved(result);
      setApiKey('');
      setStatus({ kind: 'ok', text: use ? `${provider.label} conectado e em uso.` : 'Configuração salva.' });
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
          {saving ? 'Salvando...' : 'Salvar e usar esta IA'}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => void save(false)}
          className="rounded-xl border border-ink-700 px-4 py-2.5 text-sm text-ink-300 transition hover:border-ink-600 hover:text-ink-100 disabled:opacity-50"
        >
          Só salvar
        </button>
      </div>
    </form>
  );
}
