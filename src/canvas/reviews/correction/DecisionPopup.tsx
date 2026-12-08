import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { answerDecision, listenCorrectionAlerts, listenCorrectionUpdated, readCorrection } from "./correctionApi";
import type { Alerte, AlerteOption, CorrectionRecord } from "./types";

export const DECISION_REOPEN_EVENT = "swarmify:decision-reopen";

// Même mécanisme de focus que ConfirmDialog (non exporté par ce module).
const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function trapTab(e: KeyboardEvent, card: HTMLElement) {
  const focusables = card.querySelectorAll<HTMLElement>(FOCUSABLE);
  if (focusables.length === 0) {
    e.preventDefault();
    card.focus();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  const outside = active === card || !card.contains(active);
  if (e.shiftKey && (active === first || outside)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || outside)) {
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
  const [pendingOptionId, setPendingOptionId] = useState<string | null>(null);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const shownRef = useRef<Alerte | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const messageId = useId();
  const answering = pendingOptionId !== null;

  // Une réponse en vol ne doit pas toucher une popup ouverte depuis (identité de l'alerte comparée).
  const display = useCallback((next: Alerte | null) => {
    if (next !== null && shownRef.current === null) {
      const active = document.activeElement;
      returnFocusRef.current = active instanceof HTMLElement ? active : null;
    }
    shownRef.current = next;
    setAlerte(next);
    setPendingOptionId(null);
    setAnswerError(null);
  }, []);

  const close = useCallback(() => {
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    display(null);
    if (target?.isConnected) target.focus();
  }, [display]);

  useEffect(() => {
    if (answering) cardRef.current?.focus();
  }, [answering]);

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
      if (alerteDecisionOuverte(next) === undefined) close();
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

    const onReopen = (e: Event) => {
      if ((e as CustomEvent<{ reviewId: string }>).detail?.reviewId !== reviewId) return;
      if (shownRef.current !== null) return;
      const eventsAvant = scope.events;
      readCorrection(workspaceId, reviewId).then(
        (record) => {
          if (scope.stopped || scope.events !== eventsAvant || record === null) return;
          const ouverte = alerteDecisionOuverte(record);
          if (ouverte !== undefined) display(ouverte);
        },
        (err: unknown) => console.error("Relecture de la décision impossible :", err),
      );
    };
    window.addEventListener(DECISION_REOPEN_EVENT, onReopen);

    return () => {
      scope.stopped = true;
      unlistenAlerts?.();
      unlistenUpdated?.();
      window.removeEventListener(DECISION_REOPEN_EVENT, onReopen);
    };
  }, [workspaceId, reviewId, display, close]);

  useEffect(() => () => {
    const target = returnFocusRef.current;
    if (target?.isConnected) target.focus();
  }, []);

  useEffect(() => {
    if (alerte === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !answering) close();
      if (e.key === "Tab" && cardRef.current) trapTab(e, cardRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [alerte, answering, close]);

  function choose(target: Alerte, option: AlerteOption) {
    if (answering) return;
    setPendingOptionId(option.id);
    setAnswerError(null);
    answerDecision(workspaceId, reviewId, target.id ?? "", option.id).then(
      () => {
        if (shownRef.current === target) close();
      },
      (err: unknown) => {
        console.error("Réponse à la décision impossible :", err);
        if (shownRef.current !== target) return;
        setPendingOptionId(null);
        setAnswerError(`Réponse impossible : ${err instanceof Error ? err.message : String(err)}`);
      },
    );
  }

  if (alerte === null) return null;

  const options = alerte.options ?? [];
  const headerSecondaire = [alerte.question ? "Décision demandée" : null, alerte.agent]
    .filter(Boolean)
    .join(" · ");

  return createPortal(
    <div
      className="confirm-veil"
      onMouseDown={() => {
        if (!answering) close();
      }}
    >
      <div
        ref={cardRef}
        className="confirm-card decision-card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={alerte.question ? `${titleId} ${messageId}` : messageId}
        aria-busy={answering}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {headerSecondaire && <p className="report-state">{headerSecondaire}</p>}
        <h2 id={titleId} className="decision-question">
          {alerte.question ?? "Décision demandée"}
        </h2>
        <p id={messageId} className="confirm-message">
          {alerte.message}
        </p>
        {answerError && (
          <p role="alert" className="report-message report-error">
            {answerError}
          </p>
        )}
        <div className="confirm-actions decision-actions">
          {options.map((option, index) => (
            <button
              key={option.id}
              type="button"
              className="confirm-secondary"
              disabled={answering}
              autoFocus={index === 0}
              onClick={() => choose(alerte, option)}
            >
              {pendingOptionId === option.id ? "Envoi…" : option.libelle}
            </button>
          ))}
          <button
            type="button"
            className="confirm-cancel"
            disabled={answering}
            autoFocus={options.length === 0}
            onClick={() => close()}
          >
            Fermer
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
