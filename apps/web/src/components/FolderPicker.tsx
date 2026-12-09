import { useEffect, useState } from 'react';
import { ChevronRight, CornerLeftUp, FolderGit2, Folder as FolderIcon, X } from 'lucide-react';
import type { FolderListing, SettingsSnapshot } from '@vibeforge/shared';
import { api } from '../api';

/**
 * Escolhe a pasta do projeto navegando pelo computador, sem digitar caminho.
 * Pasta que ainda não é repositório git ganha um botão para criar o git ali.
 */
export function FolderPicker({ onClose, onSaved }: { onClose: () => void; onSaved: (s: SettingsSnapshot) => void }) {
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const go = (path?: string) => {
    setLoading(true);
    setError(null);
    setNote(null);
    api
      .listFolders(path)
      .then(setListing)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    go();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const act = async (run: () => Promise<SettingsSnapshot>) => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await run());
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const createGit = async () => {
    if (!listing) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const result = await api.initRepo(listing.path);
      onSaved(result.settings);
      if (result.warning) {
        setNote(result.warning);
        go(listing.path);
      } else {
        onClose();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/80 p-4" role="dialog" aria-modal="true" aria-label="Escolher a pasta do projeto">
      <div className="flex max-h-[80vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-ink-800 bg-ink-900 shadow-2xl">
        <header className="flex items-center gap-3 border-b border-ink-800 px-5 py-4">
          <h2 className="font-medium text-ink-100">Escolher a pasta do projeto</h2>
          <button onClick={onClose} aria-label="Fechar" className="ml-auto rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-800 hover:text-ink-100">
            <X size={18} />
          </button>
        </header>

        {listing && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-ink-800 px-5 py-2.5">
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

        <div className="flex items-center gap-2 px-5 py-3">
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

        <ul className="min-h-0 flex-1 overflow-y-auto border-y border-ink-800">
          {loading && <li className="px-5 py-4 text-sm text-ink-400">Abrindo…</li>}
          {!loading && listing?.error && <li className="px-5 py-4 text-sm text-red-300">{listing.error}</li>}
          {!loading && listing && !listing.error && listing.entries.length === 0 && (
            <li className="px-5 py-4 text-sm text-ink-400">Nenhuma subpasta aqui.</li>
          )}
          {!loading &&
            listing?.entries.map((entry) => (
              <li key={entry.path}>
                <button
                  onClick={() => go(entry.path)}
                  className="flex w-full items-center gap-2.5 px-5 py-2 text-left text-sm transition hover:bg-ink-850"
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

        <footer className="px-5 py-4">
          {note && <p className="mb-3 text-sm text-amber-300">{note}</p>}
          {error && (
            <p role="alert" className="mb-3 text-sm text-red-300">
              {error}
            </p>
          )}
          {listing && !listing.error && (
            <>
              <p className="mb-3 text-sm text-ink-400">
                {listing.isRepo
                  ? 'Esta pasta é um repositório git: dá para usar como projeto agora.'
                  : 'Esta pasta ainda não é um repositório git. O VibeForge pode criar um aqui, com um .gitignore conforme o seu projeto e o primeiro commit.'}
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                {listing.isRepo ? (
                  <button
                    onClick={() => void act(() => api.saveProject(listing.path))}
                    disabled={busy}
                    className="forge-gradient rounded-xl px-4 py-2.5 text-sm font-medium text-ink-950 transition hover:brightness-110 disabled:opacity-50"
                  >
                    Usar esta pasta
                  </button>
                ) : (
                  <button
                    onClick={() => void createGit()}
                    disabled={busy}
                    className="forge-gradient rounded-xl px-4 py-2.5 text-sm font-medium text-ink-950 transition hover:brightness-110 disabled:opacity-50"
                  >
                    Criar o git aqui e usar
                  </button>
                )}
                <button
                  onClick={onClose}
                  className="rounded-xl border border-ink-700 px-4 py-2.5 text-sm text-ink-300 transition hover:border-ink-600 hover:text-ink-100"
                >
                  Cancelar
                </button>
              </div>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
