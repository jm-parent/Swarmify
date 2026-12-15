import { createContext, useContext } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { NodeChangeset, XYPosition } from "@xyflow/react";
import * as groupOps from "./groups/groupOps";
import { layoutWorkspace } from "./groups/workspaceLayout";
import { markFreshGroup } from "./animations/groupMotion";
import { followReportCards, isRetiredReportNode, restackMeasuredReports } from "./reports/reportOps";
import { makePersonId, pickAgentName } from "./agentNames";
import { forgetPersonLog, reviveRetiredLog } from "./agentLog";
import type { AgentPreset } from "./terminal/launch";
import type { BoardNode, CardType, GithubKind, GithubRepo, GithubStateFilter, GroupRole, GroupTeamType, ImageAsset } from "./types";

const HISTORY_LIMIT = 100;
const PASTE_OFFSET = 40;

function sameLayout(a: BoardNode, b: BoardNode): boolean {
  return (
    a.position.x === b.position.x &&
    a.position.y === b.position.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.parentId === b.parentId
  );
}

export function createCard(
  type: CardType,
  position: XYPosition,
  takenAgents: readonly BoardNode[] = [],
  workspaceId?: string,
): BoardNode {
  const base = { id: crypto.randomUUID(), type, position, selected: false };
  if (type === "note") {
    return {
      ...base,
      width: 280,
      height: 200,
      data: { title: "Note", status: "idle", collapsed: false, body: "" },
    };
  }
  if (type === "agent") {
    const agents = takenAgents.filter((n) => n.type === "agent");
    const takenTitles = agents.map((n) => n.data.title);
    // Carte héritée sans personId : elle garde l'identifiant dérivé de son titre, pour éviter une collision.
    const takenPersonIds = agents.map((n) => n.data.personId ?? makePersonId(n.data.title));
    const displayName = pickAgentName(takenTitles);
    const personId = makePersonId(displayName, takenPersonIds);
    // Une personne re-créée sous un identifiant retiré doit pouvoir de nouveau journaliser.
    if (workspaceId) reviveRetiredLog(workspaceId, personId);
    return {
      ...base,
      width: 560,
      height: 380,
      data: {
        title: displayName,
        displayName,
        personId,
        assignment: "libre",
        status: "idle",
        collapsed: false,
        terminal: { shell: "powershell", preset: "copilot", cwd: "", sessionId: crypto.randomUUID() },
      },
    };
  }
  if (type === "agents-panel") {
    return {
      ...base,
      width: 320,
      height: 360,
      data: { title: "Gestion des Agents", status: "idle", collapsed: false },
    };
  }
  return {
    ...base,
    width: 280,
    height: 260,
    data: { title: "Kanban", status: "idle", collapsed: false, items: [] },
  };
}

function seedNodes(): BoardNode[] {
  const note = createCard("note", { x: 0, y: 0 });
  note.data = { ...note.data, title: "Bienvenue", body: "# Swarmify\n\nGlisse, zoome, ajoute des cartes." };
  const kanban = createCard("kanban", { x: 340, y: 0 });
  kanban.data = {
    ...kanban.data,
    title: "Tâches",
    items: [{ id: crypto.randomUUID(), text: "Socle canvas", done: true }],
  };
  return [note, kanban];
}

// Recalcule les cadres dont un membre vient de partir ou de changer de taille.
function refitGroups(nodes: BoardNode[], groupIds: Set<string>): BoardNode[] {
  let next = nodes;
  for (const id of groupIds) {
    if (next.some((n) => n.id === id && n.type === "group")) next = groupOps.fitGroup(next, id);
  }
  return next;
}

// Un personId peut porter plusieurs cartes (doublons de correction) : le journal n'est effacé que s'il n'en reste aucune.
function forgetRemovedPersons(before: BoardNode[], after: BoardNode[], workspaceId: string): void {
  const remaining = new Set(after.map((n) => n.id));
  const kept = new Set(after.map((n) => n.data.personId));
  const removed = new Set(
    before.flatMap((n) => (n.type === "agent" && !remaining.has(n.id) && n.data.personId ? [n.data.personId] : [])),
  );
  for (const personId of removed) if (!kept.has(personId)) forgetPersonLog(workspaceId, personId);
}

// Une carte présente après annulation ou rétablissement est vivante : son journal reprend ses lignes.
function reviveRestoredPersons(nodes: BoardNode[], workspaceId: string): void {
  for (const n of nodes) if (n.type === "agent" && n.data.personId) reviveRetiredLog(workspaceId, n.data.personId);
}

export type CardSignalState = "running" | "waiting" | "idle";

