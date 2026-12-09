import { FolderInput, FolderOpen, GitBranch, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Project } from '@vibeforge/shared';
import { api } from '../api';
import { FolderBrowser } from './FolderPicker';

type Tab = 'pasta' | 'copia' | 'github' | 'novo';

const TABS: Array<{ id: Tab; label: string; icon: ReactNode }> = [
  { id: 'pasta', label: 'Pasta do PC', icon: <FolderOpen size={15} /> },
  { id: 'copia', label: 'Arrastar pasta', icon: <FolderInput size={15} /> },
  { id: 'github', label: 'GitHub', icon: <GitBranch size={15} /> },
  { id: 'novo', label: 'Do zero', icon: <Sparkles size={15} /> },
];

/** Os mesmos limites do servidor, para avisar antes de enviar. */
const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.next', '.turbo', '.cache', '.pnpm-store']);
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_FILES = 20_000;

export function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (project: Project, note?: string) => void }) {
  const [tab, setTab] = useState<Tab>('pasta');
  const [locked, setLocked] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onCancel={(e) => locked && e.preventDefault()}
      onClick={(e) => !locked && e.target === dialogRef.current && onClose()}
      className="m-auto max-h-[calc(100vh-2rem)] w-[min(640px,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-ink-700 bg-ink-900 p-0 text-ink-100 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm"
      aria-labelledby="new-project-title"
    >
      <div className="flex items-start justify-between gap-4 border-b border-ink-800 px-6 py-4">
        <div>
          <h2 id="new-project-title" className="font-display text-lg font-semibold">
            Novo projeto
          </h2>
          <p className="text-sm text-ink-400">Cada projeto tem as suas sessões, a sua memória e o histórico do que a equipe entregou.</p>
        </div>
        <button
          onClick={onClose}
          disabled={locked}
          className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-800 hover:text-ink-100 disabled:opacity-40"
          aria-label="Fechar"
        >
          <X size={18} />
        </button>
      </div>

      <div role="tablist" aria-label="Como trazer o projeto" className="flex gap-1 overflow-x-auto border-b border-ink-800 px-4 pt-3">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            disabled={locked}
            onClick={() => setTab(t.id)}
            className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm transition disabled:opacity-50 ${
              tab === t.id ? 'border-forge-500 text-ink-100' : 'border-transparent text-ink-400 hover:text-ink-100'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="px-6 py-5">
        {tab === 'pasta' && (
          <FolderBrowser onChoose={async (path, init) => onCreated(await api.createProject({ kind: 'pasta', path, init }))} />
        )}
        {tab === 'copia' && <CopyFolder onBusy={setLocked} onCreated={onCreated} />}
        {tab === 'github' && <CloneForm onBusy={setLocked} onCreated={onCreated} />}
        {tab === 'novo' && <EmptyForm onCreated={onCreated} />}
      </div>
    </dialog>
  );
}

interface Picked {
  name: string;
  files: Array<{ path: string; file: File }>;
  skippedDirs: number;
  tooBig: string[];
}

const skip = (path: string) => path.split('/').some((segment) => SKIP_DIRS.has(segment));

/** O que veio do arrastar: a pasta inteira, lida entrada por entrada. */
async function fromDrop(items: DataTransferItemList): Promise<Picked | null> {
  const entries = [...items].map((i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => Boolean(e));
  if (entries.length === 0) return null;
  const single = entries.length === 1 && entries[0]!.isDirectory ? (entries[0] as FileSystemDirectoryEntry) : null;
  const picked: Picked = { name: single?.name ?? 'projeto', files: [], skippedDirs: 0, tooBig: [] };

  const readAll = (dir: FileSystemDirectoryEntry) =>
    new Promise<FileSystemEntry[]>((resolve, reject) => {
      const reader = dir.createReader();
      const all: FileSystemEntry[] = [];
      // O navegador devolve as entradas em lotes: lê até vir um lote vazio.
      const next = () => reader.readEntries((batch) => (batch.length === 0 ? resolve(all) : (all.push(...batch), next())), reject);
      next();
    });
  const fileOf = (entry: FileSystemFileEntry) => new Promise<File>((resolve, reject) => entry.file(resolve, reject));

  const walk = async (entry: FileSystemEntry, prefix: string) => {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory) {
      if (SKIP_DIRS.has(entry.name)) {
        picked.skippedDirs += 1;
        return;
      }
      for (const child of await readAll(entry as FileSystemDirectoryEntry)) await walk(child, path);
      return;
    }
    const file = await fileOf(entry as FileSystemFileEntry);
    if (file.size > MAX_FILE_BYTES) picked.tooBig.push(path);
    else picked.files.push({ path, file });
  };

  if (single) {
    for (const child of await readAll(single)) await walk(child, '');
  } else {
    for (const entry of entries) await walk(entry, '');
  }
  return picked;
}

