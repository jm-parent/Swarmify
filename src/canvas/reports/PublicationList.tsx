import { useEffect, useRef, useState } from "react";
import { useBoardApi } from "../boardStore";
import { errorMessage } from "../images";
import {
  checkReviewTarget,
  publishReviewComment,
  readReviewComments,
  type Proposal,
  type ReviewCommentsView,
  type ReviewTarget,
} from "../reviews/commentsApi";

// Les commentaires sont publiés automatiquement en fin de revue : seul un échec se relance à la main.
function isRetryable(proposal: Proposal): boolean {
  return proposal.state === "échec";
}

const INTERRUPTED_REASON = "interrompue";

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
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  // Garde synchrone : deux clics dans le même tick ne doivent pas partir deux fois.
  const inFlight = useRef(new Set<string>());

  useEffect(() => {
    let stopped = false;
    const { workspaceId } = store.getState();
    readReviewComments(workspaceId, reviewId, knownReviewers).then(
      (next) => {
        if (stopped) return;
        setView(next);
        if (!canPublish || !next.proposals.some(isRetryable)) return;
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
  }, [reviewId, knownReviewers, canPublish, store]);

  function begin(id: string): boolean {
    if (inFlight.current.has(id)) return false;
    inFlight.current.add(id);
    setBusy(new Set(inFlight.current));
    return true;
  }

  function end(id: string) {
    inFlight.current.delete(id);
    setBusy(new Set(inFlight.current));
  }

  async function reloadView() {
    try {
      const { workspaceId } = store.getState();
      setView(await readReviewComments(workspaceId, reviewId, knownReviewers));
    } catch {
      // Relecture impossible : la vue courante reste affichée.
    }
  }

  async function publish(proposal: Proposal) {
    if (!begin(proposal.id)) return;
    setActionError(undefined);
    try {
      const { workspaceId } = store.getState();
      const next = await publishReviewComment(workspaceId, reviewId, knownReviewers, proposal.id);
      setView((current) =>
        current && { ...current, proposals: current.proposals.map((p) => (p.id === next.id ? next : p)) },
      );
    } catch (err) {
      const message = errorMessage(err);
      // Le POST peut avoir réussi alors que l'écriture locale a échoué : on affiche l'état réel.
      await reloadView();
      setActionError(`Publication impossible : ${message}`);
    } finally {
      end(proposal.id);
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
  const shownProposals = view.proposals.filter((p) => p.state === "rejetée" || p.state === "échec");
  // Une proposition publiée ne porte un motif que comme avertissement (placement ou diff illisible).
  const warnedProposals = view.proposals.filter((p) => p.state === "publiée" && p.reason !== undefined);
  if (
    shownProposals.length === 0 &&
    warnedProposals.length === 0 &&
    view.rejected.length === 0 &&
    actionError === undefined
  )
    return null;
  const publishable = canPublish && target !== undefined && targetRefusal === undefined;
  const checkingTarget =
    canPublish && target === undefined && targetRefusal === undefined && shownProposals.some(isRetryable);

  return (
    <section className="publication-list" aria-label="Publications">
      {actionError && <p role="alert" className="report-error-reason">{actionError}</p>}
      {shownProposals.length > 0 && (
        <>
          <p className="publication-title">Commentaires non publiés</p>
          {targetRefusal !== undefined && (
            <p role="alert" className="report-error-reason">
              Publication bloquée : {targetRefusal}
            </p>
          )}
          {checkingTarget && <p role="status" className="report-message">Vérification de la PR…</p>}
          {target?.headMoved && (
            <p role="status" className="report-message state-color-warn">
              La tête de la PR a changé depuis la revue : les commentaires seront publiés sur le commit relu (
              {target.reviewedCommit.slice(0, 7)}).
            </p>
          )}
          <ul>
            {shownProposals.map((proposal) => {
              const shownState = busy.has(proposal.id) ? "en cours" : proposal.state;
              const location = `${proposal.reviewer} sur ${proposal.path}:${proposal.line}`;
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
                  {proposal.reason === INTERRUPTED_REASON ? (
                    <p className="report-error-reason">
                      Publication interrompue : elle a peut-être déjà été envoyée sur GitHub. Vérifiez la PR avant de
                      réessayer.
                    </p>
                  ) : (
                    proposal.reason && <p className="report-error-reason">{proposal.reason}</p>
                  )}
                  {publishable && isRetryable(proposal) && (
                    <div className="publication-actions">
                      <button
                        type="button"
                        className="nodrag publication-button"
                        disabled={busy.has(proposal.id)}
                        aria-busy={busy.has(proposal.id)}
                        aria-label={`Réessayer la publication du commentaire de ${location}`}
                        onClick={() => void publish(proposal)}
                      >
                        Réessayer
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {warnedProposals.length > 0 && (
        <>
          <p className="publication-title">Avertissements</p>
          <ul className="publication-warnings">
            {warnedProposals.map((proposal) => (
              <li key={proposal.id} className="state-color-warn">
                Avertissement : {proposal.reviewer} sur {proposal.path}:{proposal.line} : {proposal.reason}
              </li>
            ))}
          </ul>
        </>
      )}
      {view.rejected.length > 0 && (
        <>
          <p className="publication-title">Entrées ignorées</p>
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
