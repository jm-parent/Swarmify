import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { errorMessage } from "../images";
import { toReportContent, type RawReport } from "../persistence";
import type { ReportContent } from "../types";

// Lecture unique par reviewId : le texte complet ne passe pas par le store, relu à chaque tick du polling.
export function useReviewReport(workspaceId: string, reviewId: string | undefined): ReportContent | undefined {
  const [report, setReport] = useState<ReportContent | undefined>(undefined);

  useEffect(() => {
    setReport(undefined);
    if (reviewId === undefined) return;
    let cancelled = false;
    invoke<{ report: RawReport }>("read_review_report", { workspaceId, reviewId })
      .then(({ report: raw }) => {
        if (!cancelled) setReport(toReportContent(raw));
      })
      .catch((err: unknown) => {
        if (!cancelled) setReport({ kind: "unreadable", reason: errorMessage(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, reviewId]);

  return report;
}