/** O que veio do botão de escolher pasta: os arquivos já vêm com o caminho relativo. */
function fromInput(list: FileList): Picked | null {
  const files = [...list];
  if (files.length === 0) return null;
  const top = files[0]!.webkitRelativePath.split('/')[0] ?? 'projeto';
  const picked: Picked = { name: top, files: [], skippedDirs: 0, tooBig: [] };
  const skippedDirs = new Set<string>();
  for (const file of files) {
    const path = file.webkitRelativePath.split('/').slice(1).join('/');
    if (!path) continue;
    if (skip(path)) {
      skippedDirs.add(path.split('/').find((s) => SKIP_DIRS.has(s)) ?? '');
      continue;
    }
    if (file.size > MAX_FILE_BYTES) picked.tooBig.push(path);
    else picked.files.push({ path, file });
  }
  picked.skippedDirs = skippedDirs.size;
  return picked;
}

type CopyState =
  | { phase: 'idle' }
  | { phase: 'reading' }
  | { phase: 'sending'; name: string; done: number; total: number }
  | { phase: 'finishing'; name: string };

/**
 * A pasta arrastada vira uma cópia dentro do VibeForge. O navegador não revela onde a
 * pasta original fica, então ela não é tocada: o forge trabalha na cópia.
 */
function CopyFolder({ onBusy, onCreated }: { onBusy: (busy: boolean) => void; onCreated: (project: Project, note?: string) => void }) {
  const [state, setState] = useState<CopyState>({ phase: 'idle' });
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Atributo que o React não conhece: escolhe uma pasta inteira em vez de arquivos soltos.
    inputRef.current?.setAttribute('webkitdirectory', '');
  }, []);

  const send = async (picked: Picked | null) => {
    if (!picked || picked.files.length === 0) {
      setError('Nenhum arquivo para copiar. Arraste a pasta do projeto (não um atalho).');
      return;
    }
    if (picked.files.length > MAX_FILES) {
      setError(`A pasta tem ${picked.files.length.toLocaleString('pt-BR')} arquivos, acima do limite de ${MAX_FILES.toLocaleString('pt-BR')}. Escolha a pasta do código.`);
      return;
    }
    setError(null);
    onBusy(true);
    try {
      const { id } = await api.startImport(picked.name);
      let done = 0;
      const refused: string[] = [];
      setState({ phase: 'sending', name: picked.name, done, total: picked.files.length });
      const queue = [...picked.files];
      // Quatro de cada vez: rápido, sem afogar o servidor local.
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          for (let item = queue.shift(); item; item = queue.shift()) {
            const result = await api.importFile(id, item.path, item.file);
            if (!result.ok && result.error) refused.push(result.error);
            done += 1;
            setState({ phase: 'sending', name: picked.name, done, total: picked.files.length });
          }
        }),
      );
      setState({ phase: 'finishing', name: picked.name });
      const finished = await api.finishImport(id);
      const left = [
        picked.skippedDirs > 0 ? `${picked.skippedDirs} ${picked.skippedDirs === 1 ? 'pasta de dependências ficou' : 'pastas de dependências ficaram'} de fora` : null,
        picked.tooBig.length > 0 ? `${picked.tooBig.length} ${picked.tooBig.length === 1 ? 'arquivo maior que 50 MB ficou' : 'arquivos maiores que 50 MB ficaram'} de fora` : null,
        refused.length > 0 ? `${refused.length} ${refused.length === 1 ? 'arquivo recusado' : 'arquivos recusados'}` : null,
      ].filter(Boolean);
      onCreated(finished.project, `Copiados ${finished.files.toLocaleString('pt-BR')} arquivos.${left.length > 0 ? ` ${left.join('; ')}.` : ''}`);
    } catch (e) {
      setError((e as Error).message);
      setState({ phase: 'idle' });
    } finally {
      onBusy(false);
    }
  };

  if (state.phase !== 'idle') {
    const pct = state.phase === 'sending' && state.total > 0 ? Math.round((state.done / state.total) * 100) : 100;
    return (
      <div className="py-6" role="status">
        <p className="text-sm text-ink-100">
          {state.phase === 'reading'
            ? 'Lendo a pasta…'
            : state.phase === 'sending'
              ? `Copiando ${state.name}: ${state.done.toLocaleString('pt-BR')} de ${state.total.toLocaleString('pt-BR')} arquivos`
              : `Criando o git de ${state.name} e o primeiro commit…`}
        </p>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink-800">
          <div className="forge-gradient h-full transition-[width]" style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-2 text-xs text-ink-400">Não feche esta janela até terminar.</p>
      </div>
    );
  }

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const items = e.dataTransfer.items;
          setState({ phase: 'reading' });
          fromDrop(items)
            .then((picked) => {
              setState({ phase: 'idle' });
              return send(picked);
            })
            .catch(() => {
              setState({ phase: 'idle' });
              setError('O navegador não deixou ler essa pasta. Tente pelo botão "Escolher a pasta".');
            });
        }}
        className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${
          over ? 'border-forge-500 bg-forge-500/5' : 'border-ink-700'
        }`}
      >
        <FolderInput size={28} className="text-forge-400" aria-hidden="true" />
        <p className="font-display mt-3 text-base text-ink-100">Solte a pasta do projeto aqui</p>
        <p className="mt-1 max-w-sm text-sm text-ink-400">
          O VibeForge guarda uma cópia dela, com git, na pasta VibeForge do seu usuário. A original não é tocada.
        </p>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="mt-4 rounded-xl border border-ink-700 px-4 py-2 text-sm text-ink-300 transition hover:border-ink-600 hover:text-ink-100"
        >
          Escolher a pasta
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          className="sr-only"
          onChange={(e) => {
            const picked = e.target.files ? fromInput(e.target.files) : null;
            e.target.value = '';
            void send(picked);
          }}
        />
      </div>
      <p className="mt-3 text-xs text-ink-400">
        Pastas de dependências (node_modules, .venv e parecidas) e arquivos acima de 50 MB ficam de fora: dá para reinstalar.
        Prefere trabalhar direto na pasta original? Use a aba Pasta do PC.
      </p>
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

function CloneForm({ onBusy, onCreated }: { onBusy: (busy: boolean) => void; onCreated: (project: Project) => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clone = async () => {
    setBusy(true);
    onBusy(true);
    setError(null);
    try {
      onCreated(await api.createProject({ kind: 'github', url: url.trim() }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      onBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void clone();
      }}
    >
      <label htmlFor="clone-url" className="text-sm text-ink-100">
        Endereço do repositório
      </label>
      <input
        id="clone-url"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://github.com/usuario/projeto"
        spellCheck={false}
        autoFocus
        className="mt-2 w-full rounded-xl border border-ink-700 bg-ink-950 px-3 py-2.5 font-mono text-sm placeholder:text-ink-600 focus:border-forge-500/60 focus:outline-none"
      />
      <p className="mt-2 text-xs text-ink-400">
        O projeto é baixado para a pasta VibeForge do seu usuário. Repositório privado usa o login do git deste computador.
      </p>
      <button
        type="submit"
        disabled={busy || !url.trim()}
        className="forge-gradient mt-4 rounded-xl px-4 py-2.5 text-sm font-medium text-ink-950 transition hover:brightness-110 disabled:opacity-50"
      >
        {busy ? 'Baixando…' : 'Clonar'}
      </button>
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {error}
        </p>
      )}
    </form>
  );
}

function EmptyForm({ onCreated }: { onCreated: (project: Project) => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      onCreated(await api.createProject({ kind: 'novo', name: name.trim() }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <label htmlFor="project-name" className="text-sm text-ink-100">
        Nome do projeto
      </label>
      <input
        id="project-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Receitas da família"
        maxLength={80}
        autoFocus
        className="mt-2 w-full rounded-xl border border-ink-700 bg-ink-950 px-3 py-2.5 text-sm placeholder:text-ink-600 focus:border-forge-500/60 focus:outline-none"
      />
      <p className="mt-2 text-xs text-ink-400">Uma pasta nova, com git e um README, dentro da pasta VibeForge do seu usuário.</p>
      <button
        type="submit"
        disabled={busy || !name.trim()}
        className="forge-gradient mt-4 rounded-xl px-4 py-2.5 text-sm font-medium text-ink-950 transition hover:brightness-110 disabled:opacity-50"
      >
        {busy ? 'Criando…' : 'Criar projeto'}
      </button>
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {error}
        </p>
      )}
    </form>
  );
}
