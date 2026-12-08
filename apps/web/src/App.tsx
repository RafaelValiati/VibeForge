import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage, Conversation, ProviderStatus } from '@vibeforge/shared';
import { api, sendMessage } from './api';
import { ChatView } from './components/ChatView';
import { SettingsDialog } from './components/SettingsDialog';
import { Sidebar } from './components/Sidebar';

export interface StreamingState {
  id: string;
  text: string;
}

export function App() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [streaming, setStreaming] = useState<StreamingState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const streamingRef = useRef<StreamingState | null>(null);

  const activeProvider = providers.find((p) => p.active && p.enabled && p.hasKey) ?? null;

  const refreshConversations = useCallback(async () => {
    setConversations(await api.listConversations());
  }, []);

  useEffect(() => {
    Promise.all([api.listConversations(), api.listProviders()])
      .then(([convs, provs]) => {
        setConversations(convs);
        setProviders(provs);
        if (convs[0]) setCurrentId(convs[0].id);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!currentId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    api
      .listMessages(currentId)
      .then((msgs) => !cancelled && setMessages(msgs))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [currentId]);

  const newConversation = useCallback(() => {
    abortRef.current?.abort();
    setCurrentId(null);
    setMessages([]);
    setError(null);
    setSidebarOpen(false);
  }, []);

  const send = useCallback(
    async (content: string) => {
      setError(null);
      let conversationId = currentId;
      try {
        if (!conversationId) {
          const created = await api.createConversation();
          conversationId = created.id;
          setCurrentId(created.id);
          setConversations((list) => [created, ...list]);
        }
        const controller = new AbortController();
        abortRef.current = controller;
        const targetId = conversationId;
        await sendMessage(
          targetId,
          content,
          (event) => {
            if (event.type === 'start') {
              setMessages((list) => [...list, event.userMessage]);
              streamingRef.current = { id: event.assistantMessageId, text: '' };
              void refreshConversations();
            } else if (event.type === 'delta' && streamingRef.current) {
              streamingRef.current = { ...streamingRef.current, text: streamingRef.current.text + event.text };
            } else if (event.type === 'done') {
              setMessages((list) => [...list, event.message]);
              streamingRef.current = null;
            } else if (event.type === 'error') {
              streamingRef.current = null;
              setError(event.message);
            }
            setStreaming(streamingRef.current);
          },
          controller.signal,
        );
        // Ao interromper, o que já chegou continua visível, mas não é salvo no servidor.
        const partial = streamingRef.current;
        if (partial?.text) {
          setMessages((list) => [
            ...list,
            {
              id: partial.id,
              conversationId: targetId,
              role: 'assistant',
              content: `${partial.text}\n\n_(resposta interrompida)_`,
              provider: null,
              model: null,
              createdAt: Date.now(),
            },
          ]);
        }
        streamingRef.current = null;
        setStreaming(null);
        await refreshConversations();
      } catch (e) {
        streamingRef.current = null;
        setStreaming(null);
        setError((e as Error).message);
      } finally {
        abortRef.current = null;
      }
    },
    [currentId, refreshConversations],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  return (
    <div className="flex h-full overflow-hidden">
      <Sidebar
        conversations={conversations}
        currentId={currentId}
        activeProvider={activeProvider}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onSelect={(id) => {
          setCurrentId(id);
          setError(null);
          setSidebarOpen(false);
        }}
        onNew={newConversation}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <ChatView
        messages={messages}
        streaming={streaming}
        error={error}
        hasProvider={Boolean(activeProvider)}
        onSend={send}
        onStop={stop}
        onDismissError={() => setError(null)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenSidebar={() => setSidebarOpen(true)}
      />
      {settingsOpen && (
        <SettingsDialog
          providers={providers}
          onClose={() => setSettingsOpen(false)}
          onSaved={setProviders}
        />
      )}
    </div>
  );
}
