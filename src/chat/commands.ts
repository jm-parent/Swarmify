import type { XYPosition } from "@xyflow/react";
import type { BoardStore } from "../canvas/boardStore";
import type { AgentPreset } from "../canvas/terminal/launch";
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
