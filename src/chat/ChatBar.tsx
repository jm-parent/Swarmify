import { useEffect, useState, type FormEvent } from "react";
import { Panel, useReactFlow } from "@xyflow/react";
import { useStore } from "zustand";
import { Square, Trash2 } from "lucide-react";
import { useBoardApi, useBoardStore } from "../canvas/boardStore";
import { useReorganizeWorkspace } from "../canvas/useReorganizeWorkspace";
import { FIT_PADDING_PX, RESET_ZOOM } from "../canvas/zoom";
import { setChatContext, getChatStore } from "./chatRegistry";
import { confirmationText } from "./chatStore";
import "./commands";
import { ConfirmDialog } from "../canvas/ConfirmDialog";

// Barre de demande au board. Le fil n'est pas affiché ici : il vit dans l'écran Historique.
export function ChatBar({ openImagePicker }: { openImagePicker: () => void }) {
  const board = useBoardApi();
  const workspaceId = useBoardStore((s) => s.workspaceId);
  const { screenToFlowPosition, fitView, zoomTo, getZoom, getInternalNode, setCenter } = useReactFlow();
  const reorganize = useReorganizeWorkspace();
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [sends, setSends] = useState(0);

  useEffect(() => {
    setChatContext(workspaceId, {
      store: board,
      screenCenter: () => screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }),
      fitView: () => fitView({ padding: FIT_PADDING_PX, duration: 200 }),
      resetZoom: () => zoomTo(RESET_ZOOM, { duration: 200 }),
      centerOn: (cardId, zoom) => {
        const node = getInternalNode(cardId);
        if (!node) return;
        const x = node.internals.positionAbsolute.x + (node.measured.width ?? 0) / 2;
        const y = node.internals.positionAbsolute.y + (node.measured.height ?? 0) / 2;
        setCenter(x, y, { zoom: zoom ?? getZoom(), duration: 200 });
      },
      setZoom: (zoom) => zoomTo(zoom, { duration: 200 }),
      reorganize,
      openImagePicker,
    });
  });

  const chat = getChatStore(workspaceId);
  const messages = useStore(chat, (s) => s.messages);
  const pending = useStore(chat, (s) => s.pending);
  const confirmation = useStore(chat, (s) => s.confirmation);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (chat.getState().send(text)) {
      setText("");
      setSends((n) => n + 1);
    }
  };

  return (
    <Panel position="bottom-center" className={`chat-dock${focused || text ? " open" : ""}`}>
      <form className="chat-bar" onSubmit={submit}>
        {pending ? (
          <div className="chat-thinking" role="status" aria-live="polite">
            <span className="chat-orb" aria-hidden="true" />
            <span className="chat-think-dot" aria-hidden="true" />
            <span className="chat-think-label">réfléchit</span>
            <span className="chat-bars" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
            <button
              type="button"
              className="chat-stop"
              aria-label="Arrêter la réflexion"
              title="Arrêter la réflexion"
              onClick={() => chat.getState().cancel()}
            >
              <Square size={11} fill="currentColor" />
            </button>
          </div>
        ) : (
          <>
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
                onClick={() => chat.getState().clear()}
              >
                <Trash2 size={16} />
              </button>
            )}
            <button
              key={sends}
              type="submit"
              className={`chat-send${sends > 0 ? " pulse" : ""}`}
              disabled={!text.trim()}
            >
              Envoyer
            </button>
          </>
        )}
      </form>
      {confirmation && (
        <ConfirmDialog
          title="Confirmer l'action"
          message={confirmationText(confirmation.targets)}
          confirmLabel="Confirmer"
          onConfirm={() => chat.getState().confirmPending()}
          onCancel={() => chat.getState().dismissConfirmation()}
        />
      )}
    </Panel>
  );
}

