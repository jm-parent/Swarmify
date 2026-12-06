import { Panel } from "@xyflow/react";
import { useBoardStore } from "../boardStore";
import { DECISION_REOPEN_EVENT, DecisionPopup } from "../reviews/correction/DecisionPopup";
import { cardStateView, type CardStateView } from "./cardStateView";
import { deriveSupervision, type SupervisionEntry, type SupervisionGroup } from "./deriveSupervision";
import { useCorrectionRecords } from "./useCorrectionRecords";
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

// Une alerte bloquante passe avant une décision ; à rang égal, l'ordre du texte départage.
function rangAlerte(entry: SupervisionEntry): number {
  return entry.alerte?.kind === "blocage" ? 0 : 1;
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
export function SupervisionBanner() {
  const nodes = useBoardStore((s) => s.nodes);
  const signals = useBoardStore((s) => s.signals);
  const launchedAt = useBoardStore((s) => s.launchedAt);
  const workspaceId = useBoardStore((s) => s.workspaceId);
  const setSettingsOpen = useBoardStore((s) => s.setSettingsOpen);
  // `undefined` (pas encore lu) se traite comme activé : pas de lien, l'attente reste visible.
  const hooksEnabled = useHooksEnabled();
  const { records: corrections, readError } = useCorrectionRecords();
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
      {alertes.length > 0 && (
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
