import { useEffect, useRef } from "react";
import { useStore } from "zustand";
import { getChatStore } from "./chatRegistry";

interface ChatHistoryProps {
  workspaceId: string;
  workspaceName: string;
  onBack: () => void;
}

// Écran plein : tout le fil du workspace, sans la barre de demande.
export function ChatHistory({ workspaceId, workspaceName, onBack }: ChatHistoryProps) {
  const chat = getChatStore(workspaceId);
  const messages = useStore(chat, (s) => s.messages);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  return (
    <section className="chat-history" aria-label="Historique du chat">
      <header className="chat-history-head">
        <button type="button" className="chat-history-back" onClick={onBack}>
          ← Retour au board
        </button>
        <h2 className="chat-history-title">Historique · {workspaceName}</h2>
      </header>
      {messages.length === 0 ? (
        <p className="chat-history-empty">Aucune demande pour ce workspace.</p>
      ) : (
        <ol ref={listRef} className="chat-history-list">
          {messages.map((m) => (
            <li key={m.id} className={`chat-msg ${m.role}`}>
              {m.text}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
