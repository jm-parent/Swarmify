import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { openUrl } from "@tauri-apps/plugin-opener";
import { STATUS_LABEL, type DashboardAction, type DashboardActionStatus, type ThreadProgress } from "./actionModel";
import { archiveAndRemove } from "./archiveAction";
import type { Constat, ConstatSeverity, ConstatStatus, ControlVerdict } from "../reviews/correction/types";
import type { ReportContent } from "../types";
import { animateDetailEnter } from "./dashboardMotion";
import { useDashboardStore } from "./dashboardStore";
import { formatDateHeure, formatDuree } from "./formatTime";

const SEVERITIES: readonly ConstatSeverity[] = ["bloquant", "majeur", "mineur", "information"];

// Une review encore en cours n'a pas encore de rapport : son absence n'est pas une anomalie.
const REPORT_EXPECTED_STATUSES: readonly DashboardActionStatus[] = ["terminée", "en erreur", "PR fermée"];

const FINDING_STATUS_LABEL: Record<ConstatStatus, string> = {
  a_traiter: "en attente",
  corrige: "corrigé",
  ecarte: "écarté",
  echec: "échec",
};

const VERDICT_LABEL: Record<ControlVerdict, string> = {
  green: "vert",
  red: "rouge",
};

function severityOf(constat: Constat): ConstatSeverity {
  return constat.severity ?? "information";
}

function formatLocation(constat: Pick<Constat, "path" | "line">): string {
  return `${constat.path}:${constat.line}`;
}

