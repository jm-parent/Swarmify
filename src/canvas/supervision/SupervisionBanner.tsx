import { useState } from "react";
import { Panel } from "@xyflow/react";
import { X } from "lucide-react";
import { useBoardStore } from "../boardStore";
import { acknowledgeAlert, resumeCorrection } from "../reviews/correction/correctionApi";
import { RESUMABLE_STATES } from "../reviews/correction/CorrectionReport";
import { DECISION_REOPEN_EVENT, DecisionPopup } from "../reviews/correction/DecisionPopup";
import { cleAlerte, type CorrectionRecord } from "../reviews/correction/types";
import { cardStateView, type CardStateView } from "./cardStateView";
import { deriveSupervision, type SupervisionEntry, type SupervisionGroup } from "./deriveSupervision";
import type { CorrectionRecords } from "./useCorrectionRecords";
import { useHooksEnabled } from "./useHooksEnabled";

const ALERTE_LABEL: Record<"decision" | "blocage", string> = {
  decision: "Décision",
  blocage: "Blocage",
};

const GROUP_TEXT: Record<SupervisionGroup, string> = {
  waiting: "En attente",
  active: "Actif",
  error: "Erreur",
};

const COUNTED_GROUPS = ["waiting", "active", "error"] as const;

const GROUP_HINT: Record<(typeof COUNTED_GROUPS)[number], string> = {
  waiting: "agents ou corrections en attente de votre réponse ou d'une relance",
  active: "agents en cours d'exécution",
  error: "agents en erreur",
};

// Relance possible seulement si la correction est arrêtée et qu'aucune décision n'attend de réponse (même règle que le rapport).
function peutRelancer(correction: CorrectionRecord | undefined): boolean {
  if (!correction || !RESUMABLE_STATES.includes(correction.state)) return false;
  return !(correction.alertes ?? []).some((alerte) => alerte.kind === "decision" && !alerte.reponse);
}

