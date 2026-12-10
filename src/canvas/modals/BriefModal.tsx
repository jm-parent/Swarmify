import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";

import type { CardData } from "../types";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Même piège que ConfirmDialog : la modale ne l'exporte pas, on le reprend tel quel.
function trapTab(e: KeyboardEvent, card: HTMLElement) {
  const focusables = card.querySelectorAll<HTMLElement>(FOCUSABLE);
  if (focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (e.shiftKey && (active === first || !card.contains(active))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || !card.contains(active))) {
    e.preventDefault();
    first.focus();
  }
}

// Le brief n'est pas stocké sur la carte : il vit dans le dossier de la revue.
// Sans dossier ni personId (orchestrateur de revue, dont le brief est un message), rien à lire.
export function briefPathOf(data: CardData): string | undefined {
  if (!data.reviewFolder || !data.personId) return undefined;
  // Le séparateur suit le dossier de la revue, pour rester cohérent avec son chemin.
  const sep = data.reviewFolder.includes("\\") ? "\\" : "/";
  return `${data.reviewFolder}${sep}briefs${sep}${data.personId}.md`;
}

type BriefState =
  | { status: "loading" }
  | { status: "ready"; text: string }
  | { status: "missing" };

interface BriefModalProps {
  briefPath: string;
  title: string;
  onClose: () => void;
}

// Lecture seule. Rendu dans le body, comme ConfirmDialog, pour échapper au canvas transformé.
export function BriefModal({ briefPath, title, onClose }: BriefModalProps) {
  const [brief, setBrief] = useState<BriefState>({ status: "loading" });
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    invoke<string>("read_text_file", { path: briefPath })
      .then((text) => {
        if (!cancelled) setBrief({ status: "ready", text });
      })
      .catch(() => {
        if (!cancelled) setBrief({ status: "missing" });
      });
    return () => {
      cancelled = true;
    };
  }, [briefPath]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab" && cardRef.current) trapTab(e, cardRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="confirm-veil" onMouseDown={onClose}>
      <div
        ref={cardRef}
        className="confirm-card brief-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="brief-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="brief-title" className="confirm-title">{title}</h2>
        {brief.status === "ready" && <pre className="brief-content">{brief.text}</pre>}
        {brief.status === "missing" && (
          <>
            <p className="confirm-message">Brief introuvable</p>
            <p className="brief-path">{briefPath}</p>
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
