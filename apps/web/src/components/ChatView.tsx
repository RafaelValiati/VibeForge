import { AlertTriangle, Anvil, Brain, Check, Copy, Hammer, Info, Menu, Plug, RefreshCw, Sparkles, Square, X, Zap } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ChatMessage, RoutingMode } from '@vibeforge/shared';
import type { StreamingState } from '../App';
import { Logo, Wordmark } from './Logo';
import { MalhoAtAnvil, MalhoHead } from './Malho';
import { TeamLive } from './TeamLive';
import { TeamPieces } from './TeamPieces';
import { TierBadge } from './TierBadge';

interface Props {
  messages: ChatMessage[];
  streaming: StreamingState | null;
  error: string | null;
  hasProvider: boolean;
  hasSmart: boolean;
  mode: RoutingMode;
  onModeChange: (mode: RoutingMode) => void;
  onSend: (content: string) => void;
  onRegenerate: () => void;
  onStop: () => void;
  onDismissError: () => void;
  /** Repete a última pergunta depois de um erro. Ausente quando não há o que repetir. */
  onRetry?: () => void;
  onOpenSettings: () => void;
  onOpenSidebar: () => void;
  panelOpen: boolean;
  onTogglePanel: () => void;
}

const SUGGESTIONS = [
  'Um app para guardar as receitas da família',
  'Um site para o meu pequeno negócio',
  'Um joguinho simples para o navegador',
];

