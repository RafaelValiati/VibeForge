import { Activity, Brain, Check, ExternalLink, FolderGit2, KeyRound, Palette, RefreshCw, Sparkles, X, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  CODEX_DEFAULT_MODEL,
  LOCAL_AGENT_MODELS,
  type MemoryMetrics,
  type ProviderId,
  type ProviderStatus,
  type SettingsSnapshot,
} from '@vibeforge/shared';
import { api } from '../api';
import { FolderPicker } from './FolderPicker';
import { ModelPicker } from './ModelPicker';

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
      className="m-auto max-h-[calc(100vh-2rem)] w-[min(760px,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-ink-700 bg-ink-900 p-0 text-ink-100 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm"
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

      <ProjectSection settings={settings} onSaved={onSaved} />

      <TeamSection settings={settings} onSaved={onSaved} />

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
                {p.kind === 'local' && (
                  <span className="rounded-md border border-steel-600 px-1.5 py-px text-[11px] text-steel-300">no PC</span>
                )}
              </span>
              {p.ready && <HealthDot provider={p} />}
            </button>
          ))}
        </div>
        {provider &&
          (provider.kind === 'local' ? (
            <LocalAgentForm key={provider.id} provider={provider} onSaved={onSaved} />
          ) : (
            <ProviderForm key={provider.id} provider={provider} onSaved={onSaved} />
          ))}
      </div>
    </dialog>
  );
}

/** O que muda entre um programa de assinatura e outro: textos, passos e como se escolhe o modelo. */
const LOCAL_COPY: Record<
  'claude-code' | 'codex',
  { program: string; intro: string; site: string; install?: string; login: string; loginHint: string; defaultModel: string }
> = {
  'claude-code': {
    program: 'Claude Code',
    intro:
      'Usa o Claude Code instalado neste computador, com o login que você já fez nele. Não precisa de chave de API: o uso entra na assinatura em que você entrou no programa, e o VibeForge nunca vê a sua senha nem o seu login.',
    site: 'site da Anthropic',
    login: 'claude',
    loginHint: 'e escolha entrar com a sua assinatura do Claude (Pro ou Max). Não use chave de API: ela cobra por requisição. Para trocar de conta depois, digite /login dentro dele.',
    defaultModel: 'sonnet',
  },
  codex: {
    program: 'Codex',
    intro:
      'Usa o Codex instalado neste computador, com o login do ChatGPT que você já fez nele. Não precisa de chave de API: o uso entra no seu plano Plus ou Pro, sem cobrança por requisição, e o VibeForge nunca vê a sua senha nem o seu login. Aqui ele só lê e responde: não mexe nos seus arquivos.',
    site: 'site da OpenAI',
    install: 'npm install -g @openai/codex',
    login: 'codex login',
    loginHint: 'e escolha “Sign in with ChatGPT”. Não entre com chave de API: ela cobra por requisição.',
    defaultModel: CODEX_DEFAULT_MODEL,
  },
};

/**
 * Programa de assinatura já instalado no computador. Não existe campo de chave aqui de propósito:
 * quem faz login é o usuário, no próprio programa, e o VibeForge nunca vê essas credenciais.
 */
