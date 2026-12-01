import { Panel, useReactFlow } from "@xyflow/react";
import { useBoardStore } from "../boardStore";
import { cardStateView, type CardStateView } from "./cardStateView";
import { centerTarget } from "./centerTarget";
import { deriveSupervision, type SupervisionEntry, type SupervisionGroup } from "./deriveSupervision";
import { useHooksEnabled } from "./useHooksEnabled";

const GROUP_TEXT: Record<SupervisionGroup, string> = {
  waiting: "En attente",
  active: "Actif",
  error: "Erreur",
};

// Les erreurs sont listées sans compteur.
const COUNTED_GROUPS = ["waiting", "active"] as const;

const GROUP_HINT: Record<(typeof COUNTED_GROUPS)[number], string> = {
  waiting: "un agent attend votre réponse",
  active: "agents en cours d'exécution",
};

// Mêmes forme et couleur que l'indicateur d'état de la carte (cardStateView), pour que le bandeau et la carte se lisent pareil.
const GROUP_STATE: Record<SupervisionGroup, CardStateView> = {
  waiting: cardStateView("waiting"),
  active: cardStateView("running"),
  error: cardStateView("error"),
};

interface EntrySection {
  key: string;
  title: string;
  entries: SupervisionEntry[];
}

// Les sections suivent l'ordre de la première entrée de chaque groupe (donc le plus urgent d'abord) ; « Sans groupe » vient en dernier.
function sectionsOf(entries: SupervisionEntry[]): EntrySection[] {
  const sections = new Map<string, EntrySection>();
  for (const entry of entries) {
    const key = entry.groupId ?? "";
    let section = sections.get(key);
    if (!section) {
      section = { key, title: key === "" ? "Sans groupe" : entry.groupTitle || "Groupe sans nom", entries: [] };
      sections.set(key, section);
    }
    section.entries.push(entry);
  }
  return [...sections.values()].sort((a, b) => Number(a.key === "") - Number(b.key === ""));
}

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
  const { getInternalNode, getZoom, setCenter } = useReactFlow();
  // `undefined` (pas encore lu) se traite comme activé : pas de lien, l'attente reste visible.
  const hooksEnabled = useHooksEnabled();
  const { counts, entries } = deriveSupervision(nodes, signals, launchedAt, hooksEnabled !== false);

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
