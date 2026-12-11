import type { CardSignal } from "../boardStore";
import { cardStateView, type CardStateView } from "../supervision/cardStateView";
import { agentSupervisionState, usableSignal } from "../supervision/deriveSupervision";
import { sectionsOf } from "../supervision/groupSections";
import type { AgentPreset } from "../terminal/launch";
import type { BoardNode, PersonAssignment, PersonRole } from "../types";

export type AgentStatus = ReturnType<typeof agentSupervisionState>;

export interface AgentRow {
  cardId: string;
  name: string;
  initials: string;
  preset: AgentPreset;
  presetLabel: string;
  effectiveStatus: AgentStatus;
  stateView: CardStateView;
  groupId: string | null;
  groupTitle: string | null;
  role?: PersonRole;
  assignment?: PersonAssignment;
}

export interface AgentSectionCounts {
  total: number;
  active: number;
  waiting: number;
}

export interface AgentSection {
  key: string;
  title: string;
  rows: AgentRow[];
  counts: AgentSectionCounts;
}

const NONE_KEY = "none";

const PRESET_LABELS: Record<AgentPreset, string> = {
  shell: "Shell seul",
  claude: "Claude Code",
  codex: "Codex",
  copilot: "Copilot CLI",
};

const ROLE_LABELS: Record<PersonRole, string> = {
  orchestrateur: "Orchestrateur",
  architecte: "Architecte",
  reviewer: "Relecteur",
  dev: "Dev",
  testeur: "Testeur",
  autre: "Autre",
};

const STATUS_ORDER: Record<AgentStatus, number> = { waiting: 0, active: 1, error: 2, idle: 3 };

// Les statuts dans l'ordre de la légende : chacun est rendu avec cardStateView.
export const AGENT_STATUSES: AgentStatus[] = ["waiting", "active", "error", "idle"];

export function roleLabelOf(role?: PersonRole): string | null {
  return role ? ROLE_LABELS[role] : null;
}

export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const letters = words.length === 1 ? [...words[0]].slice(0, 2) : words.slice(0, 2).map((word) => [...word][0]);
  return letters.join("").toLocaleUpperCase("fr");
}

// Toutes les cartes agent, y compris inactives. Les lignes suivent l'ordre des groupes du canevas, puis l'état, puis le nom.
export function agentRows(
  cards: BoardNode[],
  signals: Record<string, CardSignal>,
  hooksEnabled: boolean,
  launchedAt?: Record<string, number>,
): AgentRow[] {
  const groups = cards.filter((card) => card.type === "group");
  const groupRank = new Map(groups.map((group, index) => [group.id, index]));
  const groupTitles = new Map(groups.map((group) => [group.id, group.data.title]));

  const ranked = cards
    .filter((card) => card.type === "agent")
    .map((card) => {
      const groupId = card.parentId !== undefined && groupTitles.has(card.parentId) ? card.parentId : null;
      const effectiveStatus = agentSupervisionState(card, usableSignal(card.id, signals, launchedAt), hooksEnabled);
      const row: AgentRow = {
        cardId: card.id,
        name: card.data.title,
        initials: initialsOf(card.data.title),
        preset: card.data.terminal?.preset ?? "shell",
        presetLabel: PRESET_LABELS[card.data.terminal?.preset ?? "shell"],
        effectiveStatus,
        stateView: cardStateView(effectiveStatus, hooksEnabled),
        groupId,
        groupTitle: groupId === null ? null : (groupTitles.get(groupId) ?? null),
        role: card.data.role,
        assignment: card.data.assignment,
      };
      return { row, rank: groupId === null ? Number.POSITIVE_INFINITY : (groupRank.get(groupId) ?? 0) };
    });

  ranked.sort(
    (a, b) =>
      a.rank - b.rank ||
      STATUS_ORDER[a.row.effectiveStatus] - STATUS_ORDER[b.row.effectiveStatus] ||
      a.row.name.localeCompare(b.row.name, "fr", { sensitivity: "base" }),
  );
  return ranked.map((entry) => entry.row);
}

export type AgentFilter = "all" | "active" | "waiting";

export type AgentFilterCounts = Record<AgentFilter, number>;

// Compteurs des filtres, calculés sur toutes les lignes avant filtrage. L'erreur n'a pas de filtre : elle n'entre ni dans « active » ni dans « waiting ».
export function agentFilterCounts(rows: AgentRow[]): AgentFilterCounts {
  return {
    all: rows.length,
    active: rows.filter((row) => row.effectiveStatus === "active").length,
    waiting: rows.filter((row) => row.effectiveStatus === "waiting").length,
  };
}

function countsOf(rows: AgentRow[]): AgentSectionCounts {
  return {
    total: rows.length,
    active: rows.filter((row) => row.effectiveStatus === "active").length,
    waiting: rows.filter((row) => row.effectiveStatus === "waiting").length,
  };
}

// Garde les lignes du filtre, recalcule les compteurs de chaque section sur ces lignes (SC-004) et retire les sections vides.
export function filterAgentSections(sections: AgentSection[], filter: AgentFilter): AgentSection[] {
  return sections
    .map((section) => {
      // Les valeurs « active » et « waiting » sont aussi des statuts d'agent : la comparaison suffit.
      const rows = section.rows.filter((row) => filter === "all" || row.effectiveStatus === filter);
      return { ...section, rows, counts: countsOf(rows) };
    })
    .filter((section) => section.rows.length > 0);
}

// Compteurs initiaux sur toutes les lignes de la section ; filterAgentSections les recalcule après filtrage.
export function agentSections(rows: AgentRow[]): AgentSection[] {
  return sectionsOf(rows).map((section) => ({
    key: section.key === "" ? NONE_KEY : section.key,
    title: section.title,
    rows: section.entries,
    counts: countsOf(section.entries),
  }));
}