function RelancerOrchestrateur({ workspaceId, reviewId }: { workspaceId: string; reviewId: string }) {
  const [resuming, setResuming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function relancer() {
    setResuming(true);
    setError(null);
    resumeCorrection(workspaceId, reviewId)
      .catch((err: unknown) => {
        console.error("Relance de l'orchestrateur impossible :", err);
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => setResuming(false));
  }

  return (
    <>
      <button
        type="button"
        className="supervision-banner__reply"
        style={{ pointerEvents: "auto" }}
        disabled={resuming}
        aria-busy={resuming}
        onClick={relancer}
      >
        {resuming ? "Relance…" : "Relancer l'orchestrateur"}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}

// Une alerte bloquante passe avant une décision ; à rang égal, l'ordre du texte départage.
function rangAlerte(entry: SupervisionEntry): number {
  return entry.alerte?.kind === "blocage" ? 0 : 1;
}

// Retrouve l'alerte persistée derrière une entrée affichée, pour en calculer la clé d'acquittement.
function cleAlerteAffichee(
  correction: CorrectionRecord | undefined,
  alerte: NonNullable<SupervisionEntry["alerte"]>,
  message: string,
): string | undefined {
  const source = (correction?.alertes ?? []).find(
    (candidate) =>
      candidate.kind === alerte.kind && candidate.message === message && (candidate.agent ?? undefined) === alerte.agent,
  );
  return source ? cleAlerte(source, alerte.reviewId) : undefined;
}

// Mêmes forme et couleur que l'indicateur d'état de la carte (cardStateView), pour que le bandeau et la carte se lisent pareil.
const GROUP_STATE: Record<SupervisionGroup, CardStateView> = {
  waiting: cardStateView("waiting"),
  active: cardStateView("running"),
  error: cardStateView("error"),
};

function GroupShape({ group }: { group: SupervisionGroup }) {
  const { shapeClass, colorClass } = GROUP_STATE[group];
  return (
    <span className={`card-state ${shapeClass} ${colorClass}`} aria-hidden="true">
      <span className="card-state-shape" />
    </span>
  );
}

// Le bandeau ne capte pas le pointeur : le canvas et les autres panneaux restent utilisables dessous, sauf le lien et les entrées.
export function SupervisionBanner({ correctionRecords }: { correctionRecords: CorrectionRecords }) {
  const nodes = useBoardStore((s) => s.nodes);
  const signals = useBoardStore((s) => s.signals);
  const launchedAt = useBoardStore((s) => s.launchedAt);
  const workspaceId = useBoardStore((s) => s.workspaceId);
  const setSettingsOpen = useBoardStore((s) => s.setSettingsOpen);
  // `undefined` (pas encore lu) se traite comme activé : pas de lien, l'attente reste visible.
  const hooksEnabled = useHooksEnabled();
  const { records: corrections, readError } = correctionRecords;
  const { counts, entries } = deriveSupervision(
    nodes,
    signals,
    launchedAt,
    hooksEnabled !== false,
    Object.values(corrections),
  );
  const alertes = entries
    .filter((entry) => entry.alerte !== undefined)
    .sort((a, b) => rangAlerte(a) - rangAlerte(b) || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
  // La clé reste stable au tri ; l'occurrence distingue deux alertes identiques (même type, revue et message).
  const occurrences = new Map<string, number>();
  const alertesAvecClé = alertes.map((entry) => {
    const base = `${entry.alerte?.kind}-${entry.alerte?.reviewId}-${entry.title}`;
    const occurrence = occurrences.get(base) ?? 0;
    occurrences.set(base, occurrence + 1);
    return { entry, key: `${base}-${occurrence}` };
  });
  const reviewIdsDecision = Array.from(
    new Set(
      alertesAvecClé.flatMap(({ entry }) =>
        entry.alerte?.kind === "decision" ? [entry.alerte.reviewId] : [],
      ),
    ),
  );

  // Le clic persiste l'acquittement dans la correction ; l'alerte sort du décompte via correction://updated.
  // En cas d'échec, elle reste affichée : c'est le signal que rien n'a été enregistré.
  function acquitter(reviewId: string, cle: string | undefined) {
    if (!cle) return;
    acknowledgeAlert(workspaceId, reviewId, cle).catch((err: unknown) => {
      console.error("Acquittement de l'alerte impossible :", err);
    });
  }

  return (
    <Panel
      position="top-right"
      className="supervision-banner"
      style={{ pointerEvents: "none" }}
      role="region"
      aria-label="Supervision des agents"
    >
      <div className="supervision-banner__counts" aria-live="polite">
        {COUNTED_GROUPS.map((group) => {
          const modifiers = [
            group === "waiting" && counts.waiting > 0 ? "supervision-banner__count--attention" : "",
            counts[group] === 0 ? "supervision-banner__count--zero" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <span
              key={group}
              className={`supervision-banner__count ${modifiers}`}
              role="group"
              aria-label={`${GROUP_TEXT[group]} : ${counts[group]}`}
              aria-describedby={`supervision-hint-${group}`}
              title={`${GROUP_TEXT[group]} : ${GROUP_HINT[group]}`}
              style={{ pointerEvents: "auto" }}
            >
              <GroupShape group={group} />
              {GROUP_TEXT[group]} {counts[group]}
            </span>
          );
        })}
        {COUNTED_GROUPS.map((group) => (
          <span key={group} id={`supervision-hint-${group}`} hidden>
            {GROUP_HINT[group]}
          </span>
        ))}
      </div>
      {alertesAvecClé.length > 0 && (
        <ul className="supervision-banner__entries" aria-label="Alertes de correction">
          {alertesAvecClé.map(({ entry, key }) => {
            const alerte = entry.alerte;
            if (!alerte) return null;
            const modifier = alerte.kind === "blocage" ? " supervision-banner__entry--blocage" : "";
            return (
              <li key={key} className={`supervision-banner__entry${modifier}`}>

                <span className="supervision-banner__entry-kind">{ALERTE_LABEL[alerte.kind]}</span>
                {alerte.agent && <span className="supervision-banner__entry-agent">{alerte.agent}</span>}
                <span className="supervision-banner__entry-message">{entry.title}</span>
                {alerte.kind === "decision" && (
                  <button
                    type="button"
                    className="supervision-banner__reply"
                    style={{ pointerEvents: "auto" }}
                    onClick={() =>
                      window.dispatchEvent(
                        new CustomEvent(DECISION_REOPEN_EVENT, { detail: { reviewId: alerte.reviewId } }),
                      )
                    }
                  >
                    Répondre
                  </button>
                )}
                {alerte.kind === "blocage" && peutRelancer(corrections[alerte.reviewId]) && (
                  <RelancerOrchestrateur workspaceId={workspaceId} reviewId={alerte.reviewId} />
                )}
                <button
                  type="button"
                  className="card-close supervision-banner__dismiss"
                  style={{ pointerEvents: "auto" }}
                  aria-label="Masquer cette alerte"
                  title="Masquer cette alerte"
                  onClick={() => acquitter(alerte.reviewId, cleAlerteAffichee(corrections[alerte.reviewId], alerte, entry.title))}
                >
                  <X size={12} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {readError && (
        <div role="status" className="supervision-banner__entry supervision-banner__entry--failure">
          Lecture des alertes de correction impossible
        </div>
      )}
      {hooksEnabled === false && (
        <button
          type="button"
          className="supervision-banner__settings"
          style={{ pointerEvents: "auto" }}
          onClick={() => setSettingsOpen(true)}
        >
          Hooks désactivés — ouvrir les réglages
        </button>
      )}
      {reviewIdsDecision.map((reviewId) => (
        <DecisionPopup key={reviewId} workspaceId={workspaceId} reviewId={reviewId} />
      ))}
    </Panel>
  );
}
