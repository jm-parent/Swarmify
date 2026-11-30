import type { XYPosition } from "@xyflow/react";
import type { BoardStore } from "../canvas/boardStore";
import { DEFAULT_GROUP_NAME, DEFAULT_GROUP_SIZE, GROUP_ROLES } from "../canvas/groups/groupOps";
import type { AgentPreset } from "../canvas/terminal/launch";
import type { GroupRole } from "../canvas/types";
import { getCommand, registerCommand, type CommandDefinition } from "./registry";

// Moitié de la taille par défaut d'une carte : la carte est centrée sur la vue, comme dans la barre d'ajout.
const HALF_CARD = { x: 140, y: 100 };

export interface ChatContext {
  store: BoardStore;
  screenCenter: () => XYPosition;
  fitView: () => void;
  resetZoom: () => void;
}

function cardPosition(ctx: ChatContext): XYPosition {
  const center = ctx.screenCenter();
  return { x: center.x - HALF_CARD.x, y: center.y - HALF_CARD.y };
}

interface CreateAgentArgs {
  provider: AgentPreset;
  name?: string;
}

interface CreateCardArgs {
  kind: "note" | "kanban";
}

interface MoveCameraArgs {
  target: "fit" | "reset";
}

// Idempotent : le module peut être rechargé à chaud, et le registre refuse les doublons.
function register<A, C>(def: CommandDefinition<A, C>) {
  if (!getCommand(def.name)) registerCommand(def);
}

register<CreateAgentArgs, ChatContext>({
  name: "create_agent",
  description: "Crée un agent dans la vue courante. provider : claude, codex, copilot ou shell. name : nom optionnel.",
  args: [
    { name: "provider", type: "enum", required: true, values: ["claude", "codex", "copilot", "shell"], description: "CLI de l'agent" },
    { name: "name", type: "string", required: false, description: "Nom affiché sur la carte" },
  ],
  run: ({ provider, name }, ctx) => {
    const id = ctx.store.getState().addCard("agent", cardPosition(ctx));
    ctx.store.getState().updateCard(id, {
      ...(name?.trim() ? { title: name.trim() } : {}),
      terminal: { shell: "powershell", preset: provider, cwd: "", sessionId: crypto.randomUUID() },
    });
    return { name: "create_agent", status: "done", message: `Agent créé (${provider}).`, cardId: id };
  },
});

register<CreateCardArgs, ChatContext>({
  name: "create_card",
  description: "Ajoute une carte note ou kanban dans la vue courante. kind : note ou kanban.",
  args: [{ name: "kind", type: "enum", required: true, values: ["note", "kanban"], description: "Type de carte" }],
  run: ({ kind }, ctx) => {
    const id = ctx.store.getState().addCard(kind, cardPosition(ctx));
    return { name: "create_card", status: "done", message: `Carte ${kind} ajoutée.`, cardId: id };
  },
});

register<MoveCameraArgs, ChatContext>({
  name: "move_camera",
  description: "Change la vue. target : fit pour ajuster tout le contenu, reset pour revenir à 100 %.",
  args: [{ name: "target", type: "enum", required: true, values: ["fit", "reset"], description: "Cadrage demandé" }],
  run: ({ target }, ctx) => {
    if (target === "fit") ctx.fitView();
    else ctx.resetZoom();
    return { name: "move_camera", status: "done", message: target === "fit" ? "Vue ajustée." : "Zoom à 100 %." };
  },
});

const PROVIDER_VALUES = ["claude", "codex", "copilot", "shell"] as const;
const MAX_AGENTS = 12;

function clampCount(count: number | undefined): number {
  return Math.min(MAX_AGENTS, Math.max(0, Math.round(count ?? 0)));
}

function groupsNamed(ctx: ChatContext, name: string) {
  const wanted = name.trim().toLowerCase();
  return ctx.store
    .getState()
    .nodes.filter((n) => n.type === "group" && n.data.title.trim().toLowerCase() === wanted);
}

interface CreateGroupArgs {
  name?: string;
  role?: GroupRole;
  provider?: AgentPreset;
  count?: number;
}

interface AddAgentsArgs {
  group: string;
  provider?: AgentPreset;
  count: number;
}

register<CreateGroupArgs, ChatContext>({
  name: "create_group",
  description:
    "Crée un groupe au centre de la vue, avec count agents (0 à 12) du CLI provider. Pour un nouveau groupe avec ses agents, utilise cette commande et count, pas add_agents_to_group dans le même lot.",
  args: [
    { name: "name", type: "string", required: false, description: "Nom du groupe (Nouveau groupe si absent)" },
    { name: "role", type: "enum", required: false, values: GROUP_ROLES, description: "Rôle du groupe" },
    { name: "provider", type: "enum", required: false, values: PROVIDER_VALUES, description: "CLI des agents créés (copilot par défaut)" },
    { name: "count", type: "number", required: false, description: "Nombre d'agents créés dans le groupe (0 par défaut)" },
  ],
  run: ({ name, role, provider, count }, ctx) => {
    const title = name?.trim() || DEFAULT_GROUP_NAME;
    const center = ctx.screenCenter();
    const presets = Array.from({ length: clampCount(count) }, () => provider ?? "copilot");
    const groupId = ctx.store.getState().createGroupWithAgents({
      name: title,
      role: role ?? "general",
      presets,
      position: { x: center.x - DEFAULT_GROUP_SIZE.width / 2, y: center.y - DEFAULT_GROUP_SIZE.height / 2 },
    });
    return {
      name: "create_group",
      status: "done",
      message: `Groupe « ${title} » créé avec ${presets.length} agent${presets.length > 1 ? "s" : ""}.`,
      cardId: groupId,
    };
  },
});

register<AddAgentsArgs, ChatContext>({
  name: "add_agents_to_group",
  description:
    "Ajoute count agents (1 à 12) du CLI provider au groupe existant dont le nom est group. Le groupe doit déjà exister au moment de la demande.",
  args: [
    { name: "group", type: "string", required: true, description: "Nom du groupe existant" },
    { name: "provider", type: "enum", required: false, values: PROVIDER_VALUES, description: "CLI des agents (copilot par défaut)" },
    { name: "count", type: "number", required: true, description: "Nombre d'agents à ajouter (1 à 12)" },
  ],
  resolve: ({ group }, ctx) => {
    const found = groupsNamed(ctx, group);
    if (found.length === 0) throw new Error(`Groupe introuvable : « ${group} ».`);
    if (found.length > 1) {
      return { ok: false, candidates: found.map((n) => ({ id: n.id, label: n.data.title, kind: "group" as const })) };
    }
    return { ok: true };
  },
  run: ({ group, provider, count }, ctx) => {
    const [target] = groupsNamed(ctx, group);
    const presets = Array.from({ length: clampCount(count) }, () => provider ?? "copilot");
    const ids = ctx.store.getState().addAgentsToGroup(target.id, presets);
    if (ids.length === 0) {
      return { name: "add_agents_to_group", status: "failed", message: "Aucun agent ajouté." };
    }
    return {
      name: "add_agents_to_group",
      status: "done",
      message: `${ids.length} agent${ids.length > 1 ? "s" : ""} ajouté${ids.length > 1 ? "s" : ""} au groupe « ${target.data.title} ».`,
      cardId: ids[0],
    };
  },
});