export function ChatView(props: Props) {
  const { messages, streaming, error, hasProvider, hasSmart } = props;
  const [draft, setDraft] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const busy = streaming !== null;
  const empty = messages.length === 0 && !streaming;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, streaming?.text]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [draft]);

  const submit = (text = draft) => {
    const content = text.trim();
    if (!content || busy || !hasProvider) return;
    props.onSend(content);
    setDraft('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <main className="relative flex min-w-0 flex-1 flex-col bg-ink-950">
      <header className="flex items-center gap-3 px-4 py-3 md:px-6">
        <button
          onClick={props.onOpenSidebar}
          className="rounded-lg p-1.5 text-ink-300 hover:bg-ink-800 md:hidden"
          aria-label="Abrir conversas"
        >
          <Menu size={20} />
        </button>
        <span className="flex items-center gap-2 md:hidden">
          <Logo size={24} />
          <Wordmark />
        </span>
        <div className="ml-auto flex items-center gap-1">
          <TeamLive />
        {!empty && (
          <button
            onClick={props.onTogglePanel}
            aria-pressed={props.panelOpen}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm transition ${
              props.panelOpen ? 'bg-ink-800 text-ink-100' : 'text-ink-400 hover:bg-ink-850 hover:text-ink-100'
            }`}
          >
            <Anvil size={16} className="text-forge-500" />
            Na bigorna
          </button>
        )}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 pt-2 pb-8 md:px-8">
          {empty ? (
            <EmptyState hasProvider={hasProvider} onPick={submit} onOpenSettings={props.onOpenSettings} />
          ) : (
            <ol className="space-y-8" aria-live="polite">
              {messages
                .filter((m) => m.id !== streaming?.replacedMessageId)
                .map((m, i, list) => (
                  <MessageItem
                    key={m.id}
                    message={m}
                    canUpgrade={!busy && hasSmart && i === list.length - 1 && m.role === 'assistant' && m.tier === 'fast'}
                    onUpgrade={props.onRegenerate}
                  />
                ))}
              {streaming && (
                <li className="flex gap-4">
                  <MalhoHead size={30} working />
                  <div className="min-w-0 flex-1">
                    {streaming.route && (
                      <div className="mb-2">
                        <TierBadge tier={streaming.route.tier} provider={streaming.route.provider} reason={streaming.route.reason} live />
                      </div>
                    )}
                    <TeamPieces pieces={streaming.pieces} />
                    {streaming.notices.map((n, i) => (
                      <p key={i} className="mb-2 flex items-start gap-1.5 text-xs text-ink-400">
                        <Info size={13} className="mt-px shrink-0" />
                        {n}
                      </p>
                    ))}
                    <div className="prose-chat text-ink-100">
                      {streaming.text ? (
                        <Markdown remarkPlugins={[remarkGfm]}>{streaming.text}</Markdown>
                      ) : (
                        <Thinking reasoning={streaming.thinking} />
                      )}
                    </div>
                  </div>
                </li>
              )}
            </ol>
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      <div className="mx-auto w-full max-w-3xl px-4 pb-5 md:px-8">
        {error && (
          <div
            role="alert"
            className="mb-3 flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200"
          >
            <AlertTriangle size={17} className="mt-0.5 shrink-0 text-red-400" />
            <span className="flex-1">{error}</span>
            {props.onRetry && !busy && (
              <button
                onClick={props.onRetry}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-red-400/40 px-2.5 py-1 font-medium text-red-100 transition hover:bg-red-400/10"
              >
                <RefreshCw size={13} />
                Tentar de novo
              </button>
            )}
            <button onClick={props.onDismissError} className="text-red-300 hover:text-red-100" aria-label="Fechar aviso">
              <X size={16} />
            </button>
          </div>
        )}
        <div className="rounded-2xl border border-ink-700 bg-ink-900 p-2 shadow-[0_8px_40px_-12px] shadow-black/60 transition focus-within:border-forge-500/50">
          <label htmlFor="composer" className="sr-only">
            Mensagem para o VibeForge
          </label>
          <textarea
            id="composer"
            ref={inputRef}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            disabled={!hasProvider}
            placeholder={hasProvider ? 'Conte sua ideia ou faça uma pergunta...' : 'Conecte uma IA para começar'}
            className="block max-h-[220px] w-full resize-none bg-transparent px-3 py-2.5 text-[15px] leading-relaxed text-ink-100 placeholder:text-ink-400 focus:outline-none focus-visible:outline-none disabled:cursor-not-allowed"
          />
          <div className="flex items-center justify-between gap-2 px-1 pt-1">
            <ModeSelector mode={props.mode} onChange={props.onModeChange} hasSmart={hasSmart} />
            {busy ? (
              <button
                onClick={props.onStop}
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink-700 text-ink-100 transition hover:bg-ink-600"
                aria-label="Parar resposta"
              >
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button
                onClick={() => submit()}
                disabled={!draft.trim() || !hasProvider}
                className="forge-gradient flex h-9 w-9 items-center justify-center rounded-xl text-ink-950 transition hover:brightness-110 disabled:opacity-30 disabled:hover:brightness-100"
                aria-label="Enviar mensagem"
              >
                <Hammer size={17} strokeWidth={2.4} />
              </button>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

function EmptyState({
  hasProvider,
  onPick,
  onOpenSettings,
}: {
  hasProvider: boolean;
  onPick: (text: string) => void;
  onOpenSettings: () => void;
}) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center text-center">
      <div className="forge-floor relative w-full max-w-md rounded-[28px] px-6 pt-2">
        <MalhoAtAnvil className="mx-auto h-auto w-72" />
      </div>
      <div className="relative mt-4 max-w-md rounded-2xl border border-ink-700 bg-ink-900 px-5 py-3.5 text-left">
        <span
          className="absolute -top-2 left-1/2 h-4 w-4 -translate-x-1/2 rotate-45 border-t border-l border-ink-700 bg-ink-900"
          aria-hidden="true"
        />
        <p className="font-display text-[15px] text-ink-100">
          {hasProvider
            ? 'Opa! Eu sou o Malho. Me conta a sua ideia do seu jeito: eu pergunto o que faltar e a gente forja junto.'
            : 'Opa! Eu sou o Malho. Antes de acender a forja, conecte pelo menos uma IA.'}
        </p>
      </div>
      <h1 className="font-display mt-8 text-[34px] leading-tight font-bold tracking-tight md:text-[42px]">
        O que vamos forjar hoje?
      </h1>
      {hasProvider ? (
        <div className="mt-6 flex max-w-2xl flex-wrap justify-center gap-2">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              onClick={() => onPick(s)}
              className="rounded-full border border-ink-700 bg-ink-900 px-4 py-2 text-sm text-ink-300 transition hover:border-forge-500/60 hover:text-ink-100"
            >
              {s}
            </button>
          ))}
        </div>
      ) : (
        <button
          onClick={onOpenSettings}
          className="forge-gradient mt-6 flex items-center gap-2 rounded-xl px-5 py-3 font-medium text-ink-950 transition hover:brightness-110"
        >
          <Plug size={18} />
          Conectar uma IA
        </button>
      )}
    </div>
  );
}

function MessageItem({
  message,
  canUpgrade,
  onUpgrade,
}: {
  message: ChatMessage;
  canUpgrade: boolean;
  onUpgrade: () => void;
}) {
  if (message.role === 'user') {
    return (
      <li className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-ink-800 px-4 py-2.5 whitespace-pre-wrap text-ink-100">
          {message.content}
        </div>
      </li>
    );
  }
  return (
    <li className="group flex gap-4">
      <AssistantAvatar />
      <div className="min-w-0 flex-1">
        <div className="prose-chat text-ink-100">
          <Markdown remarkPlugins={[remarkGfm]}>{message.content}</Markdown>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {message.tier && <TierBadge tier={message.tier} provider={message.provider} reason={message.routeReason} />}
          {!message.tier && message.routeReason && (
            // Resposta do próprio VibeForge (ex.: "lembra que..."): nenhuma IA foi chamada.
            <span className="rounded-full border border-ink-700 px-2.5 py-0.5 text-xs text-ink-400">{message.routeReason}</span>
          )}
          <CopyButton text={message.content} />
          {canUpgrade && (
            <button
              onClick={onUpgrade}
              className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/30 px-2.5 py-0.5 text-xs text-violet-200 transition hover:bg-violet-400/10"
            >
              <Sparkles size={12} />
              Refazer com o inteligente
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // área de transferência indisponível
    }
  };
  return (
    <button
      onClick={copy}
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs text-ink-400 transition hover:bg-ink-800 hover:text-ink-100"
      aria-label="Copiar resposta"
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
      {copied ? 'Copiado' : 'Copiar'}
    </button>
  );
}

const MODES: Array<{ value: RoutingMode; label: string; icon: typeof Zap; hint: string }> = [
  { value: 'auto', label: 'Auto', icon: RefreshCw, hint: 'O VibeForge escolhe o modelo certo para cada mensagem' },
  { value: 'fast', label: 'Rápido', icon: Zap, hint: 'Sempre o modelo rápido e barato' },
  { value: 'smart', label: 'Inteligente', icon: Brain, hint: 'Sempre o modelo mais forte' },
];

function ModeSelector({
  mode,
  onChange,
  hasSmart,
}: {
  mode: RoutingMode;
  onChange: (mode: RoutingMode) => void;
  hasSmart: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="Qual modelo responde" className="flex rounded-xl bg-ink-850 p-0.5">
      {MODES.map(({ value, label, icon: Icon, hint }) => {
        const disabled = value !== 'fast' && !hasSmart && value !== 'auto';
        const selected = mode === value;
        return (
          <button
            key={value}
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            title={disabled ? 'Configure um modelo inteligente para usar' : hint}
            onClick={() => onChange(value)}
            className={`flex items-center gap-1.5 rounded-[10px] px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
              selected ? 'bg-ink-700 text-ink-100 shadow-sm' : 'text-ink-400 hover:text-ink-100'
            }`}
          >
            <Icon size={13} className={selected ? (value === 'smart' ? 'text-violet-300' : 'text-forge-400') : ''} />
            <span className={value === 'auto' ? '' : 'hidden sm:inline'}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

function AssistantAvatar() {
  return (
    <div className="mt-0.5 shrink-0">
      <MalhoHead size={30} />
    </div>
  );
}

function Thinking({ reasoning }: { reasoning: boolean }) {
  return (
    <span className="font-display text-ink-400">
      {reasoning ? 'O Malho está pensando antes de responder...' : 'O Malho está martelando a resposta...'}
    </span>
  );
}
