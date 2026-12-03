import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { NodeProps } from "@xyflow/react";
import ReactMarkdown from "react-markdown";
import { useBoardApi } from "../boardStore";
import { CardFrame } from "../cards/CardFrame";
import { REVIEW_POLL_MS, toReportContent, toReview, type RawReport, type ReviewRecord } from "../persistence";
import type { BoardNode, Level, PrRef, ReportContent, ReviewState, Severity } from "../types";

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

// Corps provisoire jusqu'à parseRapport (T031) : les niveaux sont rendus en markdown.
function levelsToMarkdown(levels: Level[]): string {
  return levels
    .map((level) =>
      [
        `## ${SEVERITY_LABEL[level.severity]}`,
        ...level.findings.map((finding) => `- ${finding.location ? `\`${finding.location}\` — ` : ""}${finding.text}`),
      ].join("\n"),
    )
    .join("\n\n");
}

function ReportBody({ report }: { report: ReportContent }) {
  switch (report.kind) {
    case "ok":
      return <ReactMarkdown>{levelsToMarkdown(report.levels)}</ReactMarkdown>;
    case "malformed":
      return <ReactMarkdown>{report.raw}</ReactMarkdown>;
    case "missing":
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
          <div className="report-header">
            <p className="report-ref">{formatPrRef(review.prRef)}</p>
            <span className="report-state" data-state={review.state}>
              {STATE_LABEL[review.state]}
            </span>
          </div>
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
            <ReportBody report={review.report} />
          </div>
        </>
      )}
    </CardFrame>
  );
}
