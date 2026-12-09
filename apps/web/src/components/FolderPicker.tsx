import { useEffect, useState } from 'react';
import { ChevronRight, CornerLeftUp, FolderGit2, Folder as FolderIcon } from 'lucide-react';
import type { FolderListing } from '@vibeforge/shared';
import { api } from '../api';

/**
 * Navega pelas pastas do computador para escolher o projeto, sem digitar caminho.
 * Pasta que ainda não é repositório git pode virar uma ali mesmo.
 */
export function FolderBrowser({ onChoose }: { onChoose: (path: string, init: boolean) => Promise<void> }) {
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = (path?: string) => {
    setLoading(true);
    setError(null);
    api
      .listFolders(path)
      .then(setListing)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  };

  useEffect(() => go(), []);

  const choose = async (init: boolean) => {
    if (!listing) return;
    setBusy(true);
    setError(null);
    try {
      await onChoose(listing.path, init);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-col">
      {listing && (
        <div className="flex flex-wrap items-center gap-1.5 pb-2.5">
          {listing.shortcuts.map((s) => (
            <button
              key={s.path}
              onClick={() => go(s.path)}
              className="rounded-lg border border-ink-800 px-2.5 py-1 text-xs text-ink-300 transition hover:border-ink-600 hover:text-ink-100"
            >
              {s.name}
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2 pb-2">
        <button
          onClick={() => listing?.parent && go(listing.parent)}
          disabled={!listing?.parent || loading}
          aria-label="Pasta acima"
          className="rounded-lg p-1.5 text-ink-300 transition hover:bg-ink-800 hover:text-ink-100 disabled:opacity-40"
        >
          <CornerLeftUp size={16} />
        </button>
        <code className="min-w-0 flex-1 truncate font-mono text-xs text-steel-300" title={listing?.path}>
          {listing?.path ?? '…'}
        </code>
      </div>

      <ul className="h-64 overflow-y-auto rounded-xl border border-ink-800">
        {loading && <li className="px-4 py-3 text-sm text-ink-400">Abrindo…</li>}
        {!loading && listing?.error && <li className="px-4 py-3 text-sm text-red-300">{listing.error}</li>}
        {!loading && listing && !listing.error && listing.entries.length === 0 && (
          <li className="px-4 py-3 text-sm text-ink-400">Nenhuma subpasta aqui.</li>
        )}
        {!loading &&
          listing?.entries.map((entry) => (
            <li key={entry.path}>
              <button
                onClick={() => go(entry.path)}
                className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-sm transition hover:bg-ink-850"
              >
                {entry.isRepo ? (
                  <FolderGit2 size={16} className="shrink-0 text-forge-400" aria-hidden="true" />
                ) : (
                  <FolderIcon size={16} className={`shrink-0 ${entry.hidden ? 'text-ink-600' : 'text-ink-400'}`} aria-hidden="true" />
                )}
                <span className={`min-w-0 flex-1 truncate ${entry.hidden ? 'text-ink-400' : 'text-ink-100'}`}>{entry.name}</span>
                {entry.isRepo && <span className="shrink-0 text-xs text-forge-400">git</span>}
                <ChevronRight size={14} className="shrink-0 text-ink-600" aria-hidden="true" />
              </button>
            </li>
          ))}
      </ul>

      {error && (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {error}
        </p>
      )}
      {listing && !listing.error && (
        <div className="mt-3">
          <p className="mb-3 text-sm text-ink-400">
            {listing.isRepo
              ? 'Esta pasta já tem git. O VibeForge trabalha nela onde está: a equipe entrega em branches separadas e só entra na sua quando você aplicar.'
              : 'Esta pasta ainda não tem git. O VibeForge cria um aqui, com um .gitignore conforme o projeto e o primeiro commit.'}
          </p>
          <button
            onClick={() => void choose(!listing.isRepo)}
            disabled={busy}
            className="forge-gradient rounded-xl px-4 py-2.5 text-sm font-medium text-ink-950 transition hover:brightness-110 disabled:opacity-50"
          >
            {busy ? 'Abrindo…' : listing.isRepo ? 'Usar esta pasta' : 'Criar o git aqui e usar'}
          </button>
        </div>
      )}
    </div>
  );
}
