import { invoke } from "@tauri-apps/api/core";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { agentLogPath } from "../agentLog";
import { stripAnsi } from "./stripAnsi";
import { trapTab } from "./trapTab";

const POLL_MS = 1000;

type HistoryState =
  | { status: "loading" }
  | { status: "ready"; text: string }
  | { status: "error"; error: string };

interface CliHistoryModalProps {
  workspaceId: string;
  personId: string;
  title: string;
  onClose: () => void;
}

// Rendu dans le body, comme BriefModal, pour échapper au canvas transformé.
export function CliHistoryModal({ workspaceId, personId, title, onClose }: CliHistoryModalProps) {
  const [history, setHistory] = useState<HistoryState>({ status: "loading" });
  const cardRef = useRef<HTMLDivElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  // Vrai tant que l'utilisateur est en bas du journal : seule cette position suit les mises à jour.
  const stickToBottom = useRef(true);

  useEffect(() => {
    let stopped = false;
    let busy = false;
    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const path = await agentLogPath(workspaceId, personId);
        // ponytail: le journal entier est relu chaque seconde tant que la modale est ouverte. Plafond : coût proportionnel à la taille du journal. Mise à niveau : commande Rust qui renvoie taille et date, et ne lit que la fin du fichier.
        const text = await invoke<string>("read_agent_log", { path });
        if (!stopped) setHistory({ status: "ready", text: stripAnsi(text) });
      } catch (err) {
        if (!stopped) setHistory({ status: "error", error: String(err) });
      } finally {
        busy = false;
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [workspaceId, personId]);

  useLayoutEffect(() => {
    const pre = preRef.current;
    if (pre && stickToBottom.current) pre.scrollTop = pre.scrollHeight;
  }, [history]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab" && cardRef.current) trapTab(e, cardRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const onLogScroll = () => {
    const pre = preRef.current;
    if (pre) stickToBottom.current = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 4;
  };

  return createPortal(
    <div className="confirm-veil" onMouseDown={onClose}>
      <div
        ref={cardRef}
        className="confirm-card brief-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cli-history-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="cli-history-title" className="confirm-title">{title}</h2>
        {history.status === "ready" && history.text === "" && (
          <p className="confirm-message">Aucun échange pour l'instant</p>
        )}
        {history.status === "ready" && history.text !== "" && (
          <pre ref={preRef} className="brief-content" onScroll={onLogScroll}>
            {history.text}
          </pre>
        )}
        {history.status === "error" && (
          <>
            <p className="confirm-message">Historique indisponible</p>
            <p className="brief-path">{history.error}</p>
          </>
        )}
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" onClick={onClose} autoFocus>
            Fermer
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
