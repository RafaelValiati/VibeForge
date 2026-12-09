import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ChatMessage,
  ChatStreamEvent,
  Conversation,
  ProviderId,
  RoutingMode,
  SettingsSnapshot,
  TeamPiece,
  Tier,
} from '@vibeforge/shared';
import { api, streamChat, type ChatRequest } from './api';
import { ChatView } from './components/ChatView';
import { ForgePanel } from './components/ForgePanel';
import { SettingsDialog } from './components/SettingsDialog';
import { Sidebar } from './components/Sidebar';

export interface StreamingState {
  id: string;
  text: string;
  /** Resposta que será substituída (ao gerar de novo); fica escondida enquanto a nova chega. */
  replacedMessageId: string | null;
  route: { tier: Tier; provider: ProviderId; model: string; reason: string } | null;
  notices: string[];
  /** O modelo está raciocinando antes de escrever. */
  thinking: boolean;
  /** Pedaços em que o orquestrador dividiu o pedido. Vazio quando ele respondeu sozinho. */
  pieces: TeamPiece[];
}

const MODE_KEY = 'vibeforge.mode';
const PANEL_KEY = 'vibeforge.panel';

type PanelPref = 'auto' | 'open' | 'closed';

function loadPanelPref(): PanelPref {
  try {
    const saved = localStorage.getItem(PANEL_KEY);
    return saved === 'open' || saved === 'closed' ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

function useWideScreen() {
  const query = '(min-width: 1280px)';
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = () => setWide(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return wide;
}

function loadMode(): RoutingMode {
  try {
    const saved = localStorage.getItem(MODE_KEY);
    return saved === 'fast' || saved === 'smart' ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

export function App() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [settings, setSettings] = useState<SettingsSnapshot>({
    providers: [],
    routing: { fast: null, smart: null, frontend: null, auto: true, workers: 3 },
    project: null,
    teamNotes: [],
  });
  const [streaming, setStreaming] = useState<StreamingState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mode, setModeState] = useState<RoutingMode>(loadMode);
  const [panelPref, setPanelPref] = useState<PanelPref>(loadPanelPref);
  const wide = useWideScreen();
  const abortRef = useRef<AbortController | null>(null);
  const streamingRef = useRef<StreamingState | null>(null);

  const hasProvider = Boolean(settings.routing.fast || settings.routing.smart || settings.routing.frontend);
  const hasSmart = Boolean(settings.routing.smart);

  const setMode = useCallback((next: RoutingMode) => {
    setModeState(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // preferência só desta sessão
    }
  }, []);

  const refreshConversations = useCallback(async () => {
    setConversations(await api.listConversations());
  }, []);

  useEffect(() => {
    Promise.all([api.listConversations(), api.getSettings()])
      .then(([convs, snapshot]) => {
        setConversations(convs);
        setSettings(snapshot);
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

  const update = (next: StreamingState | null) => {
    streamingRef.current = next;
    setStreaming(next);
  };

  const onEvent = useCallback(
    (event: ChatStreamEvent) => {
      const current = streamingRef.current;
      switch (event.type) {
        case 'start':
          if (event.userMessage) {
            const userMessage = event.userMessage;
            setMessages((list) => [...list, userMessage]);
            void refreshConversations();
          }
          update({
            id: event.assistantMessageId,
            text: '',
            replacedMessageId: event.replacedMessageId,
            route: null,
            notices: [],
            thinking: false,
            pieces: [],
          });
          break;
        case 'route':
          // Uma nova rota recomeça a resposta (escalada ou troca de provedor).
          if (current) {
            update({
              ...current,
              text: '',
              thinking: false,
              route: { tier: event.tier, provider: event.provider, model: event.model, reason: event.reason },
            });
          }
          break;
        case 'thinking':
          if (current) update({ ...current, thinking: true });
          break;
        case 'notice':
          if (current) update({ ...current, notices: [...current.notices, event.message] });
          break;
        case 'team':
          if (current) update({ ...current, pieces: event.pieces });
          break;
        case 'piece':
          if (current) {
            update({ ...current, pieces: current.pieces.map((p) => (p.id === event.piece.id ? event.piece : p)) });
          }
          break;
        case 'delta':
          if (current) update({ ...current, text: current.text + event.text, thinking: false });
          break;
        case 'done':
          setMessages((list) => [...list.filter((m) => m.id !== current?.replacedMessageId), event.message]);
          update(null);
          break;
        case 'error':
          update(null);
          setError(event.message);
          break;
      }
    },
    [refreshConversations],
  );

  const run = useCallback(
    async (request: ChatRequest) => {
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        await streamChat(request, onEvent, controller.signal);
        // Interrompida: o que já chegou continua visível, mas não é salvo no servidor.
        const partial = streamingRef.current;
        if (partial?.text) {
          setMessages((list) => [
            ...list,
            {
              id: partial.id,
              conversationId: request.conversationId,
              role: 'assistant',
              content: `${partial.text}\n\n_(resposta interrompida)_`,
              provider: partial.route?.provider ?? null,
              model: partial.route?.model ?? null,
              tier: partial.route?.tier ?? null,
              routeReason: null,
              createdAt: Date.now(),
              attachments: [],
            },
          ]);
        }
      } catch (e) {
        setError((e as Error).message);
      } finally {
        update(null);
        abortRef.current = null;
        void refreshConversations();
      }
    },
    [onEvent, refreshConversations],
  );

  const send = useCallback(
    async (content: string, attachmentIds: string[] = []) => {
      setError(null);
      let conversationId = currentId;
      if (!conversationId) {
        try {
          const created = await api.createConversation();
          conversationId = created.id;
          setCurrentId(created.id);
          setConversations((list) => [created, ...list]);
        } catch (e) {
          setError((e as Error).message);
          return;
        }
      }
      await run({ kind: 'message', conversationId, content, mode, attachmentIds });
    },
    [currentId, mode, run],
  );

  const regenerate = useCallback(async () => {
    if (!currentId) return;
    setError(null);
    await run({ kind: 'regenerate', conversationId: currentId, mode: 'smart' });
  }, [currentId, run]);

  /** Repete a última pergunta depois de uma falha, sem o usuário ter que digitar de novo. */
  const retry = useCallback(async () => {
    if (!currentId) return;
    setError(null);
    await run({ kind: 'regenerate', conversationId: currentId, mode });
  }, [currentId, mode, run]);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  // O painel aparece sozinho em telas largas quando a conversa engrena; quem fechar, decide.
  const answerCount = messages.filter((m) => m.role === 'assistant').length;
  const panelOpen = panelPref === 'open' || (panelPref === 'auto' && wide && answerCount >= 2);
  const togglePanel = () => {
    const next: PanelPref = panelOpen ? 'closed' : 'open';
    setPanelPref(next);
    try {
      localStorage.setItem(PANEL_KEY, next);
    } catch {
      // preferência só desta sessão
    }
  };

  return (
    <div className="flex h-full overflow-hidden">
      <Sidebar
        conversations={conversations}
        currentId={currentId}
        settings={settings}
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
        hasProvider={hasProvider}
        hasSmart={hasSmart}
        mode={mode}
        onModeChange={setMode}
        onSend={send}
        onRegenerate={regenerate}
        onStop={stop}
        onDismissError={() => setError(null)}
        onRetry={messages.length > 0 ? retry : undefined}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenSidebar={() => setSidebarOpen(true)}
        panelOpen={panelOpen}
        onTogglePanel={togglePanel}
      />
      {panelOpen && (messages.length > 0 || streaming) && (
        <ForgePanel messages={messages} streaming={streaming} settings={settings} overlay={!wide} onClose={togglePanel} />
      )}
      {settingsOpen && (
        <SettingsDialog settings={settings} onClose={() => setSettingsOpen(false)} onSaved={setSettings} />
      )}
    </div>
  );
}
