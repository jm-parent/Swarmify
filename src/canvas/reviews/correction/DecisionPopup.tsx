import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { answerDecision, listenCorrectionAlerts, listenCorrectionUpdated, readCorrection } from "./correctionApi";
import type { Alerte, AlerteOption, CorrectionRecord } from "./types";

// Même mécanisme de focus que ConfirmDialog (non exporté par ce module).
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

function alerteDecisionOuverte(record: CorrectionRecord): Alerte | undefined {
  return record.alertes?.find((alerte) => alerte.kind === "decision" && !alerte.reponse);
}

type DecisionPopupProps = {
  workspaceId: string;
  reviewId: string;
};

// `stopped` passe à vrai au démontage ou au changement de review/workspace ; `events` compte les événements reçus.
type DecisionScope = { stopped: boolean; events: number };

// Rendu dans le body : les nœuds du canvas sont transformés, ce qui casserait un positionnement fixe.
export function DecisionPopup({ workspaceId, reviewId }: DecisionPopupProps) {
  const [alerte, setAlerte] = useState<Alerte | null>(null);
  const [answering, setAnswering] = useState(false);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const shownRef = useRef<Alerte | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // Une réponse en vol ne doit pas toucher une popup ouverte depuis (identité de l'alerte comparée).
  const display = useCallback((next: Alerte | null) => {
    shownRef.current = next;
    setAlerte(next);
    setAnswering(false);
    setAnswerError(null);
  }, []);

  useEffect(() => {
    const scope: DecisionScope = { stopped: false, events: 0 };
    let unlistenAlerts: UnlistenFn | undefined;
    let unlistenUpdated: UnlistenFn | undefined;
    display(null);

    listenCorrectionAlerts((payload) => {
      if (scope.stopped || payload.reviewId !== reviewId || payload.kind !== "decision") return;
      scope.events += 1;
      display(payload);
    }).then(
      (fn) => {
        if (scope.stopped) fn();
        else unlistenAlerts = fn;
      },
      (err: unknown) => console.error("Écoute des alertes de correction impossible :", err),
    );

    listenCorrectionUpdated((next) => {
      if (scope.stopped || next.reviewId !== reviewId) return;
      scope.events += 1;
      if (alerteDecisionOuverte(next) === undefined) display(null);
    }).then(
      (fn) => {
        if (scope.stopped) fn();
        else unlistenUpdated = fn;
      },
      (err: unknown) => console.error("Écoute du rapport de correction impossible :", err),
    );

    // Une alerte ou une mise à jour reçue avant la lecture initiale est plus récente que la lecture.
    readCorrection(workspaceId, reviewId).then(
      (record) => {
        if (scope.stopped || scope.events > 0 || record === null) return;
        const ouverte = alerteDecisionOuverte(record);
        if (ouverte !== undefined) display(ouverte);
      },
      (err: unknown) => console.error("Lecture du rapport de correction impossible :", err),
    );

    return () => {
      scope.stopped = true;
      unlistenAlerts?.();
      unlistenUpdated?.();
    };
  }, [workspaceId, reviewId, display]);

  useEffect(() => {
    if (alerte === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") display(null);
      if (e.key === "Tab" && cardRef.current) trapTab(e, cardRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [alerte, display]);

  function choose(target: Alerte, option: AlerteOption) {
    if (answering) return;
    setAnswering(true);
    setAnswerError(null);
    answerDecision(workspaceId, reviewId, option.id).then(
      () => {
        if (shownRef.current === target) display(null);
      },
      (err: unknown) => {
        console.error("Réponse à la décision impossible :", err);
        if (shownRef.current !== target) return;
        setAnswering(false);
        setAnswerError(err instanceof Error ? err.message : String(err));
      },
    );
  }

  if (alerte === null) return null;

  return createPortal(
    <div className="confirm-veil" onMouseDown={() => display(null)}>
      <div
        ref={cardRef}
        className="confirm-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={answering}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id={titleId} className="confirm-title">
          Décision demandée
        </h2>
        <p className="confirm-message">{alerte.message}</p>
        {alerte.question && <p className="confirm-message">{alerte.question}</p>}
        {answerError && (
          <p role="alert" className="report-message report-error">
            {answerError}
          </p>
        )}
        <div className="confirm-actions">
          {(alerte.options ?? []).map((option) => (
            <button
              key={option.id}
              type="button"
              className="confirm-secondary"
              disabled={answering}
              onClick={() => choose(alerte, option)}
            >
              {option.libelle}
            </button>
          ))}
          <button type="button" className="confirm-cancel" disabled={answering} onClick={() => display(null)} autoFocus>
            Fermer
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
