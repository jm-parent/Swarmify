import { useEffect, useRef, useState } from "react";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { listenCorrectionUpdated, readCorrection, resumeCorrection } from "./correctionApi";
import { DECISION_REOPEN_EVENT } from "./DecisionPopup";
import { type Alerte, type ConstatStatus, type ControlVerdict, type CorrectionRecord, type CorrectionState } from "./types";

// États d'où `resume_correction` accepte la reprise (FR-026) ; `en attente` n'a pas de bouton ici.
export const RESUMABLE_STATES: CorrectionState[] = ["arrêtée", "alerte", "interrompue"];

const STATUS_LABEL: Record<ConstatStatus, string> = {
  a_traiter: "à traiter",
  corrige: "corrigé",
  ecarte: "écarté",
  echec: "échec",
};

const STATUS_ORDER: ConstatStatus[] = ["a_traiter", "corrige", "ecarte", "echec"];

const VERDICT_LABEL: Record<ControlVerdict, string> = {
  green: "vert",
  red: "rouge",
};

const ALERTE_LABEL: Record<Alerte["kind"], string> = {
  decision: "Décision",
  blocage: "Blocage",
};

type CorrectionReportProps = {
  workspaceId: string;
  reviewId: string;
};

// `stopped` passe à vrai au démontage ou au changement de review/workspace ; `updates` compte les mises à jour reçues.
type ReportScope = { stopped: boolean; updates: number };

