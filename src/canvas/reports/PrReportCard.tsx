import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { NodeProps } from "@xyflow/react";
import { useBoardApi } from "../boardStore";
import { ConfirmDialog } from "../ConfirmDialog";
import { CardFrame } from "../cards/CardFrame";
import { errorMessage } from "../images";
import { REVIEW_POLL_MS, toReportContent, toReview, type RawReport, type ReviewRecord } from "../persistence";
import type { BoardNode, PrRef, ReportContent, ReviewState, Severity } from "../types";
import { closeReview, ReviewReloadError } from "./reportOps";
import { parseRapportPartial } from "./rapportParser";

const STATE_LABEL: Record<ReviewState, string> = {
  running: "review en cours",

  done: "terminée",
  error: "terminée avec erreur",
};

const SEVERITY_LABEL: Record<Severity, string> = {
  critique: "Critique",
  majeur: "Majeur",
  mineur: "Mineur",
  suggestion: "Suggestion",
};

function formatPrRef({ owner, repo, number }: PrRef): string {
  return `${owner}/${repo}#${number}`;
}

const TYPE_TICK_MS = 16;

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Révèle le texte caractère par caractère. Le pas grandit avec le retard, pour rattraper le rapport sans décrocher.
function useTypedLength(target: number, enabled: boolean): number {
  const [typed, setTyped] = useState(0);
  useEffect(() => {
    if (!enabled || typed >= target) return;
    const timer = setTimeout(() => {
      setTyped((current) => Math.min(target, current + Math.max(2, Math.ceil((target - current) / 20))));
    }, TYPE_TICK_MS);
    return () => clearTimeout(timer);
  }, [typed, target, enabled]);
  return enabled ? Math.min(typed, target) : target;
}