function LocalAgentForm({ provider, onSaved }: { provider: ProviderStatus; onSaved: (s: SettingsSnapshot) => void }) {
  const copy = LOCAL_COPY[provider.id === 'codex' ? 'codex' : 'claude-code'];
  const [model, setModel] = useState(provider.model ?? copy.defaultModel);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const installed = provider.local?.installed ?? false;

  const act = async (fn: () => Promise<SettingsSnapshot>, okText: string) => {
    setBusy(true);
    setStatus(null);
    try {
      onSaved(await fn());
      setStatus({ kind: 'ok', text: okText });
    } catch (e) {
      setStatus({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void act(() => api.saveProvider(provider.id, { enabled: true, model: model.trim(), extraModels: [] }), `${provider.label}: conectado.`);
      }}
    >
      <div className="rounded-xl border border-ink-800 bg-ink-850 p-3.5 text-sm">
        <p className="text-ink-300">{copy.intro}</p>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        {installed ? (
          <span className="inline-flex items-center gap-1.5 text-emerald-300">
            <Activity size={14} /> Encontrado{provider.local?.version ? `: ${provider.local.version}` : ''}
          </span>
        ) : (
          <span className="text-red-300">{provider.local?.problem ?? 'Programa não encontrado.'}</span>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void act(() => api.checkProvider(provider.id), 'Verificado.')}
          className="inline-flex items-center gap-1.5 text-xs text-forge-400 hover:text-forge-300 disabled:opacity-50"
        >
          <RefreshCw size={12} /> Procurar de novo
        </button>
      </div>

      {!installed && (
        <ol className="list-inside list-decimal space-y-1.5 rounded-xl border border-ink-800 bg-ink-950 p-3.5 text-sm text-ink-300">
          <li>
            Instale o {copy.program} pelo{' '}
            <a href={provider.keyUrl} target="_blank" rel="noreferrer noopener" className="text-forge-400 hover:text-forge-300">
              {copy.site}
            </a>
            {copy.install ? (
              <>
                {' '}
                ou, no terminal: <code className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-xs">{copy.install}</code>
              </>
            ) : null}
            .
          </li>
          <li>
            No terminal, rode <code className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-xs">{copy.login}</code>{' '}
            {copy.loginHint}
          </li>
          <li>Volte aqui e clique em “Procurar de novo”.</li>
        </ol>
      )}

      <div>
        <label htmlFor="local-model" className="mb-1.5 block text-sm font-medium">
          Modelo
        </label>
        {provider.id === 'codex' ? (
          <input
            id="local-model"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            spellCheck={false}
            className="w-full rounded-xl border border-ink-700 bg-ink-950 px-3 py-2.5 font-mono text-sm focus:border-forge-500/60 focus:outline-none"
          />
        ) : (
          <select
            id="local-model"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="w-full rounded-xl border border-ink-700 bg-ink-950 px-3 py-2.5 text-sm focus:border-forge-500/60 focus:outline-none"
          >
            {LOCAL_AGENT_MODELS.map((alias) => (
              <option key={alias} value={alias}>
                {alias}
              </option>
            ))}
          </select>
        )}
        <p className="mt-1.5 text-xs text-ink-400">{provider.modelHint}. Vale o que o seu plano já dá direito.</p>
      </div>

      {status && (
        <p role="status" className={`text-sm ${status.kind === 'ok' ? 'text-emerald-400' : 'text-red-300'}`}>
          {status.text}
        </p>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="submit"
          disabled={busy || !installed}
          className="forge-gradient rounded-xl px-4 py-2.5 text-sm font-medium text-ink-950 transition hover:brightness-110 disabled:opacity-50"
        >
          {provider.ready ? 'Salvar alterações' : 'Conectar'}
        </button>
        {provider.enabled && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void act(() => api.saveProvider(provider.id, { enabled: false, model: model.trim(), extraModels: [] }), `${provider.label}: desativado.`)
            }
            className="rounded-xl border border-ink-700 px-4 py-2.5 text-sm text-ink-300 transition hover:border-ink-600 hover:text-ink-100 disabled:opacity-50"
          >
            Desativar
          </button>
        )}
      </div>
    </form>
  );
}

/**
 * A pasta em que a equipe trabalha. Sem ela, a equipe responde no chat.
 * Com ela, o resultado vira uma branch nova: a pasta e a branch atuais nunca são tocadas.
 */
function ProjectSection({ settings, onSaved }: { settings: SettingsSnapshot; onSaved: (s: SettingsSnapshot) => void }) {
  const project = settings.project;
  const [path, setPath] = useState(project?.path ?? '');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (value: string) => {
    setBusy(true);
    setError(null);
    try {
      const next = await api.saveProject(value);
      onSaved(next);
      setPath(next.project?.path ?? '');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="border-b border-ink-800 px-6 pt-5 pb-6" aria-labelledby="project-title">
      <h3 id="project-title" className="flex items-center gap-2 font-medium">
        <FolderGit2 size={16} className="text-forge-400" aria-hidden="true" />
        Projeto
      </h3>
      <p className="mt-1 text-sm text-ink-400">
        Com uma pasta escolhida, quando a equipe divide um trabalho ela escreve os arquivos e entrega tudo numa branch
        nova. A sua pasta e a sua branch atual nunca são alteradas: você confere a branch e faz o merge se gostar.
      </p>

      {project && !project.error && (
        <div className="mt-3 rounded-xl border border-ink-800 bg-ink-850 p-3.5 text-sm">
          <p className="text-ink-100">
            <span className="font-medium">{project.name}</span>
            <span className="text-ink-400">, na branch </span>
            <code className="font-mono text-xs text-steel-300">{project.branch}</code>
          </p>
          <p className="mt-1 text-xs text-ink-400">
            {project.uncommitted > 0
              ? `A equipe parte de como a pasta está agora: o último commit mais as suas ${project.uncommitted} ${project.uncommitted === 1 ? 'mudança' : 'mudanças'} sem commit. Arquivos novos que parecem segredo, como .env, ficam de fora.`
              : 'A equipe parte do último commit.'}
          </p>
        </div>
      )}

      {project?.error && (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {project.error}
        </p>
      )}

      <form
        className="mt-3 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          void save(path.trim());
        }}
      >
        <label htmlFor="project-path" className="sr-only">
          Pasta do projeto
        </label>
        <input
          id="project-path"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          placeholder="C:\Users\voce\projetos\meu-app"
          spellCheck={false}
          className="min-w-0 flex-1 rounded-xl border border-ink-700 bg-ink-950 px-3 py-2.5 font-mono text-sm placeholder:text-ink-600 focus:border-forge-500/60 focus:outline-none"
        />
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="forge-gradient shrink-0 rounded-xl px-4 py-2.5 text-sm font-medium text-ink-950 transition hover:brightness-110"
          >
            Procurar…
          </button>
          <button
            type="submit"
            disabled={busy || !path.trim() || path.trim() === project?.path}
            className="rounded-xl border border-ink-700 px-4 py-2.5 text-sm text-ink-300 transition hover:border-ink-600 hover:text-ink-100 disabled:opacity-50"
          >
            Usar este caminho
          </button>
          {project && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void save('')}
              className="rounded-xl border border-ink-700 px-4 py-2.5 text-sm text-ink-300 transition hover:border-ink-600 hover:text-ink-100 disabled:opacity-50"
            >
              Desligar projeto
            </button>
          )}
        </div>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-300">
          {error}
        </p>
      )}

      {picking && <FolderPicker onClose={() => setPicking(false)} onSaved={onSaved} />}

      {project && !project.error && <CheckSetting key={project.path} project={project} onSaved={onSaved} />}
      {project && !project.error && <MemorySetting project={project} onSaved={onSaved} />}
    </section>
  );
}

