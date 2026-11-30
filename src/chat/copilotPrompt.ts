import type { ArgSpec } from "./registry";

export interface BoardSnapshot {
  agents: { id: string; name: string }[];
  cards: { id: string; name: string; kind: "note" | "kanban" | "image" }[];
  groups: { id: string; name: string }[]; // vide tant que la feature 002 n'est pas livrée
}

export interface PromptCommand {
  name: string;
  description: string;
  args?: readonly ArgSpec[];
}

// Décrit les arguments pour que le modèle sache lesquels il doit fournir, et sous quelle forme.
function argsText(args: readonly ArgSpec[] | undefined): string {
  if (!args || args.length === 0) return "";
  const described = args.map((a) => {
    const type = a.type === "enum" ? `enum : ${(a.values ?? []).join(", ")}` : a.type;
    return `${a.name}${a.required ? "" : " (facultatif)"} (${type}) : ${a.description}`;
  });
  return ` Arguments : ${described.join(" ; ")}.`;
}

// Projection explicite : un champ ajouté au snapshot (un `body`, par exemple) ne sort jamais.
function projectSnapshot(snapshot: BoardSnapshot) {
  return {
    agents: snapshot.agents.map((a) => ({ id: a.id, name: a.name })),
    cards: snapshot.cards.map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
    groups: snapshot.groups.map((g) => ({ id: g.id, name: g.name })),
  };
}

export function buildPrompt(
  message: string,
  snapshot: BoardSnapshot,
  commands: PromptCommand[],
): string {
  const board = JSON.stringify(projectSnapshot(snapshot), null, 2);
  const commandLines = commands.map((c) => `- ${c.name} : ${c.description}${argsText(c.args)}`).join("\n");

  return [
    "Tu es l'assistant du board Swarmify. Réponds à la demande de l'utilisateur et, si nécessaire, propose des actions parmi les commandes autorisées.",
    "",
    "Demande de l'utilisateur :",
    message,
    "",
    "Éléments du board (noms et identifiants uniquement) :",
    board,
    "",
    "Commandes autorisées (les seules actions possibles) :",
    commandLines,
    "",
    "Si un nom désigne plusieurs cibles, demande de préciser sans en choisir une, et n'émets aucune action pour cette cible.",
    "",
    'Format de réponse attendu : {"reply": "...", "actions": [{"name": "...", "args": {...}}]}',
    "Réponds uniquement par cet objet JSON.",
  ].join("\n");
}
