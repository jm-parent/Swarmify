import { Panel } from "@xyflow/react";
import { useBoardStore } from "../boardStore";
import { cardStateView, type CardStateView } from "./cardStateView";
import { deriveSupervision, type SupervisionGroup } from "./deriveSupervision";
import { sectionsOf } from "./groupSections";
import { useHooksEnabled } from "./useHooksEnabled";
import { useJumpToCard } from "./useJumpToCard";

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
  const jumpToCard = useJumpToCard();
  // `undefined` (pas encore lu) se traite comme activé : pas de lien, l'attente reste visible.
  const hooksEnabled = useHooksEnabled();
  const { counts, entries } = deriveSupervision(nodes, signals, launchedAt, hooksEnabled !== false);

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
      {entries.length > 0 && (
        <div className="supervision-banner__entries">
          {sectionsOf(entries).map((section) => (
            <section key={section.key || "none"} className="supervision-banner__section">
              <h3 className="supervision-banner__heading">{section.title}</h3>
              <ul className="supervision-banner__list">
                {section.entries.map((entry) => (
                  <li key={entry.cardId}>
                    <button
                      type="button"
                      className="supervision-banner__entry"
                      style={{ pointerEvents: "auto", cursor: "pointer" }}
                      onClick={() => jumpToCard(entry.cardId)}
                    >
                      <GroupShape group={entry.group} />
                      <span className="supervision-banner__name">{entry.title}</span>{" "}
                      <span className="supervision-banner__group">{GROUP_TEXT[entry.group]}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Panel>
  );
}
