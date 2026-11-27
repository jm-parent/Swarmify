export interface BoardSnapshot {
  agents: { id: string; name: string }[];
  cards: { id: string; name: string; kind: "note" | "kanban" | "image" }[];
  groups: { id: string; name: string }[]; // vide tant que la feature 002 n'est pas livrée
}

export interface PromptCommand {
  name: string;
  description: string;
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
  const commandLines = commands.map((c) => `- ${c.name} : ${c.description}`).join("\n");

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
