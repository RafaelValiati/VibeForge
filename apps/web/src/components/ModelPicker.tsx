import { AlertCircle, Loader2, Pencil, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { ModelOption, ProviderStatus } from '@vibeforge/shared';
import { api } from '../api';

interface Props {
  provider: ProviderStatus;
  value: string;
  onChange: (model: string) => void;
  /** Chave recém-colada, ainda não salva: permite ver a lista antes de conectar. */
  pendingKey: string;
}

/** Escolhe o melhor padrão quando o usuário ainda não tem modelo salvo: rápido e de graça na frente. */
function suggest(models: ModelOption[]): string {
  return (models.find((m) => m.fast && m.free) ?? models.find((m) => m.fast) ?? models.find((m) => m.free) ?? models[0])?.id ?? '';
}

/**
 * Lista os modelos que a chave do usuário pode usar, em vez de ele ter que
 * descobrir o ID exato no site de cada provedor.
 */
export function ModelPicker({ provider, value, onChange, pendingKey }: Props) {
  const [models, setModels] = useState<ModelOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState(false);

  const load = useCallback(
    async (key?: string) => {
      setLoading(true);
      setError(null);
      try {
        const catalog = await api.listModels(provider.id, key);
        setModels(catalog.models);
        setError(catalog.error);
        if (catalog.models.length > 0 && !catalog.models.some((m) => m.id === value)) {
          if (!value) onChange(suggest(catalog.models));
        }
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [provider.id, value, onChange],
  );

  // Com a chave já salva, a lista aparece sozinha ao abrir o provedor.
  useEffect(() => {
    if (provider.hasKey || provider.kind === 'local') void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider.id]);

  const canLoad = provider.hasKey || pendingKey.length > 0 || provider.kind === 'local';
  const unknown = value && models.length > 0 && !models.some((m) => m.id === value);
  const useList = models.length > 0 && !manual;

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label htmlFor="model" className="block text-sm font-medium">
          Modelo
        </label>
        <div className="flex items-center gap-3">
          {models.length > 0 && (
            <button
              type="button"
              onClick={() => setManual((m) => !m)}
              className="inline-flex items-center gap-1 text-xs text-ink-400 hover:text-ink-100"
            >
              <Pencil size={11} />
              {manual ? 'Escolher da lista' : 'Digitar'}
            </button>
          )}
          <button
            type="button"
            disabled={loading || !canLoad}
            onClick={() => void load(pendingKey || undefined)}
            title={canLoad ? undefined : 'Cole a chave de API para ver os modelos'}
            className="inline-flex items-center gap-1 text-xs text-forge-400 hover:text-forge-300 disabled:opacity-40"
          >
            {loading ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
            {models.length > 0 ? 'Atualizar lista' : 'Buscar modelos'}
          </button>
        </div>
      </div>

      {useList ? (
        <select
          id="model"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-xl border border-ink-700 bg-ink-950 px-3 py-2.5 text-sm focus:border-forge-500/60 focus:outline-none"
        >
          {!value && <option value="">Escolha um modelo</option>}
          {unknown && <option value={value}>{value} — não está na sua conta</option>}
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label === m.id ? m.id : `${m.label} · ${m.id}`}
              {m.fast ? ' · responde na hora' : ''}
              {m.free ? ' · grátis' : ''}
            </option>
          ))}
        </select>
      ) : (
        <input
          id="model"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="ID do modelo"
          className="w-full rounded-xl border border-ink-700 bg-ink-950 px-3 py-2.5 font-mono text-sm placeholder:text-ink-400 focus:border-forge-500/60 focus:outline-none"
        />
      )}

      {unknown && (
        <p className="mt-1.5 flex items-start gap-1.5 text-xs text-forge-300">
          <AlertCircle size={13} className="mt-px shrink-0" />
          O modelo salvo não aparece na sua conta. Escolha um da lista.
        </p>
      )}
      {error && (
        <p className="mt-1.5 flex items-start gap-1.5 text-xs text-red-300">
          <AlertCircle size={13} className="mt-px shrink-0" />
          {error}
        </p>
      )}
      {!error && !unknown && (
        <p className="mt-1.5 text-xs text-ink-400">
          {models.length > 0
            ? `${models.length} modelos na sua conta. Para o papel de Rápido, prefira os que respondem na hora.`
            : provider.modelHint}
        </p>
      )}
    </div>
  );
}