export interface CardSignal {
  state: CardSignalState;
  // Epoch en millisecondes, tel qu'écrit par le hook.
  at: number;
  // Outil en cours d'exécution (PreToolUse), absent sinon.
  tool?: string | null;
}

// Évite de notifier les abonnés à chaque relecture (1 s) quand rien n'a changé.
function sameSignals(a: Record<string, CardSignal>, b: Record<string, CardSignal>): boolean {
  const ids = Object.keys(b);
  if (Object.keys(a).length !== ids.length) return false;
  return ids.every(
    (id) =>
      a[id]?.state === b[id].state &&
      a[id]?.at === b[id].at &&
      (a[id]?.tool ?? null) === (b[id].tool ?? null),
  );
}

export interface BoardState {
  workspaceId: string;
  folder: string;
  nodes: BoardNode[];
  past: BoardNode[][];
  future: BoardNode[][];
  // Prévisualisation du dépôt d'un agent pendant le glissement (hors historique).
  dropPreview: { groupId: string; rect: { x: number; y: number; width: number; height: number } } | null;
  clipboard: BoardNode[];
  // Transitoires, jamais persistés (data-model « État transitoire »).
  signals: Record<string, CardSignal>;
  // Epoch en millisecondes du dernier lancement PTY réussi de chaque carte.
  launchedAt: Record<string, number>;
  // Écran Réglages ouvert : partagé entre le sélecteur de workspace et le bandeau du board.
  settingsOpen: boolean;
  onNodesChange: (changes: NodeChangeset<BoardNode>) => void;
  checkpoint: () => void;
  addCard: (type: CardType, position: XYPosition) => string;
  addGithubCard: (kind: GithubKind, repo: GithubRepo | null, position?: XYPosition) => string | null;
  setGithubRepo: (id: string, repo: GithubRepo) => void;
  setGithubState: (id: string, state: GithubStateFilter) => void;
  addImageCard: (asset: ImageAsset, position: XYPosition, size: { width: number; height: number }) => string;
  replaceImage: (id: string, asset: ImageAsset) => void;
  patchImageAsset: (id: string, fromFile: string, asset: ImageAsset) => void;
  updateCard: (id: string, patch: Partial<BoardNode["data"]>) => void;
  deleteSelected: (withAgents?: boolean) => void;
  removeCard: (id: string, withAgents?: boolean) => void;
  clearSelection: () => void;
  copySelected: () => void;
  paste: () => string[];
  undo: () => void;
  redo: () => void;
  // Actions de groupe (contrat : specs/002-agent-groups/contracts/group-api.md).
  createGroup: (options?: { name?: string; role?: GroupRole; teamType?: GroupTeamType; position?: XYPosition }) => string;
  createGroupWithAgents: (options: {
    name: string;
    role: GroupRole;
    position: XYPosition;
    presets: AgentPreset[];
  }) => string;
  renameGroup: (id: string, name: string) => void;
  setGroupRole: (id: string, role: GroupRole) => void;
  addAgentToGroup: (agentId: string, groupId: string) => void;
  removeAgentFromGroup: (agentId: string) => void;
  deleteGroup: (id: string) => void;
  resizeGroup: (id: string, width: number, height: number) => void;
  arrangeGroup: (id: string) => void;
  reorganizeWorkspace: () => boolean;
  addNewAgentToGroup: (groupId: string) => string;
  addAgentsToGroup: (groupId: string, presets: AgentPreset[]) => string[];
  settleMembership: (agentIds: string[]) => void;
  updateDropPreview: (agentId: string) => void;
  clearDropPreview: () => void;
  moveReportCards: (groupId: string, delta: XYPosition, skip?: ReadonlySet<string>) => void;
  refitGroupOf: (nodeId: string) => void;
  markCardLaunched: (id: string) => void;
  // Remplace tout le registre des signaux (appelé par le polling).
  setSignals: (signals: Record<string, CardSignal>) => void;
  setSettingsOpen: (open: boolean) => void;
}

export type BoardStore = StoreApi<BoardState>;