export function CorrectionReport({ workspaceId, reviewId }: CorrectionReportProps) {
  const [record, setRecord] = useState<CorrectionRecord | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [resuming, setResuming] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const scopeRef = useRef<ReportScope | null>(null);

  useEffect(() => {
    // Une mise à jour reçue avant la lecture initiale est plus récente que le résultat de la lecture.
    const scope: ReportScope = { stopped: false, updates: 0 };
    scopeRef.current = scope;
    let unlisten: UnlistenFn | undefined;
    setRecord(null);
    setLoaded(false);
    setReadFailed(false);
    setResumeError(null);
    setResuming(false);
    listenCorrectionUpdated((next) => {
      if (scope.stopped || next.reviewId !== reviewId) return;
      scope.updates += 1;
      setRecord(next);
    }).then(
      (fn) => {
        if (scope.stopped) fn();
        else unlisten = fn;
      },
      (err: unknown) => console.error("Écoute du rapport de correction impossible :", err),
    );
    readCorrection(workspaceId, reviewId).then(
      (next) => {
        if (scope.stopped) return;
        setLoaded(true);
        if (scope.updates === 0) setRecord(next);
      },
      (err: unknown) => {
        console.error("Lecture du rapport de correction impossible :", err);
        if (!scope.stopped && scope.updates === 0) setReadFailed(true);
      },
    );
    return () => {
      scope.stopped = true;
      unlisten?.();
    };
  }, [workspaceId, reviewId, loadAttempt]);

  function resume() {
    const scope = scopeRef.current;
    if (scope === null) return;
    const updatesAtClick = scope.updates;
    // Le résultat d'une reprise est périmé si la review a changé ou si une mise à jour est arrivée depuis le clic.
    const superseded = () => scope.stopped || scope.updates !== updatesAtClick;
    setResuming(true);
    setResumeError(null);
    resumeCorrection(workspaceId, reviewId)
      .then(
        (next) => {
          if (!superseded()) setRecord(next);
        },
        (err: unknown) => {
          console.error("Reprise de la correction impossible :", err);
          if (!superseded()) setResumeError(err instanceof Error ? err.message : String(err));
        },
      )
      .finally(() => {
        if (!scope.stopped) setResuming(false);
      });
  }

  if (record === null) {
    if (!readFailed) {
      return loaded ? null : (
        <p role="status" className="report-message">
          Chargement de la correction…
        </p>
      );
    }
    return (
      <section className="correction-report" aria-label="Rapport de correction">
        <div role="alert" className="report-message report-error">
          <p>Correction illisible.</p>
          <p>Le fichier de correction ne peut pas être lu.</p>
        </div>
        <div className="publication-actions">
          <button
            type="button"
            className="nodrag publication-button"
            onClick={() => setLoadAttempt((attempt) => attempt + 1)}
          >
            Réessayer
          </button>
        </div>
      </section>
    );
  }

  const canResume =
    RESUMABLE_STATES.includes(record.state) &&
    !(record.alertes ?? []).some((alerte) => alerte.kind === "decision" && !alerte.reponse);

  return (
    <section className="correction-report" aria-label="Rapport de correction">
      <p className="confirm-title" aria-live="polite">
        Correction : {record.state}
      </p>
      {record.state === "terminée" && record.tasks.length === 0 && (
        <p role="status" className="report-message">
          Rien à corriger : aucun constat bloquant n'a été retenu.
        </p>
      )}
      {(record.alertes ?? []).map((alerte, index) => (
        <div
          key={index}
          role={alerte.kind === "blocage" ? "alert" : undefined}
          className={alerte.kind === "blocage" ? "report-message report-error" : "report-message"}
        >
          <p>
            {ALERTE_LABEL[alerte.kind]} : {alerte.message}
          </p>
          {alerte.question && <p>{alerte.question}</p>}
          {alerte.options && alerte.options.length > 0 && (
            <ul>
              {alerte.options.map((option) => (
                <li key={option.id}>{option.libelle}</li>
              ))}
            </ul>
          )}
          {alerte.reponse ? (
            <p>Réponse : {alerte.options?.find((option) => option.id === alerte.reponse)?.libelle ?? alerte.reponse}</p>
          ) : (
            alerte.kind === "decision" && (
              <>
                <p>En attente de réponse : voir la bannière de supervision</p>
                <button
                  type="button"
                  className="nodrag publication-button"
                  onClick={() =>
                    window.dispatchEvent(new CustomEvent(DECISION_REOPEN_EVENT, { detail: { reviewId } }))
                  }
                >
                  Répondre
                </button>
              </>
            )
          )}
        </div>
      ))}
      <p className="report-message">Cycles : {record.cycles}</p>
      {canResume && (
        <div className="publication-actions">
          <button
            type="button"
            className="nodrag publication-button"
            disabled={resuming}
            aria-busy={resuming}
            onClick={resume}
          >
            {resuming ? "Relance…" : "Relancer"}
          </button>
        </div>
      )}
      {resumeError && (
        <div role="alert" className="report-message report-error">
          {resumeError}
        </div>
      )}
      {record.triage.length > 0 && (
        <>
          <p className="publication-title">Triage</p>
          <ul>
            {STATUS_ORDER.map((status) => (
              <li key={status}>
                {STATUS_LABEL[status]} : {record.triage.filter((constat) => constat.status === status).length}
              </li>
            ))}
          </ul>
          <ul>
            {record.triage.map((constat) => (
              <li key={constat.id}>
                {constat.path}:{constat.line}
                {constat.severity && ` (${constat.severity})`} : {STATUS_LABEL[constat.status]}
              </li>
            ))}
          </ul>
        </>
      )}
      {record.tasks.length > 0 && (
        <>
          <p className="publication-title">Tâches</p>
          <ul>
            {record.tasks.map((tache) => (
              <li key={tache.id}>
                <strong>{tache.agent}</strong> : {tache.state}
                {tache.commitSha && <> <code>{tache.commitSha}</code></>}
              </li>
            ))}
          </ul>
        </>
      )}
      {record.rejected.length > 0 && (
        <>
          <p className="publication-title">Constats écartés</p>
          <ul>
            {record.rejected.map((entry) => (
              <li key={entry.constatId}>
                {entry.constatId} : {entry.justification}
              </li>
            ))}
          </ul>
        </>
      )}
      {record.controlReview && (
        <>
          <p className="publication-title">Revue de contrôle</p>
          <p className="report-message">
            {record.controlReview.status === "pending" ? "en attente" : "terminée"}
          </p>
          {record.controlReview.outcome && (
            <p className="report-message">
              Verdict : {VERDICT_LABEL[record.controlReview.outcome.verdict]} · constats à corriger :{" "}
              {record.controlReview.outcome.blockingFindings}
            </p>
          )}
        </>
      )}
    </section>
  );
}
