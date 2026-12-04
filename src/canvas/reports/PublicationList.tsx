import { useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useBoardApi } from "../boardStore";
import { errorMessage } from "../images";
import {
  checkReviewTarget,
  publishReviewComment,
  readReviewComments,
  rejectReviewComment,
  type Proposal,
  type ReviewCommentsView,
  type ReviewTarget,
} from "../reviews/commentsApi";

function isPublishable(proposal: Proposal): boolean {
  return proposal.state === "en attente" || proposal.state === "échec";
}

type PublicationListProps = {
  reviewId: string;
  knownReviewers: string[];
  canPublish: boolean;
};

export function PublicationList({ reviewId, knownReviewers, canPublish }: PublicationListProps) {
  const store = useBoardApi();
  const [view, setView] = useState<ReviewCommentsView>();
  const [loadError, setLoadError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [target, setTarget] = useState<ReviewTarget>();
  const [targetRefusal, setTargetRefusal] = useState<string>();
  const [publishing, setPublishing] = useState<ReadonlySet<string>>(() => new Set());
  // Garde synchrone : deux clics dans le même tick ne doivent pas partir deux fois.
  const inFlight = useRef(new Set<string>());

  useEffect(() => {
    let stopped = false;
    const { workspaceId } = store.getState();
    readReviewComments(workspaceId, reviewId, knownReviewers).then(
      (next) => {
        if (stopped) return;
        setView(next);
        if (!next.proposals.some(isPublishable)) return;
        checkReviewTarget(workspaceId, reviewId).then(
          (checked) => {
            if (!stopped) setTarget(checked);
          },
          (err: unknown) => {
            if (!stopped) setTargetRefusal(errorMessage(err));
          },
        );
      },
      (err: unknown) => {
        if (!stopped) setLoadError(errorMessage(err));
      },
    );
    return () => {
      stopped = true;
    };
  }, [reviewId, knownReviewers, store]);

  async function publish(proposal: Proposal) {
    if (inFlight.current.has(proposal.id)) return;
    inFlight.current.add(proposal.id);
    setPublishing(new Set(inFlight.current));
    setActionError(undefined);
    try {
      const { workspaceId } = store.getState();
      const next = await publishReviewComment(workspaceId, reviewId, knownReviewers, proposal.id);
      setView((current) =>
        current && { ...current, proposals: current.proposals.map((p) => (p.id === next.id ? next : p)) },
      );
    } catch (err) {
      setActionError(`Publication impossible : ${errorMessage(err)}`);
    } finally {
      inFlight.current.delete(proposal.id);
      setPublishing(new Set(inFlight.current));
    }
  }

  async function reject(proposal: Proposal) {
    setActionError(undefined);
    try {
      const { workspaceId } = store.getState();
      await rejectReviewComment(workspaceId, reviewId, knownReviewers, proposal.id);
      setView(await readReviewComments(workspaceId, reviewId, knownReviewers));
    } catch (err) {
      setActionError(`Rejet impossible : ${errorMessage(err)}`);
    }
  }

  if (loadError !== undefined) {
    return (
      <p role="alert" className="report-error-reason">
        Propositions illisibles : {loadError}
      </p>
    );
  }
  if (view === undefined) return null;
  if (view.status === "illisible") {
    return (
      <div role="alert" className="report-message report-error">
        <p>Propositions de commentaires illisibles.</p>
        {view.statusReason && <p>{view.statusReason}</p>}
      </div>
    );
  }
  if (view.proposals.length === 0 && view.rejected.length === 0) return null;
  const publishable = canPublish && targetRefusal === undefined;

  return (
    <section className="publication-list" aria-label="Commentaires proposés">
      {view.proposals.length > 0 && (
        <>
          <p className="publication-title">Commentaires proposés</p>
          {targetRefusal !== undefined && (
            <p role="alert" className="report-error-reason">
              Publication bloquée : {targetRefusal}
            </p>
          )}
          {target?.headMoved && (
            <p className="report-message">
              La tête de la PR a changé depuis la revue : les commentaires seront publiés sur le commit relu (
              {target.reviewedCommit.slice(0, 7)}).
            </p>
          )}
          {actionError && <p role="alert" className="report-error-reason">{actionError}</p>}
          <ul>
            {view.proposals.map((proposal) => {
              const shownState = publishing.has(proposal.id) ? "en cours" : proposal.state;
              const link = proposal.link;
              return (
                <li key={proposal.id} className="publication-item" data-state={shownState}>
                  <div className="publication-head">
                    <strong>{proposal.reviewer}</strong>
                    <span>
                      {proposal.path}:{proposal.line}
                    </span>
                    {proposal.placement === "general" && <span>commentaire général</span>}
                    <span className="publication-state">{shownState}</span>
                  </div>
                  <p className="publication-body">{proposal.body}</p>
                  {proposal.reason && <p className="report-error-reason">{proposal.reason}</p>}
                  <div className="publication-actions">
                    {publishable && shownState === "en attente" && (
                      <button type="button" className="nodrag publication-button" onClick={() => void publish(proposal)}>
                        Publier
                      </button>
                    )}
                    {publishable && proposal.state === "échec" && (
                      <button
                        type="button"
                        className="nodrag publication-button"
                        disabled={publishing.has(proposal.id)}
                        onClick={() => void publish(proposal)}
                      >
                        Réessayer
                      </button>
                    )}
                    {(shownState === "en attente" || shownState === "échec") && (
                      <button type="button" className="nodrag publication-button" onClick={() => void reject(proposal)}>
                        Rejeter
                      </button>
                    )}
                    {proposal.state === "publiée" && link !== undefined && (
                      <button
                        type="button"
                        className="nodrag publication-button"
                        onClick={() => void openUrl(link).catch(() => {})}
                      >
                        Voir le commentaire
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {view.rejected.length > 0 && (
        <>
          <p className="publication-title">Propositions rejetées</p>
          <ul className="report-failed-reviewers">
            {view.rejected.map((entry) => (
              <li key={entry.index}>
                {entry.reviewer !== undefined && <strong>{entry.reviewer}</strong>} entrée {entry.index + 1} :{" "}
                {entry.reason}
              </li>
            ))}
          </ul>
        </>
      )}
      {view.warnings.length > 0 && (
        <ul className="report-failed-reviewers">
          {view.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
