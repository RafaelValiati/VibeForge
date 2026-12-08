import { AlertTriangle, ArrowUp, Menu, Plug, Square, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { PROVIDER_INFO, type ChatMessage } from '@vibeforge/shared';
import type { StreamingState } from '../App';
import { Logo } from './Logo';

interface Props {
  messages: ChatMessage[];
  streaming: StreamingState | null;
  error: string | null;
  hasProvider: boolean;
  onSend: (content: string) => void;
  onStop: () => void;
  onDismissError: () => void;
  onOpenSettings: () => void;
  onOpenSidebar: () => void;
}

const SUGGESTIONS = [
  'Quero criar um app para organizar as receitas da minha família',
  'Me ajuda a planejar um site para o meu pequeno negócio',
  'Tenho uma ideia de jogo simples, por onde começo?',
];

export function ChatView(props: Props) {
  const { messages, streaming, error, hasProvider } = props;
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
      <header className="flex items-center gap-3 border-b border-ink-800 px-4 py-3 md:hidden">
        <button
          onClick={props.onOpenSidebar}
          className="rounded-lg p-1.5 text-ink-300 hover:bg-ink-800"
          aria-label="Abrir conversas"
        >
          <Menu size={20} />
        </button>
        <span className="font-semibold">
          Vibe<span className="forge-text">Forge</span>
        </span>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 py-8 md:px-8">
          {empty ? (
            <EmptyState hasProvider={hasProvider} onPick={submit} onOpenSettings={props.onOpenSettings} />
          ) : (
            <ol className="space-y-8" aria-live="polite">
              {messages.map((m) => (
                <MessageItem key={m.id} message={m} />
              ))}
              {streaming && (
                <li className="flex gap-4">
                  <AssistantAvatar />
                  <div className="prose-chat min-w-0 flex-1 text-ink-100">
                    {streaming.text ? (
                      <Markdown remarkPlugins={[remarkGfm]}>{streaming.text}</Markdown>
                    ) : (
                      <Thinking />
                    )}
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
            className="block max-h-[220px] w-full resize-none bg-transparent px-3 py-2.5 text-[15px] leading-relaxed text-ink-100 placeholder:text-ink-400 focus:outline-none disabled:cursor-not-allowed"
          />
          <div className="flex items-center justify-between px-2 pt-1">
            <span className="hidden text-xs text-ink-400 sm:inline">Enter envia · Shift+Enter quebra linha</span>
            <span className="sm:hidden" />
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
                <ArrowUp size={18} strokeWidth={2.5} />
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
    <div className="flex min-h-[55vh] flex-col items-center justify-center text-center">
      <div className="relative mb-6">
        <div className="forge-gradient absolute inset-0 rounded-full opacity-30 blur-2xl" aria-hidden="true" />
        <Logo size={56} />
      </div>
      <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
        O que vamos <span className="forge-text">construir</span> hoje?
      </h1>
      <p className="mt-3 max-w-md text-ink-300">
        Conte sua ideia do seu jeito. Eu faço perguntas, explico cada decisão e acompanho o projeto com você.
      </p>
      {hasProvider ? (
        <div className="mt-8 grid w-full max-w-xl gap-2.5">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              onClick={() => onPick(s)}
              className="rounded-xl border border-ink-800 bg-ink-900 px-4 py-3 text-left text-sm text-ink-300 transition hover:border-forge-500/50 hover:text-ink-100"
            >
              {s}
            </button>
          ))}
        </div>
      ) : (
        <button
          onClick={onOpenSettings}
          className="forge-gradient mt-8 flex items-center gap-2 rounded-xl px-5 py-3 font-medium text-ink-950 transition hover:brightness-110"
        >
          <Plug size={18} />
          Conectar uma IA
        </button>
      )}
    </div>
  );
}

function MessageItem({ message }: { message: ChatMessage }) {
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
    <li className="flex gap-4">
      <AssistantAvatar />
      <div className="min-w-0 flex-1">
        <div className="prose-chat text-ink-100">
          <Markdown remarkPlugins={[remarkGfm]}>{message.content}</Markdown>
        </div>
        {message.provider && (
          <p className="mt-2 text-xs text-ink-400">
            {PROVIDER_INFO[message.provider].label} · {message.model}
          </p>
        )}
      </div>
    </li>
  );
}

function AssistantAvatar() {
  return (
    <div className="mt-0.5 shrink-0">
      <Logo size={28} />
    </div>
  );
}

function Thinking() {
  return (
    <span className="inline-flex items-center gap-1.5 text-ink-400" aria-label="Pensando">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-forge-400" />
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-forge-400 [animation-delay:150ms]" />
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-forge-400 [animation-delay:300ms]" />
    </span>
  );
}
