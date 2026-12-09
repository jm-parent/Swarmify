import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { errorMessage } from "../images";
import { toReportContent, type RawReport } from "../persistence";
import type { ReportContent } from "../types";

// Lecture unique par reviewId : le texte complet ne passe pas par le store, relu à chaque tick du polling.
export function useReviewReport(workspaceId: string, reviewId: string | undefined): ReportContent | undefined {
  const [state, setState] = useState<{ reviewId: string; report: ReportContent } | undefined>(undefined);

  useEffect(() => {
    if (reviewId === undefined) return;
    let cancelled = false;
    invoke<{ report: RawReport }>("read_review_report", { workspaceId, reviewId })
      .then(({ report: raw }) => {
        if (!cancelled) setState({ reviewId, report: toReportContent(raw) });
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ reviewId, report: { kind: "unreadable", reason: errorMessage(err) } });
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, reviewId]);

  // Un rapport d'une autre review n'est jamais renvoyé, même pendant le premier rendu après un changement.
  return state !== undefined && state.reviewId === reviewId ? state.report : undefined;
}
