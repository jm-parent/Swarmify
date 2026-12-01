import { Panel } from "@xyflow/react";
import { useBoardStore } from "../boardStore";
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

// Mêmes classes que les cartes : la pastille du bandeau reprend la couleur de `.status-*` dans App.css.
const GROUP_STATUS_CLASS: Record<SupervisionGroup, string> = {
  waiting: "status-waiting",
  active: "status-active",
  background: "status-running",
  error: "status-error",
};

// Le bandeau ne capte pas le pointeur : le canvas et les autres panneaux restent utilisables dessous.
export function SupervisionBanner() {
  const nodes = useBoardStore((s) => s.nodes);
  const focusedCardId = useBoardStore((s) => s.focusedCardId);
  const signals = useBoardStore((s) => s.signals);
  const launchedAt = useBoardStore((s) => s.launchedAt);
  const setSettingsOpen = useBoardStore((s) => s.setSettingsOpen);
  // `undefined` (pas encore lu) se traite comme activé : pas de lien, l'attente reste visible.
  const hooksEnabled = useHooksEnabled();
  const { counts, entries } = deriveSupervision(nodes, focusedCardId, signals, launchedAt, hooksEnabled !== false);

  return (
    <Panel position="top-right" className="supervision-banner" style={{ pointerEvents: "none" }}>
      <div className="supervision-banner__counts">
        {COUNTED_GROUPS.map((group) => (
          <span key={group} className={`supervision-banner__count ${GROUP_STATUS_CLASS[group]}`}>
            <span className="card-status" aria-hidden="true" />
            {GROUP_TEXT[group]} {counts[group]}
          </span>
        ))}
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
            <li key={entry.cardId} className={`supervision-banner__entry ${GROUP_STATUS_CLASS[entry.group]}`}>
              <span className="card-status" aria-hidden="true" />
              <span className="supervision-banner__name">{entry.title}</span>{" "}
              <span className="supervision-banner__group">{GROUP_TEXT[entry.group]}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
