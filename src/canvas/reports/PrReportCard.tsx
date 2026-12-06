import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { NodeProps } from "@xyflow/react";
import ReactMarkdown from "react-markdown";
import { useBoardApi, useBoardStore } from "../boardStore";
import { ConfirmDialog } from "../ConfirmDialog";
import { CardFrame } from "../cards/CardFrame";
import { errorMessage } from "../images";
import { REVIEW_POLL_MS, toReportContent, toReview, type RawReport, type ReviewRecord } from "../persistence";
import { reviewActivities, type AgentActivity } from "../reviews/agentActivity";
import { validatePlan } from "../reviews/planValidation";
import type { BoardNode, PrRef, ReportContent, ReviewState } from "../types";
import { closeReview, ReviewReloadError } from "./reportOps";
import { PublicationList } from "./PublicationList";
import { CorrectionReport } from "../reviews/correction/CorrectionReport";
import { DecisionPopup } from "../reviews/correction/DecisionPopup";

const STATE_LABEL: Record<ReviewState, string> = {
  running: "review en cours",

  done: "terminée",
  error: "terminée avec erreur",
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
    case "text":
      if (report.raw.trim() === "") {
        return <p className="report-message">{running ? "Rédaction du rapport…" : "Rapport vide."}</p>;
      }
      return (
        <div className="report-markdown">
          <ReactMarkdown>{report.raw}</ReactMarkdown>
        </div>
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

function AgentActivityList({ activities }: { activities: AgentActivity[] }) {
  if (activities.length === 0) return null;
  return (
    <ul className="report-activity" aria-label="Activité des agents">
      {activities.map((activity) => (
        <li key={activity.id} data-role={activity.role} data-tone={activity.tone}>
          <span className="report-activity-name">{activity.name}</span>
          <span className="report-activity-label">{activity.label}</span>
        </li>
      ))}
    </ul>
  );
}

export function PrReportCard({ id, data, selected }: NodeProps<BoardNode>) {
  const review = data.review;
  const store = useBoardApi();
  const signals = useBoardStore((s) => s.signals);
  const nodes = useBoardStore((s) => s.nodes);
  const state = review?.state;
  const reviewId = review?.reviewId;
  const [confirmClose, setConfirmClose] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState<string>();
  // Texte brut du rapport pendant qu'il s'écrit ; il alimente l'animation d'écriture.
  const [liveText, setLiveText] = useState<string>();
  const liveEnabled = state === "running" && liveText !== undefined && !prefersReducedMotion();
  const typedLength = useTypedLength(liveText?.length ?? 0, liveEnabled);
  // Reviewers du plan validé : la publication ne concerne que ces propositions.
  const [knownReviewers, setKnownReviewers] = useState<string[]>();
  // Plan du lancement absent ou invalide : les propositions ne peuvent pas être rattachées.
  const [planUnreadable, setPlanUnreadable] = useState(false);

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

  // Le plan a été validé au lancement de la review : le plateau n'est pas recontrôlé ici.
  useEffect(() => {
    setKnownReviewers(undefined);
    setPlanUnreadable(false);
    if (state === undefined || state === "running" || reviewId === undefined) return;
    let stopped = false;
    async function loadReviewers() {
      try {
        const raw = await invoke<string | null>("read_review_plan", {
          workspaceId: store.getState().workspaceId,
          reviewId,
        });
        const plan = raw === null ? undefined : validatePlan(raw, []);
        if (!stopped) {
          setKnownReviewers(plan?.ok ? plan.reviewers.map((r) => r.reviewer) : undefined);
          setPlanUnreadable(raw !== null && !plan?.ok);
        }
      } catch {
        if (!stopped) {
          setKnownReviewers(undefined);
          setPlanUnreadable(true);
        }
      }
    }
    void loadReviewers();
    return () => {
      stopped = true;
    };
  }, [state, reviewId, store]);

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
    <CardFrame id={id} data={data} selected={selected} resizable={false}>
      {review === undefined ? (
        <div role="status" className="nodrag report-body">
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
          <div className="nodrag report-body">
            {review.state === "running" && <AgentActivityList activities={reviewActivities(review, nodes, signals)} />}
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
              report={liveEnabled && liveText !== undefined ? { kind: "text", raw: liveText.slice(0, typedLength) } : review.report}
              running={review.state === "running"}
            />
            {liveEnabled && <span className="report-caret" aria-hidden="true" />}
            {knownReviewers === undefined && planUnreadable && review.state !== "running" && (
              <p role="alert" className="report-error-reason">
                Plan de review illisible : propositions non affichées
              </p>
            )}
            {knownReviewers !== undefined && review.state !== "running" && (
              <PublicationList
                reviewId={review.reviewId}
                knownReviewers={knownReviewers}
                canPublish={review.state === "done"}
              />
            )}
            <CorrectionReport workspaceId={store.getState().workspaceId} reviewId={review.reviewId} />
            <DecisionPopup workspaceId={store.getState().workspaceId} reviewId={review.reviewId} />
          </div>
        </>
      )}
    </CardFrame>
  );
}
