import { useEffect, useState } from "react";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { listenCorrectionUpdated, readCorrection } from "./correctionApi";
import { type Alerte, type ConstatStatus, type CorrectionRecord } from "./types";

const STATUS_LABEL: Record<ConstatStatus, string> = {
  a_traiter: "à traiter",
  corrige: "corrigé",
  ecarte: "écarté",
  echec: "échec",
};

const STATUS_ORDER: ConstatStatus[] = ["a_traiter", "corrige", "ecarte", "echec"];

const ALERTE_LABEL: Record<Alerte["kind"], string> = {
  decision: "Décision",
  blocage: "Blocage",
};

type CorrectionReportProps = {
  workspaceId: string;
  reviewId: string;
};

export function CorrectionReport({ workspaceId, reviewId }: CorrectionReportProps) {
  const [record, setRecord] = useState<CorrectionRecord | null>(null);

  useEffect(() => {
    let stopped = false;
    // Une mise à jour reçue avant la lecture initiale est plus récente que le résultat de la lecture.
    let received = false;
    let unlisten: UnlistenFn | undefined;
    setRecord(null);
    listenCorrectionUpdated((next) => {
      if (stopped || next.reviewId !== reviewId) return;
      received = true;
      setRecord(next);
    }).then(
      (fn) => {
        if (stopped) fn();
        else unlisten = fn;
      },
      (err: unknown) => console.error("Écoute du rapport de correction impossible :", err),
    );
    readCorrection(workspaceId, reviewId).then(
      (next) => {
        if (!stopped && !received) setRecord(next);
      },
      (err: unknown) => console.error("Lecture du rapport de correction impossible :", err),
    );
    return () => {
      stopped = true;
      unlisten?.();
    };
  }, [workspaceId, reviewId]);

  if (record === null) return null;

  return (
    <section className="correction-report" aria-label="Rapport de correction">
      <p className="publication-title">Correction : {record.state}</p>
      <p className="report-message">Cycles : {record.cycles}</p>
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
              Verdict : {record.controlReview.outcome.verdict} · points bloquants :{" "}
              {record.controlReview.outcome.blockingFindings}
            </p>
          )}
        </>
      )}
      {(record.alertes ?? []).map((alerte, index) => (
        <p
          key={index}
          role={alerte.kind === "blocage" ? "alert" : undefined}
          className={alerte.kind === "blocage" ? "report-message report-error" : "report-message"}
        >
          {ALERTE_LABEL[alerte.kind]} : {alerte.message}
        </p>
      ))}
    </section>
  );
}