export function createBoardStore(workspaceId: string, folder: string, nodes?: BoardNode[]): BoardStore {
  return createStore<BoardState>()((set, get) => ({
    workspaceId,
    folder,
    nodes: nodes ?? seedNodes(),
    past: [],
    future: [],
    dropPreview: null,
    clipboard: [],
    signals: {},
    launchedAt: {},
    settingsOpen: false,

    onNodesChange: (changes) => {
      const before = get().nodes;
      set({ nodes: restackMeasuredReports(before, changes.applyTo(before)) });
    },

    // Appelé avant une modification structurelle (ajout, suppression, déplacement, redimensionnement).
    // L'édition de texte dans une carte ne passe pas par l'historique.
    checkpoint: () =>
      set((s) => ({ past: [...s.past, s.nodes].slice(-HISTORY_LIMIT), future: [] })),

    addCard: (type, position) => {
      get().checkpoint();
      const card = createCard(type, position, get().nodes, get().workspaceId);
      set((s) => ({
        nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), { ...card, selected: true }],
      }));
      return card.id;
    },

    addGithubCard: (kind, repo, position = { x: 0, y: 0 }) => {
      if (get().nodes.some((n) => n.type === kind)) return null;
      get().checkpoint();
      const card: BoardNode = {
        id: crypto.randomUUID(),
        type: kind,
        position,
        width: 360,
        height: 420,
        selected: true,
        data: {
          title: kind === "issues" ? "Issues" : "Pull requests",
          status: "idle",
          collapsed: false,
          github: { repo, state: "open" },
        },
      };
      set((s) => ({
        nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), card],
      }));
      return card.id;
    },

    addImageCard: (asset, position, size) => {
      get().checkpoint();
      const id = crypto.randomUUID();
      const card: BoardNode = {
        id,
        type: "image",
        position,
        width: size.width,
        height: size.height,
        selected: true,
        data: { title: asset.originalName, status: "idle", collapsed: false, image: asset },
      };
      set((s) => ({
        nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), card],
      }));
      return id;
    },

    // Remplace l'image d'une carte existante (position et taille inchangées). Annulable.
    replaceImage: (id, asset) => {
      if (!get().nodes.some((n) => n.id === id)) return;
      get().checkpoint();
      set((s) => ({
        nodes: s.nodes.map((n) =>
          n.id === id ? { ...n, data: { ...n.data, title: asset.originalName, image: asset } } : n,
        ),
      }));
    },

    // Change seulement l'asset d'une carte (copie en arrière-plan). Pas de point d'annulation : le collage reste annulable tel quel.
    // Les instantanés de l'historique sont mis à jour aussi, sinon annuler ramènerait le fichier d'origine.
    // Seul un état dont l'image est encore fromFile est mis à jour : un remplacement fait entre-temps n'est pas écrasé.
    patchImageAsset: (id, fromFile, asset) => {
      const withAsset = (nodes: BoardNode[]) =>
        nodes.some((n) => n.id === id && n.data.image?.file === fromFile)
          ? nodes.map((n) => (n.id === id && n.data.image?.file === fromFile ? { ...n, data: { ...n.data, image: asset } } : n))
          : nodes;
      set((s) => ({
        nodes: withAsset(s.nodes),
        past: s.past.map(withAsset),
        future: s.future.map(withAsset),
      }));
    },

    updateCard: (id, patch) => {
      set((s) => ({
        nodes: s.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n)),
      }));
      if (patch.personId) reviveRetiredLog(get().workspaceId, patch.personId);
    },

    // Changer le repo est une saisie, comme l'édition d'un texte : pas de point d'annulation.
    setGithubRepo: (id, repo) =>
      set((s) => ({
        nodes: s.nodes.map((n) =>
          n.id === id && n.data.github ? { ...n, data: { ...n.data, github: { ...n.data.github, repo } } } : n,
        ),
      })),

    // Changer le filtre d'état est une saisie, comme le repo : pas de point d'annulation.
    setGithubState: (id, state) =>
      set((s) => ({
        nodes: s.nodes.map((n) =>
          n.id === id && n.data.github ? { ...n, data: { ...n.data, github: { ...n.data.github, state } } } : n,
        ),
      })),

    clearSelection: () => set((s) => ({ nodes: s.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)) })),

    deleteSelected: (withAgents = false) => {
      const { nodes } = get();
      if (!nodes.some((n) => n.selected)) return;
      get().checkpoint();
      const selectedGroups = new Set(nodes.filter((n) => n.type === "group" && n.selected).map((n) => n.id));
      // Un membre d'un cadre supprimé est libéré, jamais supprimé (FR-012), sauf si l'utilisateur supprime aussi les agents.
      const released = new Set(
        withAgents
          ? []
          : nodes
              .filter((n) => n.selected && n.parentId !== undefined && selectedGroups.has(n.parentId))
              .map((n) => n.id),
      );
      const doomed = new Set(nodes.filter((n) => n.selected && !released.has(n.id)).map((n) => n.id));
      const parents = new Set(
        nodes.filter((n) => doomed.has(n.id) && n.parentId !== undefined).map((n) => n.parentId as string),
      );
      let next = nodes;
      for (const id of selectedGroups) next = groupOps.deleteGroup(next, id, withAgents);
      next = next.filter((n) => !doomed.has(n.id)).map((n) => (released.has(n.id) ? { ...n, selected: false } : n));
      const before = get().nodes;
      set({ nodes: refitGroups(next, parents) });
      forgetRemovedPersons(before, get().nodes, get().workspaceId);
    },

    removeCard: (id, withAgents = false) => {
      const target = get().nodes.find((n) => n.id === id);
      get().checkpoint();
      const before = get().nodes;
      set((s) => {
        if (target?.type === "group") return { nodes: groupOps.deleteGroup(s.nodes, id, withAgents) };
        const parents = new Set(target?.parentId !== undefined ? [target.parentId] : []);
        return { nodes: refitGroups(s.nodes.filter((n) => n.id !== id), parents) };
      });
      forgetRemovedPersons(before, get().nodes, get().workspaceId);
    },

    copySelected: () => {
      set((s) => ({
        // Un cadre n'est pas copiable (FR-017). Un agent copié reçoit sa position absolue et n'appartient à aucun groupe.
        clipboard: structuredClone(
          s.nodes
            .filter((n) => n.selected && n.type !== "group")
            .map((n) => {
              const copy: BoardNode = { ...n, position: groupOps.absolutePosition(s.nodes, n) };
              delete copy.parentId;
              return copy;
            }),
        ),
      }));
    },

    paste: () => {
      const { clipboard } = get();
      if (clipboard.length === 0) return [];
      get().checkpoint();
      const pasted = clipboard.map((n) => ({
        ...structuredClone(n),
        id: crypto.randomUUID(),
        position: { x: n.position.x + PASTE_OFFSET, y: n.position.y + PASTE_OFFSET },
        selected: true,
      }));
      set((s) => ({
        nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), ...pasted],
      }));
      reviveRestoredPersons(pasted, get().workspaceId);
      return pasted.map((n) => n.id);
    },

    undo: () => {
      const { past, nodes, future } = get();
      if (past.length === 0) return;
      set({
        nodes: past[past.length - 1],
        past: past.slice(0, -1),
        future: [nodes, ...future],
      });
      forgetRemovedPersons(nodes, get().nodes, get().workspaceId);
      reviveRestoredPersons(get().nodes, get().workspaceId);
    },

    redo: () => {
      const { past, nodes, future } = get();
      if (future.length === 0) return;
      set({
        nodes: future[0],
        past: [...past, nodes],
        future: future.slice(1),
      });
      forgetRemovedPersons(nodes, get().nodes, get().workspaceId);
      reviveRestoredPersons(get().nodes, get().workspaceId);
    },

    // Le pur calcule d'abord : une erreur (nom vide, rôle inconnu) ne laisse aucun point d'annulation.
    createGroup: (options = {}) => {
      const { nodes, id } = groupOps.createGroup(get().nodes, options);
      markFreshGroup(id);
      get().checkpoint();
      set({ nodes });
      return id;
    },

    // Un seul point d'annulation : le groupe, ses agents et leur rangement.
    createGroupWithAgents: ({ name, role, position, presets }) => {
      const created = groupOps.createGroup(get().nodes, { name, role, position });
      markFreshGroup(created.id);
      let nodes = created.nodes;
      for (const preset of presets) {
        const card = createCard("agent", position, nodes, get().workspaceId);
        const agent: BoardNode = {
          ...card,
          selected: false,
          data: { ...card.data, terminal: { shell: "powershell", preset, cwd: "", sessionId: crypto.randomUUID() } },
        };
        nodes = groupOps.addAgentToGroup([...nodes, agent], agent.id, created.id);
      }
      get().checkpoint();
      set({ nodes: groupOps.arrangeGroup(nodes, created.id) });
      return created.id;
    },

    renameGroup: (id, name) => {
      const nodes = groupOps.renameGroup(get().nodes, id, name);
      get().checkpoint();
      set({ nodes });
    },

    setGroupRole: (id, role) => {
      const nodes = groupOps.setGroupRole(get().nodes, id, role);
      get().checkpoint();
      set({ nodes });
    },

    addAgentToGroup: (agentId, groupId) => {
      const nodes = groupOps.addAgentToGroup(get().nodes, agentId, groupId);
      get().checkpoint();
      set({ nodes });
    },

    removeAgentFromGroup: (agentId) => {
      const nodes = groupOps.removeAgentFromGroup(get().nodes, agentId);
      get().checkpoint();
      set({ nodes });
    },

    deleteGroup: (id) => {
      const nodes = groupOps.deleteGroup(get().nodes, id);
      get().checkpoint();
      set({ nodes });
    },

    // Pas de checkpoint : le point d'annulation est pris au début du geste (onResizeStart), voir contracts/group-api.md.
    resizeGroup: (id, width, height) => {
      set({ nodes: groupOps.resizeGroup(get().nodes, id, { width, height }) });
    },

    arrangeGroup: (id) => {
      const nodes = groupOps.arrangeGroup(get().nodes, id);
      if (nodes === get().nodes) return;
      get().checkpoint();
      set({ nodes });
    },

    // Renvoie false, sans entrée d'historique, quand la disposition est déjà en place.
    reorganizeWorkspace: () => {
      const current = get().nodes;
      const laidOut = new Map(layoutWorkspace(current.filter((n) => !isRetiredReportNode(n))).map((n) => [n.id, n]));
      const nodes = current.map((n) => laidOut.get(n.id) ?? n);
      if (nodes.every((n, i) => sameLayout(n, current[i]))) return false;
      get().checkpoint();
      set({ nodes });
      return true;
    },

    // Un seul point d'annulation : création, rattachement et rangement de chaque agent.
    addAgentsToGroup: (groupId, presets) => {
      const group = get().nodes.find((n) => n.id === groupId);
      if (!group || presets.length === 0) return [];
      get().checkpoint();
      let nodes: BoardNode[] = get().nodes.map((n) => ({ ...n, selected: false }));
      const ids: string[] = [];
      for (const preset of presets) {
        const card = createCard("agent", group.position, nodes, get().workspaceId);
        const agent: BoardNode = {
          ...card,
          selected: false,
          data: { ...card.data, terminal: { shell: "powershell", preset, cwd: "", sessionId: crypto.randomUUID() } },
        };
        nodes = groupOps.addAgentToGroup([...nodes, agent], agent.id, groupId);
        ids.push(agent.id);
      }
      set({ nodes: groupOps.arrangeGroup(nodes, groupId) });
      return ids;
    },

    // Un seul point d'annulation : création, rattachement et rangement de chaque agent.
    addNewAgentToGroup: (groupId) => {
      const group = get().nodes.find((n) => n.id === groupId);
      if (!group) return "";
      get().checkpoint();
      const card = createCard("agent", group.position, get().nodes, get().workspaceId);
      const added = [...get().nodes.map((n) => ({ ...n, selected: false })), { ...card, selected: true }];
      set({ nodes: groupOps.arrangeGroup(groupOps.addAgentToGroup(added, card.id, groupId), groupId) });
      return card.id;
    },

    // Pas de checkpoint : le point est pris au début du glissement (onNodeDragStart).
    // Un agent qui rejoint un groupe déclenche le rangement de ce groupe.
    settleMembership: (agentIds) => {
      const before = get().nodes;
      let nodes = groupOps.settleMembership(before, agentIds);
      const joined = new Set<string>();
      for (const agentId of agentIds) {
        const groupId = nodes.find((n) => n.id === agentId)?.parentId;
        const previous = before.find((n) => n.id === agentId)?.parentId;
        if (groupId && groupId !== previous) joined.add(groupId);
      }
      for (const groupId of joined) nodes = groupOps.arrangeGroup(nodes, groupId);
      set({ nodes, dropPreview: null });
    },

    updateDropPreview: (agentId) => {
      const next = groupOps.dropPreview(get().nodes, agentId);
      if (JSON.stringify(next) === JSON.stringify(get().dropPreview)) return;
      set({ dropPreview: next });
    },

    clearDropPreview: () => set({ dropPreview: null }),

    moveReportCards: (groupId, delta, skip) => set({ nodes: followReportCards(get().nodes, groupId, delta, skip) }),

    // Pas de checkpoint : le point d'annulation est déjà pris au début du geste (CardFrame, onResizeStart).
    refitGroupOf: (nodeId) => {
      const parent = get().nodes.find((n) => n.id === nodeId)?.parentId;
      if (parent === undefined) return;
      set({ nodes: refitGroups(get().nodes, new Set([parent])) });
    },

    markCardLaunched: (id) => set({ launchedAt: { ...get().launchedAt, [id]: Date.now() } }),

    setSignals: (signals) => set((state) => (sameSignals(state.signals, signals) ? state : { signals })),

    setSettingsOpen: (open) => set({ settingsOpen: open }),
  }));
}

export const BoardContext = createContext<BoardStore | null>(null);

export function useBoardApi(): BoardStore {
  const store = useContext(BoardContext);
  if (!store) throw new Error("useBoardApi doit être utilisé dans un BoardContext.Provider");
  return store;
}

export function useBoardStore<T>(selector: (s: BoardState) => T): T {
  return useStore(useBoardApi(), selector);
}

