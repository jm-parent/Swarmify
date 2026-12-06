import { Panel } from "@xyflow/react";
import { useBoardStore } from "../boardStore";
import { cardStateView, type CardStateView } from "./cardStateView";
import { deriveSupervision, type SupervisionGroup } from "./deriveSupervision";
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
  waiting: "un agent attend votre réponse",
  active: "agents en cours d'exécution",
  error: "agents en erreur",
};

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
  const setSettingsOpen = useBoardStore((s) => s.setSettingsOpen);
  // `undefined` (pas encore lu) se traite comme activé : pas de lien, l'attente reste visible.
  const hooksEnabled = useHooksEnabled();
  const corrections = useCorrectionRecords();
  const { counts, entries } = deriveSupervision(
    nodes,
    signals,
    launchedAt,
    hooksEnabled !== false,
    Object.values(corrections),
  );
  const alertes = entries.filter((entry) => entry.alerte !== undefined);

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
              title={`${GROUP_TEXT[group]} : ${GROUP_HINT[group]}`}
              style={{ pointerEvents: "auto" }}
            >
              <GroupShape group={group} />
              {GROUP_TEXT[group]} {counts[group]}
            </span>
          );
        })}
      </div>
      {alertes.length > 0 && (
        <ul className="supervision-banner__entries">
          {alertes.map((entry, index) => {
            const alerte = entry.alerte;
            if (!alerte) return null;
            return (
              <li key={`${alerte.reviewId}-${index}`} className="supervision-banner__entry">
                <span className="supervision-banner__entry-kind">{ALERTE_LABEL[alerte.kind]}</span>
                {alerte.agent && <span className="supervision-banner__entry-agent">{alerte.agent}</span>}
                <span className="supervision-banner__entry-message">{entry.title}</span>
              </li>
            );
          })}
        </ul>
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
    </Panel>
  );
}
