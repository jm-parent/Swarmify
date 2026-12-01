import { Panel, useReactFlow } from "@xyflow/react";
import { useBoardStore } from "../boardStore";
import { cardStateView, type CardStateView } from "./cardStateView";
import { centerTarget } from "./centerTarget";
import { deriveSupervision, type SupervisionGroup } from "./deriveSupervision";
import { useHooksEnabled } from "./useHooksEnabled";

const GROUP_TEXT: Record<SupervisionGroup, string> = {
  waiting: "En attente",
  active: "Actif",
  background: "En arrière-plan",
  error: "Erreur",
};

// Les erreurs sont listées sans compteur.
const COUNTED_GROUPS = ["waiting", "active", "background"] as const;

// Mêmes forme et couleur que l'indicateur d'état de la carte (cardStateView), pour que le bandeau et la carte se lisent pareil.
const GROUP_STATE: Record<SupervisionGroup, CardStateView> = {
  waiting: cardStateView("waiting", false),
  active: cardStateView("running", true),
  background: cardStateView("running", false),
  error: cardStateView("error", false),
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
  const focusedCardId = useBoardStore((s) => s.focusedCardId);
  const signals = useBoardStore((s) => s.signals);
  const launchedAt = useBoardStore((s) => s.launchedAt);
  const setSettingsOpen = useBoardStore((s) => s.setSettingsOpen);
  const { getInternalNode, getZoom, setCenter } = useReactFlow();
  // `undefined` (pas encore lu) se traite comme activé : pas de lien, l'attente reste visible.
  const hooksEnabled = useHooksEnabled();
  const { counts, entries } = deriveSupervision(nodes, focusedCardId, signals, launchedAt, hooksEnabled !== false);

  const jumpToCard = (cardId: string) => {
    const internal = getInternalNode(cardId);
    if (!internal) return;
    const { x, y } = centerTarget({
      position: internal.internals.positionAbsolute,
      measured: internal.measured,
      width: internal.width,
      height: internal.height,
    });
    void setCenter(x, y, { zoom: getZoom(), duration: 300 });
    // Pas de registre de refs : le terminal est le textarea xterm de la carte, repéré par l'id React Flow (qui vaut l'id de carte).
    // preventScroll : le viewport React Flow est en overflow hidden, le focus ne doit pas le décaler pendant l'animation.
    document
      .querySelector<HTMLTextAreaElement>(`.react-flow__node[data-id="${cardId}"] .xterm-helper-textarea`)
      ?.focus({ preventScroll: true });
  };

  return (
    <Panel
      position="top-right"
      className="supervision-banner"
      style={{ pointerEvents: "none" }}
      role="region"
      aria-label="Supervision des agents"
    >
      <div className="supervision-banner__counts">
        {COUNTED_GROUPS.map((group) => {
          const modifiers = [
            group === "waiting" && counts.waiting > 0 ? "supervision-banner__count--attention" : "",
            counts[group] === 0 ? "supervision-banner__count--zero" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <span key={group} className={`supervision-banner__count ${modifiers}`}>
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
        <ul className="supervision-banner__entries">
          {entries.map((entry) => (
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
      )}
    </Panel>
  );
}
