import { Panel } from "@xyflow/react";
import { useBoardStore } from "../boardStore";
import { deriveSupervision, type SupervisionGroup } from "./deriveSupervision";

const GROUP_TEXT: Record<SupervisionGroup, string> = {
  waiting: "En attente",
  active: "Actif",
  background: "En arrière-plan",
  error: "Erreur",
};

// Les erreurs sont listées sans compteur.
const COUNTED_GROUPS = ["waiting", "active", "background"] as const;

// Le bandeau ne capte pas le pointeur : le canvas et les autres panneaux restent utilisables dessous.
export function SupervisionBanner() {
  const nodes = useBoardStore((s) => s.nodes);
  const focusedCardId = useBoardStore((s) => s.focusedCardId);
  const signals = useBoardStore((s) => s.signals);
  const launchedAt = useBoardStore((s) => s.launchedAt);
  const { counts, entries } = deriveSupervision(nodes, focusedCardId, signals, launchedAt);

  if (entries.length === 0) return null;

  return (
    <Panel position="top-right" className="supervision-banner" style={{ pointerEvents: "none" }}>
      <div className="supervision-banner__counts">
        {COUNTED_GROUPS.filter((group) => counts[group] > 0).map((group) => (
          <span key={group} className="supervision-banner__count">
            {GROUP_TEXT[group]} {counts[group]}
          </span>
        ))}
      </div>
      <ul className="supervision-banner__entries">
        {entries.map((entry) => (
          <li key={entry.cardId} className="supervision-banner__entry">
            <span className="supervision-banner__name">{entry.title}</span>{" "}
            <span className="supervision-banner__group">{GROUP_TEXT[entry.group]}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