/**
 * O comando que confere o trabalho da equipe antes da revisão. Desligado até o
 * usuário ligar: ele executa no computador o código que as IAs escreveram.
 */
function CheckSetting({
  project,
  onSaved,
}: {
  project: NonNullable<SettingsSnapshot['project']>;
  onSaved: (s: SettingsSnapshot) => void;
}) {
  const [command, setCommand] = useState(project.checkCommand ?? project.suggestedCheck ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = Boolean(project.checkCommand);

  const save = async (value: string) => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.saveCheck(value));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 rounded-xl border border-ink-800 p-3.5">
      <p className="flex items-center gap-2 text-sm font-medium text-ink-100">
        Verificação antes da revisão
        <span
          className={`rounded-full px-2 py-0.5 text-xs ${on ? 'bg-emerald-400/10 text-emerald-300' : 'bg-ink-800 text-ink-400'}`}
        >
          {on ? 'ligada' : 'desligada'}
        </span>
      </p>
      <p className="mt-1 text-sm text-ink-400">
        Depois que a equipe escreve, este comando roda na cópia do projeto. Se falhar, um modelo grátis tenta consertar
        até duas vezes, e o Claude só revisa depois. Ele executa no seu computador o código que as IAs escreveram, como
        os seus testes fariam: ligue só em projetos em que você confia.
      </p>
      <form
        className="mt-3 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          void save(command.trim());
        }}
      >
        <label htmlFor="check-command" className="sr-only">
          Comando de verificação
        </label>
        <input
          id="check-command"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder="pnpm test"
          spellCheck={false}
          className="min-w-0 flex-1 rounded-xl border border-ink-700 bg-ink-950 px-3 py-2.5 font-mono text-sm placeholder:text-ink-600 focus:border-forge-500/60 focus:outline-none"
        />
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={busy || !command.trim() || command.trim() === project.checkCommand}
            className="rounded-xl border border-forge-500/50 px-4 py-2.5 text-sm text-forge-300 transition hover:bg-forge-500/10 disabled:opacity-50"
          >
            {on ? 'Salvar comando' : 'Ligar verificação'}
          </button>
          {on && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void save('')}
              className="rounded-xl border border-ink-700 px-4 py-2.5 text-sm text-ink-300 transition hover:border-ink-600 hover:text-ink-100 disabled:opacity-50"
            >
              Desligar verificação
            </button>
          )}
        </div>
      </form>
      {!on && project.suggestedCheck && command === project.suggestedCheck && (
        <p className="mt-2 text-xs text-ink-400">Sugestão a partir do seu projeto. Confira antes de ligar.</p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * A memória do projeto: quanto tem, o que espera a próxima entrega e se ela está
 * economizando de verdade (respostas do Inteligente com e sem memória).
 */
function MemorySetting({
  project,
  onSaved,
}: {
  project: NonNullable<SettingsSnapshot['project']>;
  onSaved: (s: SettingsSnapshot) => void;
}) {
  const memory = project.memory;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [metrics, setMetrics] = useState<MemoryMetrics | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .getMetrics()
      .then((m) => alive && setMetrics(m))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const run = async (action: () => ReturnType<typeof api.saveMemory>) => {
    setBusy(true);
    setNote(null);
    try {
      const result = await action();
      onSaved(result.settings);
      setNote({ kind: 'ok', text: result.message });
    } catch (e) {
      setNote({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const total = (metrics?.withMemory.responses ?? 0) + (metrics?.withoutMemory.responses ?? 0);
  const cell = (n: number, show: (n: number) => string, responses: number) => (responses === 0 ? '—' : show(n));
  const rows: Array<[string, (g: MemoryMetrics['withMemory']) => string]> = [
    ['Respostas do Inteligente', (g) => String(g.responses)],
    ['Arquivos lidos por resposta', (g) => cell(g.avgProjectReads, (n) => n.toLocaleString('pt-BR'), g.responses)],
    ['Instrução por pedaço (caracteres)', (g) => cell(g.avgPiecePromptChars, (n) => Math.round(n).toLocaleString('pt-BR'), g.teamResponses)],
    ['Refeitas com “Gerar de novo”', (g) => cell(g.regenerateRate, (n) => `${Math.round(n * 100)}%`, g.responses)],
    ['Memória por mensagem (caracteres)', (g) => cell(g.avgMemoryChars, (n) => Math.round(n).toLocaleString('pt-BR'), g.responses)],
  ];

  return (
    <div className="mt-4 rounded-xl border border-ink-800 p-3.5">
      <p className="flex items-center gap-2 text-sm font-medium text-ink-100">
        Memória do projeto
        <span className="rounded-full bg-ink-800 px-2 py-0.5 text-xs text-ink-300">
          {memory && memory.entries > 0 ? `${memory.entries} ${memory.entries === 1 ? 'anotação' : 'anotações'}` : 'ainda vazia'}
        </span>
      </p>
      <p className="mt-1 text-sm text-ink-400">
        Fica em <code className="font-mono text-xs text-steel-300">.vibeforge/memoria.md</code> e vai junto com o Inteligente e
        a equipe; o Rápido não recebe. Diga “lembra que…” ou “esquece…” no chat. O arquivo só muda dentro das branches que
        a equipe entrega, e você pode editar à mão: o que você escreve vence.
      </p>

      {memory && memory.pending > 0 && (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-ink-300">
            {memory.pending} {memory.pending === 1 ? 'pedido seu espera' : 'pedidos seus esperam'} a próxima entrega. Já valem nas
            respostas.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(api.saveMemory)}
            className="shrink-0 rounded-xl border border-forge-500/50 px-4 py-2.5 text-sm text-forge-300 transition hover:bg-forge-500/10 disabled:opacity-50"
          >
            Salvar memória agora
          </button>
        </div>
      )}
      {memory && memory.mapFolders > 0 && (
        <div className="mt-3 flex flex-col gap-2 border-t border-ink-800 pt-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-ink-300">
            Mapa do projeto: {memory.mapDescribed} de {memory.mapFolders} {memory.mapFolders === 1 ? 'pasta descrita' : 'pastas descritas'}.
            <span className="block text-xs text-ink-400">
              As funções de cada pasta são lidas do código na hora. A frase de cada pasta é escrita pelo Groq ou pelo Gemini.
            </span>
          </p>
          {memory.mapDescribed < memory.mapFolders && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(api.buildMap)}
              className="shrink-0 rounded-xl border border-forge-500/50 px-4 py-2.5 text-sm text-forge-300 transition hover:bg-forge-500/10 disabled:opacity-50"
            >
              Montar mapa
            </button>
          )}
        </div>
      )}
      {note && (
        <p role="status" className={`mt-2 text-sm ${note.kind === 'ok' ? 'text-emerald-400' : 'text-red-300'}`}>
          {note.text}
        </p>
      )}

      {metrics && total > 0 && (
        <div className="mt-4">
          <p className="text-sm font-medium text-ink-100">Está economizando?</p>
          <p className="mt-0.5 text-xs text-ink-400">Respostas do Inteligente nos últimos 30 dias.</p>
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-400">
                <th className="py-1.5 pr-3 font-normal">Medida</th>
                <th className="py-1.5 pr-3 text-right font-normal">Com memória</th>
                <th className="py-1.5 text-right font-normal">Sem memória</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, value]) => (
                <tr key={label} className="border-t border-ink-800">
                  <td className="py-1.5 pr-3 text-ink-300">{label}</td>
                  <td className="py-1.5 pr-3 text-right font-mono text-xs text-ink-100">{value(metrics.withMemory)}</td>
                  <td className="py-1.5 text-right font-mono text-xs text-ink-100">{value(metrics.withoutMemory)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function HealthDot({ provider }: { provider: ProviderStatus }) {
  const health = provider.health;
  if (health && !health.ok) {
    // Vermelho só para o que realmente não dá para usar; amarelo para lentidão.
    const fatal = health.fatal;
    return (
      <span
        className={`h-2 w-2 shrink-0 rounded-full ${fatal ? 'bg-red-400' : 'bg-amber-400'}`}
        aria-label={fatal ? 'não dá para usar' : 'não respondeu ao teste'}
        title={health.error ?? ''}
      />
    );
  }
  return <Check size={15} className="shrink-0 text-emerald-400" aria-label="conectado" />;
}

const ROLES: Array<{ key: 'fast' | 'smart' | 'frontend'; title: string; description: string; icon: React.ReactNode }> = [
  { key: 'fast', title: 'Rápido', description: 'Mensagens simples, de preferência grátis', icon: <Zap size={16} className="text-forge-400" /> },
  { key: 'smart', title: 'Inteligente', description: 'Planejamento, código e problemas difíceis', icon: <Brain size={16} className="text-violet-300" /> },
  { key: 'frontend', title: 'Interface', description: 'Telas e componentes (ex.: Vercel v0)', icon: <Palette size={16} className="text-sky-300" /> },
];

function TeamSection({ settings, onSaved }: { settings: SettingsSnapshot; onSaved: (settings: SettingsSnapshot) => void }) {
  const { providers, routing, teamNotes } = settings;
  const ready = providers.filter((p) => p.ready);
  const [error, setError] = useState<string | null>(null);

  const change = async (role: 'fast' | 'smart' | 'frontend', value: string) => {
    setError(null);
    const next = {
      fast: routing.fast,
      smart: routing.smart,
      frontend: routing.frontend,
      workers: routing.workers,
      [role]: (value || null) as ProviderId | null,
    };
    if (role !== 'frontend' && next.fast && next.fast === next.smart) {
      const other = role === 'fast' ? 'smart' : 'fast';
      next[other] = routing[role];
    }
    try {
      onSaved(await api.saveRouting(next));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const changeWorkers = async (workers: number) => {
    setError(null);
    try {
      onSaved(await api.saveRouting({ fast: routing.fast, smart: routing.smart, frontend: routing.frontend, workers }));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const auto = async () => {
    setError(null);
    try {
      onSaved(await api.autoTeam());
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <section className="px-6 pt-5 pb-6" aria-labelledby="team-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="team-title" className="flex items-center gap-2 font-medium">
          Seu time
          {routing.auto && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/10 px-2 py-0.5 text-xs text-emerald-300">
              <Sparkles size={11} /> montado automaticamente
            </span>
          )}
        </h3>
        {!routing.auto && (
          <button
            onClick={auto}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ink-700 px-3 py-1.5 text-xs text-ink-300 transition hover:border-forge-500/50 hover:text-ink-100"
          >
            <Sparkles size={13} className="text-forge-400" /> Montar automaticamente
          </button>
        )}
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {ROLES.map((role) => {
          const id = `role-${role.key}`;
          // Especialistas em interface só aparecem no papel de interface.
          const options = role.key === 'frontend' ? ready : ready.filter((p) => !p.profile?.skills.includes('frontend'));
          return (
            <div key={role.key} className="rounded-xl border border-ink-800 bg-ink-850 p-3.5">
              <label htmlFor={id} className="flex items-center gap-2 text-sm font-medium">
                {role.icon}
                {role.title}
              </label>
              <p className="mt-0.5 mb-2.5 text-xs text-ink-400">{role.description}</p>
              <select
                id={id}
                value={routing[role.key] ?? ''}
                onChange={(e) => change(role.key, e.target.value)}
                disabled={ready.length === 0}
                className="w-full rounded-lg border border-ink-700 bg-ink-950 px-2.5 py-2 text-sm focus:border-forge-500/60 focus:outline-none disabled:opacity-50"
              >
                <option value="">Nenhum</option>
                {options.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
      </div>
      <div className="mt-5 border-t border-ink-700/60 pt-4">
        <label htmlFor="workers" className="text-sm font-medium text-ink-100">
          IAs trabalhando ao mesmo tempo
        </label>
        <p className="mt-1 text-sm text-ink-400">
          Quando o inteligente divide uma tarefa em pedaços, este é o número de IAs que executam de uma vez. Acima de
          quatro, coordenar custa mais do que economiza.
        </p>
        <div className="mt-2 flex gap-2">
          {[1, 2, 3, 4].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => void changeWorkers(n)}
              aria-pressed={routing.workers === n}
              className={`h-9 w-9 rounded-lg border text-sm font-medium transition ${
                routing.workers === n
                  ? 'border-forge-400 bg-forge-500/20 text-forge-300'
                  : 'border-ink-700 text-ink-300 hover:border-ink-600'
              }`}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
      {teamNotes.length > 0 && (
        <ul className="mt-4 space-y-1.5 text-sm text-ink-300">
          {teamNotes.map((note) => (
            <li key={note} className="flex gap-2">
              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ink-400" aria-hidden="true" />
              {note}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}

function ProviderInsights({ provider, onSaved }: { provider: ProviderStatus; onSaved: (s: SettingsSnapshot) => void }) {
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { profile, health, stats } = provider;
  if (!provider.ready) return null;

  const check = async () => {
    setChecking(true);
    setError(null);
    try {
      onSaved(await api.checkProvider(provider.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-ink-800 bg-ink-850 p-3.5 text-sm">
      {profile && (
        <p className="text-ink-300">
          <span className="text-ink-100">{profile.family}</span> · força {profile.strength}/5 · velocidade {profile.speed}/5
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {checking ? (
          <span className="text-ink-400">Testando...</span>
        ) : health ? (
          health.ok ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-300">
              <Activity size={14} /> Respondeu em {(health.latencyMs / 1000).toFixed(1)} s
            </span>
          ) : health.fatal ? (
            <span className="text-red-300">{health.error}</span>
          ) : (
            <span className="text-amber-300">{health.error} Mesmo assim ela continua no time.</span>
          )
        ) : (
          <span className="text-ink-400">Ainda não testado</span>
        )}
        <button
          type="button"
          onClick={check}
          disabled={checking}
          className="inline-flex items-center gap-1.5 text-xs text-forge-400 hover:text-forge-300 disabled:opacity-50"
        >
          <RefreshCw size={12} /> {health ? 'Testar de novo' : 'Testar agora'}
        </button>
      </div>
      {stats && stats.answers + stats.failures > 0 && (
        <p className="text-xs text-ink-400">
          {stats.answers} respostas · {stats.redone} refeitas · {stats.failures} falhas
          {stats.escalations > 0 && ` · pediu ajuda ${stats.escalations}x`}
          {stats.avgFirstTokenMs !== null && ` · começa a responder em ${(stats.avgFirstTokenMs / 1000).toFixed(1)} s`}
        </p>
      )}
      {error && <p className="text-xs text-red-300">{error}</p>}
    </div>
  );
}

function ProviderForm({ provider, onSaved }: { provider: ProviderStatus; onSaved: (s: SettingsSnapshot) => void }) {
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(provider.model ?? (provider.id === 'openrouter' ? 'openrouter/free' : ''));
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [paidAck, setPaidAck] = useState(false);
  const [extras, setExtras] = useState<string[]>(provider.models.slice(1));
  const [novoExtra, setNovoExtra] = useState('');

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
        extraModels: extras.filter((m) => m !== model.trim()),
        apiKey: apiKey.trim() || undefined,
        paidAcknowledged: provider.paid ? paidAck : undefined,
      });
      onSaved(result);
      setApiKey('');
      if (enabled) {
        // Teste rápido logo após conectar: confirma a chave e mede a velocidade para montar o time.
        setStatus({ kind: 'ok', text: `${provider.label} conectado. Testando...` });
        const checked = await api.checkProvider(provider.id);
        onSaved(checked);
        const health = checked.providers.find((p) => p.id === provider.id)?.health;
        setStatus(
          health?.ok || (health && !health.fatal)
            ? {
                kind: 'ok',
                text: health?.ok
                  ? `${provider.label} conectado e respondendo.`
                  : `${provider.label} conectado. O teste rápido não respondeu a tempo, mas ela segue no time.`,
              }
            : { kind: 'error', text: `${provider.label} foi salvo, mas não dá para usar: ${health?.error ?? 'sem detalhe'}` },
        );
      } else {
        setStatus({ kind: 'ok', text: `${provider.label} desativado.` });
      }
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

      <ModelPicker provider={provider} value={model} onChange={setModel} pendingKey={apiKey} />

      <div className="rounded-xl border border-ink-800 bg-ink-850 p-3.5">
        <p className="text-sm font-medium text-ink-100">Outros modelos liberados</p>
        <p className="mt-1 text-sm text-ink-400">
          O orquestrador troca entre eles conforme o peso da tarefa: o rápido para o que é simples, o forte só quando
          precisa. Sem nada aqui, esta IA usa só o modelo principal.
        </p>
        {extras.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2">
            {extras.map((m) => (
              <li key={m} className="flex items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 py-1 pl-2.5 pr-1.5 text-sm text-ink-200">
                <code className="font-mono text-xs">{m}</code>
                <button
                  type="button"
                  onClick={() => setExtras(extras.filter((x) => x !== m))}
                  aria-label={`Remover ${m}`}
                  className="rounded px-1 text-ink-400 transition hover:text-ink-100"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex gap-2">
          <input
            value={novoExtra}
            onChange={(e) => setNovoExtra(e.target.value)}
            placeholder="ID de outro modelo desta IA"
            className="min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 font-mono text-xs text-ink-100 placeholder:text-ink-400 focus:border-forge-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              const value = novoExtra.trim();
              if (!value || value === model.trim() || extras.includes(value) || extras.length >= 8) return;
              setExtras([...extras, value]);
              setNovoExtra('');
            }}
            className="shrink-0 rounded-lg border border-ink-700 px-3 py-2 text-sm text-ink-200 transition hover:border-ink-600 hover:text-ink-100"
          >
            Liberar
          </button>
        </div>
      </div>

      <ProviderInsights provider={provider} onSaved={onSaved} />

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