export function ActionDetail({
  workspaceId,
  action,
  progress,
  report,
}: {
  workspaceId: string;
  action: DashboardAction;
  progress?: ThreadProgress;
  report?: ReportContent;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (ref.current) animateDetailEnter(ref.current);
  }, []);

  const requestRefresh = useDashboardStore((s) => s.requestRefresh);
  const setLastArchivePath = useDashboardStore((s) => s.setLastArchivePath);
  const [confirming, setConfirming] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  // En cas d'échec, la confirmation reste ouverte pour réessayer ou annuler ; l'action n'est pas retirée.
  async function confirmArchive() {
    setLastArchivePath(null);
    setArchiving(true);
    setArchiveError(null);
    try {
      const archivePath = await archiveAndRemove(workspaceId, action.key);
      setConfirming(false);
      // Le chemin vit dans le store : ce composant est démonté dès que le rafraîchissement retire l'action.
      setLastArchivePath(archivePath);
      requestRefresh();
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : String(err));
    } finally {
      setArchiving(false);
    }
  }

  const locationById = new Map(action.constatList.map((constat) => [constat.id, formatLocation(constat)]));
  const reportUnavailable =
    action.correctionUnreadable ||
    (!action.reportAvailable && REPORT_EXPECTED_STATUSES.includes(action.status)) ||
    (action.reportAvailable && report !== undefined && report.kind !== "text");

  return (
    <article ref={ref} className="dashboard-action-detail">
      <header className="dashboard-action-detail__head">
        <h3 className="dashboard-action-detail__pr">
          #{action.prRef.number} {action.prRef.owner}/{action.prRef.repo}
          {action.prTitle && <> — {action.prTitle}</>}
        </h3>
        <span className="dashboard-action-detail__status">{STATUS_LABEL[action.status]}</span>
      </header>
      {reportUnavailable && (
        <p className="dashboard-action-detail__notice" role="status">
          rapport indisponible
        </p>
      )}
      {action.dismissed && <p className="dashboard-action-detail__dismissed">rapport ignoré</p>}

      <section className="dashboard-action-detail__section">
        <h4 className="dashboard-action-detail__heading">Liens GitHub</h4>
        <button
          type="button"
          className="dashboard-action-link"
          onClick={() => void openUrl(action.github.prUrl).catch(() => {})}
        >
          Voir la PR
        </button>
        <button
          type="button"
          className="dashboard-action-link"
          onClick={() => void openUrl(action.github.commentsUrl).catch(() => {})}
        >
          Voir les commentaires
        </button>
      </section>

      {action.archivable && (
        <section className="dashboard-action-detail__section">
          {confirming ? (
            <>
              <p className="dashboard-action-detail__meta">Archiver cette correction ?</p>
              <button
                type="button"
                className="dashboard-action-link"
                disabled={archiving}
                onClick={() => setConfirming(false)}
              >
                Annuler
              </button>
              <button
                type="button"
                className="dashboard-action-link"
                disabled={archiving}
                onClick={() => void confirmArchive()}
              >
                Confirmer
              </button>
            </>
          ) : (
            <button
              type="button"
              className="dashboard-action-link"
              onClick={() => {
                setArchiveError(null);
                setConfirming(true);
              }}
            >
              Archiver
            </button>
          )}
          {archiveError && (
            <p role="alert" className="dashboard-action-detail__error">
              {archiveError}
            </p>
          )}
        </section>
      )}

      {action.correctionActive && (
        <section className="dashboard-action-detail__section">
          <p className="dashboard-action-detail__meta">{"arrêter d'abord"}</p>
        </section>
      )}

      {(action.errorMessage || action.failedReviewers.length > 0) && (
        <section className="dashboard-action-detail__section">
          <h4 className="dashboard-action-detail__heading">Erreur</h4>
          {action.errorMessage && <p className="dashboard-action-detail__error">{action.errorMessage}</p>}
          {action.failedReviewers.length > 0 && (
            <ul>
              {action.failedReviewers.map((reviewer, index) => (
                <li key={index} className="dashboard-action-detail__error">
                  {`${reviewer.name} : ${reviewer.reason}`}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <details className="dashboard-action-detail__more">
        <summary>Détails</summary>
        <section className="dashboard-action-detail__section">
          <h4 className="dashboard-action-detail__heading">Progression PR</h4>
          {progress ? (
            <>
              <p className="dashboard-action-detail__meta">Commentaires publiés : {progress.commentaires}</p>
              <p className="dashboard-action-detail__meta">Réponses : {progress.reponses}</p>
              <p className="dashboard-action-detail__meta">Fils résolus : {progress.resolus}</p>
              <p className="dashboard-action-detail__meta">Fils en attente (estimation) : {progress.enAttente}</p>
              <p className="dashboard-action-detail__meta">
                Dernière lecture : {formatDateHeure(Date.parse(progress.lectureAt))}
              </p>
            </>
          ) : (
            <p className="dashboard-action-detail__empty">Progression non lue</p>
          )}
        </section>

        {action.reportAvailable && (report === undefined || report.kind === "text") && (
          <section className="dashboard-action-detail__section">
            <h4 className="dashboard-action-detail__heading">Rapport complet</h4>
            {report === undefined ? (
              <p className="dashboard-action-detail__empty">Chargement du rapport…</p>
            ) : (
              <div className="dashboard-action-detail__report report-markdown">
                <ReactMarkdown>{report.raw}</ReactMarkdown>
              </div>
            )}
          </section>
        )}

        <section className="dashboard-action-detail__section">
          <h4 className="dashboard-action-detail__heading">Constats</h4>
          <p className="dashboard-action-detail__counts">
            {SEVERITIES.map((severity) => `${severity} ${action.constats[severity]}`).join(" · ")}
          </p>
          {action.constatList.length === 0 ? (
            <p className="dashboard-action-detail__empty">Aucun constat</p>
          ) : (
            SEVERITIES.map((severity) => {
              const constats = action.constatList.filter((constat) => severityOf(constat) === severity);
              if (constats.length === 0) return null;
              return (
                <ul key={severity}>
                  {constats.map((constat) => (
                    <li key={constat.id} className="dashboard-action-detail__finding">
                      <span className="dashboard-action-detail__severity">{severity}</span>
                      <span className="dashboard-action-detail__location">{formatLocation(constat)}</span>
                      <span className="dashboard-action-detail__finding-status">{FINDING_STATUS_LABEL[constat.status]}</span>
                    </li>
                  ))}
                </ul>
              );
            })
          )}
        </section>

        <section className="dashboard-action-detail__section">
          <h4 className="dashboard-action-detail__heading">Décisions prises</h4>
          {action.decisions.length === 0 ? (
            <p className="dashboard-action-detail__empty">Aucune décision prise</p>
          ) : (
            <ul>
              {action.decisions.map((decision) => (
                <li key={decision.constatId} className="dashboard-action-detail__decision">
                  <span className="dashboard-action-detail__location">
                    {locationById.get(decision.constatId) ?? decision.constatId}
                  </span>
                  <span className="dashboard-action-detail__justification">{decision.justification}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="dashboard-action-detail__section">
          <h4 className="dashboard-action-detail__heading">Cycles et contrôle</h4>
          <p className="dashboard-action-detail__meta">
            Cycles : {action.cycles.used}/{action.cycles.max}
          </p>
          {action.verdict && (
            <p className="dashboard-action-detail__meta">Verdict de contrôle : {VERDICT_LABEL[action.verdict]}</p>
          )}
        </section>

        <section className="dashboard-action-detail__section">
          <h4 className="dashboard-action-detail__heading">Calendrier</h4>
          <p className="dashboard-action-detail__meta">Étape : {action.step}</p>
          <p className="dashboard-action-detail__meta">Démarrée {formatDateHeure(action.startedAt)}</p>
          {action.endedAt !== undefined && (
            <p className="dashboard-action-detail__meta">Fin {formatDateHeure(action.endedAt)}</p>
          )}
          <p className="dashboard-action-detail__meta">Durée {formatDuree(action.durationMs)}</p>
        </section>

        <section className="dashboard-action-detail__section">
          <h4 className="dashboard-action-detail__heading">Alertes ouvertes</h4>
          {action.alertes.length === 0 ? (
            <p className="dashboard-action-detail__empty">Aucune alerte ouverte</p>
          ) : (
            <ul>
              {action.alertes.map((alerte, index) => (
                <li key={index} className="dashboard-action-detail__alerte">
                  {alerte.message}
                </li>
              ))}
            </ul>
          )}
        </section>
      </details>
    </article>
  );
}