function ReportBody({ report, running }: { report: ReportContent; running: boolean }) {
  switch (report.kind) {
    case "ok":
      return (
        <>
          {report.title && <p className="report-title">{report.title}</p>}
          {report.intro && <p className="report-intro">{report.intro}</p>}
          {report.levels.length === 0 && !running && <p className="report-message">Aucun constat dans ce rapport.</p>}
          {report.levels.map((level) => (
            <section key={level.severity} className="report-level" data-severity={level.severity}>
              <h3>{SEVERITY_LABEL[level.severity]}</h3>
              <ul>
                {level.findings.map((finding, index) => (
                  <li key={index}>
                    {finding.location && (
                      <>
                        <code className="report-location">{finding.location}</code>{" "}
                      </>
                    )}
                    {finding.text}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      );
    case "malformed":
      return (
        <>
          <div role="alert" className="report-warning">
            Rapport mal formé : le contenu brut est affiché tel quel.
          </div>
          {report.raw && <pre className="report-raw">{report.raw}</pre>}
        </>
      );
    case "missing":
      // Placeholder posé à la création : le rapport n'existe pas encore tant que la revue tourne.
      if (running) {
        return (
          <div role="status" className="report-message">
            <p>Revue en cours…</p>
          </div>
        );
      }
      return (
        <div role="status" className="report-message">
          <p>Rapport introuvable.</p>
          <p>
            Chemin attendu : <code>{report.expectedPath}</code>
          </p>
        </div>
      );
    case "unreadable":
      return (
        <div role="alert" className="report-message report-error">
          <p>Rapport illisible.</p>
          <p>{report.reason}</p>
        </div>
      );
  }
}

export function PrReportCard({ id, data, selected }: NodeProps<BoardNode>) {
  const review = data.review;
  const store = useBoardApi();
  const state = review?.state;
  const reviewId = review?.reviewId;
  const [confirmClose, setConfirmClose] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState<string>();
  // Texte brut du rapport pendant qu'il s'écrit ; il alimente l'animation d'écriture.
  const [liveText, setLiveText] = useState<string>();
  const liveEnabled = state === "running" && liveText !== undefined && !prefersReducedMotion();
  const typedLength = useTypedLength(liveText?.length ?? 0, liveEnabled);

  async function close(target: string) {
    setClosing(true);
    setCloseError(undefined);
    try {
      const { workspaceId, updateCard } = store.getState();
      updateCard(id, { review: await closeReview(workspaceId, target) });
    } catch (err) {
      setCloseError(err instanceof ReviewReloadError ? err.message : `Impossible de clore la review : ${errorMessage(err)}`);
    } finally {
      setClosing(false);
    }
  }

  useEffect(() => {
    if (state !== "running") {
      setCloseError(undefined);
      setConfirmClose(false);
    }
  }, [state]);

  // Interroge la review tant qu'elle tourne. Une lecture échouée garde l'état précédent : nouvelle tentative au tick suivant.
  useEffect(() => {
    if (state !== "running" || reviewId === undefined) return;
    let inFlight = false;
    let stopped = false;
    const timer = setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const { workspaceId, updateCard, nodes } = store.getState();
        const { review: record, report } = await invoke<{ review: ReviewRecord; report: RawReport }>(
          "read_review_report",
          { workspaceId, reviewId },
        );
        if (stopped) return;
        setLiveText(report.kind === "text" ? report.raw : undefined);
        const next = { ...toReview(record), report: toReportContent(report) };
        // Une lecture identique ne réécrit pas le board, sinon la sauvegarde se déclencherait toutes les 2 s.
        const current = nodes.find((n) => n.id === id)?.data.review;
        if (JSON.stringify(current) === JSON.stringify(next)) return;
        updateCard(id, { review: next });
      } catch (err) {
        if (!stopped) console.error("Lecture du rapport de revue impossible :", err);
      } finally {
        inFlight = false;
      }
    }, REVIEW_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [state, reviewId, id, store]);

  return (
    <CardFrame id={id} data={data} selected={selected}>
      {review === undefined ? (
        <div role="status" className="nodrag nowheel report-body">
          <p className="report-message">Rapport introuvable.</p>
        </div>
      ) : (
        <>
          {confirmClose && review.state === "running" && (
            <ConfirmDialog
              title="Clore la review ?"
              message="La review sera annulée et passée en erreur (« annulée par l'utilisateur »). Elle ne peut pas être reprise."
              confirmLabel="Clore la review"
              onConfirm={() => {
                setConfirmClose(false);
                void close(review.reviewId);
              }}
              onCancel={() => setConfirmClose(false)}
            />
          )}
          <div className="report-header">
            <h2 className="report-ref">{formatPrRef(review.prRef)}</h2>
            <span className="report-state" data-state={review.state} aria-live="polite">
              {STATE_LABEL[review.state]}
            </span>
            {review.state === "running" && (
              <button
                type="button"
                className="nodrag report-close"
                disabled={closing}
                aria-busy={closing}
                aria-label={`Clore la review ${formatPrRef(review.prRef)}`}
                onClick={() => setConfirmClose(true)}
              >
                {closing ? "Annulation…" : "Clore"}
              </button>
            )}
          </div>
          {closeError && (
            <p role="alert" className="report-error-reason">
              {closeError}
            </p>
          )}
          <div className="nodrag nowheel report-body">
            {review.state === "error" && (
              <>
                {review.errorReason && <p className="report-error-reason">{review.errorReason}</p>}
                {review.failedReviewers.length > 0 && (
                  <ul className="report-failed-reviewers">
                    {review.failedReviewers.map((reviewer) => (
                      <li key={reviewer.name}>
                        <strong>{reviewer.name}</strong> : {reviewer.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <ReportBody
              report={liveEnabled && liveText !== undefined ? parseRapportPartial(liveText, typedLength) : review.report}
              running={review.state === "running"}
            />
            {liveEnabled && <span className="report-caret" aria-hidden="true" />}
          </div>
        </>
      )}
    </CardFrame>
  );
}
