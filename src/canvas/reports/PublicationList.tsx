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

type BusyAction = "publication" | "rejet";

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
  const [busy, setBusy] = useState<ReadonlyMap<string, BusyAction>>(() => new Map());
  // Garde synchrone : deux clics dans le même tick ne doivent pas partir deux fois.
  const inFlight = useRef(new Map<string, BusyAction>());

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

  function begin(id: string, action: BusyAction): boolean {
    if (inFlight.current.has(id)) return false;
    inFlight.current.set(id, action);
    setBusy(new Map(inFlight.current));
    return true;
  }

  function end(id: string) {
    inFlight.current.delete(id);
    setBusy(new Map(inFlight.current));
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
    if (!begin(proposal.id, "publication")) return;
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

  async function reject(proposal: Proposal) {
    if (!begin(proposal.id, "rejet")) return;
    setActionError(undefined);
    try {
      const { workspaceId } = store.getState();
      await rejectReviewComment(workspaceId, reviewId, knownReviewers, proposal.id);
      setView(await readReviewComments(workspaceId, reviewId, knownReviewers));
    } catch (err) {
      setActionError(`Rejet impossible : ${errorMessage(err)}`);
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
  if (view.proposals.length === 0 && view.rejected.length === 0) return null;
  const publishable = canPublish && target !== undefined && targetRefusal === undefined;
  const checkingTarget =
    canPublish && target === undefined && targetRefusal === undefined && view.proposals.some(isPublishable);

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
          {checkingTarget && <p role="status" className="report-message">Vérification de la PR…</p>}
          {!canPublish && view.proposals.some((p) => p.state === "en attente") && (
            <p role="status" className="report-message">
              Publication indisponible : la review n'est pas terminée.
            </p>
          )}
          {target?.headMoved && (
            <p role="status" className="report-message state-color-warn">
              La tête de la PR a changé depuis la revue : les commentaires seront publiés sur le commit relu (
              {target.reviewedCommit.slice(0, 7)}).
            </p>
          )}
          {actionError && <p role="alert" className="report-error-reason">{actionError}</p>}
          <ul>
            {view.proposals.map((proposal) => {
              const action = busy.get(proposal.id);
              const shownState = action === "publication" ? "en cours" : proposal.state;
              const link = proposal.link;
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
                  <div className="publication-actions">
                    {publishable && proposal.state === "en attente" && (
                      <button
                        type="button"
                        className="nodrag publication-button"
                        disabled={busy.has(proposal.id)}
                        aria-busy={action === "publication"}
                        aria-label={`Publier le commentaire de ${location}`}
                        onClick={() => void publish(proposal)}
                      >
                        Publier
                      </button>
                    )}
                    {publishable && proposal.state === "échec" && (
                      <button
                        type="button"
                        className="nodrag publication-button"
                        disabled={busy.has(proposal.id)}
                        aria-busy={action === "publication"}
                        aria-label={`Réessayer la publication du commentaire de ${location}`}
                        onClick={() => void publish(proposal)}
                      >
                        Réessayer
                      </button>
                    )}
                    {(proposal.state === "en attente" || proposal.state === "échec") && (
                      <button
                        type="button"
                        className="nodrag publication-button"
                        disabled={busy.has(proposal.id)}
                        aria-busy={action === "rejet"}
                        aria-label={`Rejeter le commentaire de ${location}`}
                        onClick={() => void reject(proposal)}
                      >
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
