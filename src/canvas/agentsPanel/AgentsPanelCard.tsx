import type { NodeProps } from "@xyflow/react";
import { X } from "lucide-react";
import { useState } from "react";
import { useBoardStore } from "../boardStore";
import { ConfirmDialog } from "../ConfirmDialog";
import { CardFrame } from "../cards/CardFrame";
import { PROVIDERS } from "../providers";
import { cardStateView } from "../supervision/cardStateView";
import { useHooksEnabled } from "../supervision/useHooksEnabled";
import { useJumpToCard } from "../supervision/useJumpToCard";
import type { BoardNode } from "../types";
import {
  AGENT_STATUSES,
  type AgentFilter,
  agentFilterCounts,
  agentRows,
  agentSections,
  filterAgentSections,
  roleLabelOf,
} from "./agentsPanelModel";

const FILTERS: Array<{ value: AgentFilter; label: string }> = [
  { value: "all", label: "Tous" },
  { value: "active", label: "Actifs" },
  { value: "waiting", label: "En attente" },
];

// La liste défile seule : nowheel garde la molette pour le défilement, nodrag empêche de déplacer la carte en glissant une ligne.
export function AgentsPanelCard({ id, data, selected }: NodeProps<BoardNode>) {
  const nodes = useBoardStore((s) => s.nodes);
  const signals = useBoardStore((s) => s.signals);
  const launchedAt = useBoardStore((s) => s.launchedAt);
  // `undefined` (pas encore lu) se traite comme activé, comme le bandeau.
  const hooksEnabled = useHooksEnabled();
  const jumpToCard = useJumpToCard();
  const removeCard = useBoardStore((s) => s.removeCard);
  // Filtre local : non persisté, un nouveau montage revient à « Tous ».
  const [filter, setFilter] = useState<AgentFilter>("all");
  // Agent actif dont la fermeture attend une confirmation, comme la croix de la carte.
  const [aConfirmer, setAConfirmer] = useState<{ cardId: string; name: string } | null>(null);
  const rows = agentRows(nodes, signals, hooksEnabled !== false, launchedAt);
  const counts = agentFilterCounts(rows);
  const sections = filterAgentSections(agentSections(rows), filter);
  // Sans hooks, « en attente » n'est jamais produit : la légende ne l'affiche pas.
  const legend = AGENT_STATUSES.filter((status) => hooksEnabled !== false || status !== "waiting").map((status) =>
    cardStateView(status),
  );

  return (
    <CardFrame id={id} data={data} selected={selected}>
      <div className="agents-panel-filters nodrag" role="group" aria-label="Filtrer les agents">
        {FILTERS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            className="agents-panel-filter"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {label} ({counts[value]})
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="agents-panel-empty">Aucun agent sur ce canevas</p>
      ) : sections.length === 0 ? (
        <p className="agents-panel-empty">Aucun agent dans ce filtre</p>
      ) : (
        <div className="agents-panel-list nodrag nowheel">
          {sections.map((section) => (
            <section key={section.key} className="agents-panel-section">
              <h3 className="agents-panel-heading">
                <span className="agents-panel-heading__title">{section.title}</span>
                <span className="agents-panel-heading__counts">
                  {section.counts.total} {section.counts.total > 1 ? "agents" : "agent"} · {section.counts.active}{" "}
                  {section.counts.active > 1 ? "actifs" : "actif"} · {section.counts.waiting} en attente
                </span>
              </h3>
              <ul className="agents-panel-rows">
                {section.rows.map((row) => {
                  const provider = PROVIDERS.find((p) => p.id === row.preset);
                  const roleLabel = roleLabelOf(row.role);
                  const ariaLabel = [
                    `Aller à l'agent ${row.name}`,
                    roleLabel,
                    row.assignment,
                    row.stateView.label,
                    row.presetLabel,
                  ]
                    .filter(Boolean)
                    .join(", ");
                  return (
                    <li key={row.cardId} className="agents-panel-row nodrag nowheel">
                      <button
                        type="button"
                        className="agents-panel-row__button"
                        aria-label={ariaLabel}
                        // stopPropagation : le clic ne doit pas sélectionner ni déplacer le nœud du panneau.
                        onClick={(event) => {
                          event.stopPropagation();
                          jumpToCard(row.cardId);
                        }}
                      >
                        <span className="agents-panel-avatar" aria-hidden="true">
                          {row.initials}
                        </span>
                        <span className="agents-panel-name" title={row.name}>{row.name}</span>
                        {roleLabel || row.assignment ? (
                          <span className="agents-panel-person">
                            {roleLabel ? <span className="card-role">{roleLabel}</span> : null}
                            {row.assignment ? <span className="agents-panel-assignment">{row.assignment}</span> : null}
                          </span>
                        ) : null}
                        <span className="agents-panel-preset" title={row.presetLabel}>
                          {provider ? <provider.Logo size={14} /> : null}
                          <span className="agents-panel-preset__label">{row.presetLabel}</span>
                        </span>
                        <span className={`card-state ${row.stateView.shapeClass} ${row.stateView.colorClass}`}>
                          <span className="card-state-shape" aria-hidden="true" />
                          <span className="card-state-label">{row.stateView.label}</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        className="card-close agents-panel-row__close"
                        aria-label={`Retirer ${row.name} du canevas`}
                        title="Retirer du canevas"
                        onClick={(event) => {
                          event.stopPropagation();
                          if (row.effectiveStatus === "active") setAConfirmer({ cardId: row.cardId, name: row.name });
                          else removeCard(row.cardId);
                        }}
                      >
                        <X size={12} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
      <ul className="agents-panel-legend" aria-label="Légende des statuts">
        {legend.map((view) => (
          <li key={view.label} className={`card-state ${view.shapeClass} ${view.colorClass}`}>
            <span className="card-state-shape" aria-hidden="true" />
            <span className="card-state-label">{view.label}</span>
          </li>
        ))}
      </ul>
      {aConfirmer && (
        <ConfirmDialog
          title="Retirer l'agent ?"
          message={`${aConfirmer.name} est en cours. Le retirer du canevas arrête le processus.`}
          confirmLabel="Retirer l'agent"
          onConfirm={() => {
            removeCard(aConfirmer.cardId);
            setAConfirmer(null);
          }}
          onCancel={() => setAConfirmer(null)}
        />
      )}
    </CardFrame>
  );
}
