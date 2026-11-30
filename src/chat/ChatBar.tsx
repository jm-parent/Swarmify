import { useEffect, useRef, useState, type FormEvent } from "react";
import { Panel, useReactFlow } from "@xyflow/react";
import { useStore } from "zustand";
import { Trash2 } from "lucide-react";
import { useBoardApi, useBoardStore } from "../canvas/boardStore";
import { FIT_PADDING_PX, RESET_ZOOM } from "../canvas/zoom";
import { saveChat, onChatResult } from "./chatBridge";
import type { ChatContext } from "./commands";
import { createChatStore } from "./chatStore";
import "./commands";

// Barre de demande au board : une phrase, une réponse du moteur, puis les actions exécutées dans le fil.
export function ChatBar() {
  const board = useBoardApi();
  const workspaceId = useBoardStore((s) => s.workspaceId);
  const { screenToFlowPosition, fitView, zoomTo } = useReactFlow();
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [sends, setSends] = useState(0);

  const ctxRef = useRef<ChatContext | null>(null);
  useEffect(() => {
    ctxRef.current = {
      store: board,
      screenCenter: () => screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }),
      fitView: () => fitView({ padding: FIT_PADDING_PX, duration: 200 }),
      resetZoom: () => zoomTo(RESET_ZOOM, { duration: 200 }),
    };
  });

  const [chat] = useState(() => createChatStore(workspaceId, () => ctxRef.current as ChatContext));
  const messages = useStore(chat, (s) => s.messages);
  const pending = useStore(chat, (s) => s.pending);
  const threadRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const thread = threadRef.current;
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [messages.length]);

  useEffect(() => {
    chat.getState().hydrate();
    let active = true;
    let unlisten: (() => void) | undefined;
    onChatResult((payload) => chat.getState().receive(payload)).then((fn) => {
      if (active) unlisten = fn;
      else fn();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [chat]);

  // Le fil est sauvegardé après une courte pause, pour ne pas écrire à chaque caractère de réponse.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = chat.subscribe((state, previous) => {
      if (state.messages === previous.messages) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        saveChat(workspaceId, JSON.stringify(state.messages)).catch(() => {});
      }, 400);
    });
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, [chat, workspaceId]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (chat.getState().send(text)) {
      setText("");
      setSends((n) => n + 1);
    }
  };

  return (
    <Panel position="bottom-center" className={`chat-dock${focused || text ? " open" : ""}`}>
      {messages.length > 0 && (
        <ol ref={threadRef} className="chat-thread" aria-live="polite">
          {messages.map((m) => (
            <li key={m.id} className={`chat-msg ${m.role}`}>
              {m.text}
            </li>
          ))}
        </ol>
      )}
      <form className="chat-bar" onSubmit={submit}>
        <input
          className="chat-input"
          aria-label="Demande au board"
          placeholder="Demander une action au board…"
          value={text}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => setText(e.currentTarget.value)}
        />
        {messages.length > 0 && (
          <button
            type="button"
            className="chat-clear"
            aria-label="Effacer la conversation"
            title="Effacer la conversation"
            disabled={!!pending}
            onClick={() => chat.getState().clear()}
          >
            <Trash2 size={16} />
          </button>
        )}
        {pending ? (
          <button type="button" className="chat-cancel" onClick={() => chat.getState().cancel()}>
            Annuler
          </button>
        ) : (
          <button
            key={sends}
            type="submit"
            className={`chat-send${sends > 0 ? " pulse" : ""}`}
            disabled={!text.trim()}
          >
            Envoyer
          </button>
        )}
      </form>
    </Panel>
  );
}
