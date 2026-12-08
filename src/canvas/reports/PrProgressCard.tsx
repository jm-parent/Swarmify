import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { NodeProps } from "@xyflow/react";
import { useBoardApi } from "../boardStore";
import { CardFrame } from "../cards/CardFrame";
import { errorMessage } from "../images";
import type { BoardNode } from "../types";
import { formatPrRef } from "./PrReportCard";

export const PROGRESS_POLL_MS = 10_000;

// Compteurs lus sur GitHub : les fils de nos commentaires, leurs réponses et leur résolution.
interface ThreadCounts {
  comments: number;
  replies: number;
  resolved: number;
}

export function PrProgressCard({ id, data, selected }: NodeProps<BoardNode>) {
  const progress = data.progress;
  const store = useBoardApi();
  const reviewId = progress?.reviewId;
  const [counts, setCounts] = useState<ThreadCounts>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (reviewId === undefined) return;
    let inFlight = false;
    let stopped = false;
    async function refresh() {
      if (inFlight) return;
      inFlight = true;
      try {
        const next = await invoke<ThreadCounts>("read_review_thread_counts", {
          workspaceId: store.getState().workspaceId,
          reviewId,
        });
        if (stopped) return;
        setCounts(next);
        setError(undefined);
      } catch (err) {
        if (!stopped) setError(`Lecture GitHub impossible : ${errorMessage(err)}`);
      } finally {
        inFlight = false;
      }
    }
    void refresh();
    const timer = setInterval(refresh, PROGRESS_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [reviewId, store]);

  return (
    <CardFrame id={id} data={data} selected={selected} resizable={false} tint="rapport">
      {progress === undefined ? (
        <p role="status" className="report-message">
          Avancement indisponible.
        </p>
      ) : (
        <>
          <div className="report-header">
            <h2 className="report-ref">{formatPrRef(progress.prRef)}</h2>
          </div>
          {error && (
            <p role="alert" className="report-error-reason">
              {error}
            </p>
          )}
          <dl className="progress-counts" aria-label="Avancement des commentaires">
            <div>
              <dt>Commentaires</dt>
              <dd>{counts?.comments ?? "–"}</dd>
            </div>
            <div>
              <dt>Réponses</dt>
              <dd>{counts?.replies ?? "–"}</dd>
            </div>
            <div>
              <dt>Résolus</dt>
              <dd>{counts?.resolved ?? "–"}</dd>
            </div>
          </dl>
        </>
      )}
    </CardFrame>
  );
}
