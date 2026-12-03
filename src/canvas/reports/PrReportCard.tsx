import type { NodeProps } from "@xyflow/react";
import ReactMarkdown from "react-markdown";
import { CardFrame } from "../cards/CardFrame";
import type { BoardNode, Level, PrRef, ReportContent, ReviewState, Severity } from "../types";

const STATE_LABEL: Record<ReviewState, string> = {
  running: "en cours",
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
            <ReportBody report={review.report} />
          </div>
        </>
      )}
    </CardFrame>
  );
}
