import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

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

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  // Action intermédiaire, entre « Annuler » et la confirmation.
  secondaryLabel?: string;
  onSecondary?: () => void;
}

// Rendu dans le body : les nœuds du canvas sont transformés, ce qui casserait un positionnement fixe.
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
  secondaryLabel,
  onSecondary,
}: ConfirmDialogProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const hasSecondary = Boolean(secondaryLabel && onSecondary);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
      if (e.key === "Tab" && cardRef.current) trapTab(e, cardRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return createPortal(
    <div className="confirm-veil" onMouseDown={onCancel}>
      <div
        ref={cardRef}
        className="confirm-card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-message"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="confirm-title" className="confirm-title">{title}</h2>
        <p id="confirm-message" className="confirm-message">{message}</p>
        <div className={hasSecondary ? "confirm-actions confirm-actions--triple" : "confirm-actions"}>
          <button type="button" className="confirm-cancel" onClick={onCancel} autoFocus>
            Annuler
          </button>
          {hasSecondary && (
            <button type="button" className="confirm-secondary" onClick={onSecondary}>
              {secondaryLabel}
            </button>
          )}
          <button type="button" className="confirm-danger" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
