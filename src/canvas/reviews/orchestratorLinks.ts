import type { Edge } from "@xyflow/react";
import type { CSSProperties } from "react";
import type { BoardNode } from "../types";
import { deriveEquipePR, reviewIdOrchestrateur } from "./reviewDispatch";

// Même style que les liens de la pieuvre : le flux ne circule que vers une équipe qui a une recrue en mission.
const LIEN_MISSION_STYLE: CSSProperties = { stroke: "var(--accent)", strokeWidth: 2 };

// Liens du tableau : un lien par groupe qui porte une recrue d'une PR, depuis l'orchestrateur de cette PR.
// Les recrues sans groupe n'ont pas de lien ici : elles restent visibles dans la pieuvre.
export function liensOrchestrateurs(nodes: BoardNode[]): Edge[] {
  const groupes = new Map(nodes.filter((n) => n.type === "group").map((n) => [n.id, n]));
  const agents = nodes.filter((n) => n.type === "agent");
  const reviewIds = new Set(agents.flatMap((n) => reviewIdOrchestrateur(n.data) ?? []));
  return [...reviewIds].flatMap((reviewId) => {
    const { orchestrateur, recrues } = deriveEquipePR(agents, reviewId);
    if (!orchestrateur) return [];
    const parGroupe = new Map<string, { groupe: BoardNode; membres: BoardNode[] }>();
    for (const recrue of recrues) {
      const groupe = recrue.parentId ? groupes.get(recrue.parentId) : undefined;
      if (!groupe) continue;
      const entree = parGroupe.get(groupe.id) ?? { groupe, membres: [] };
      entree.membres.push(recrue);
      parGroupe.set(groupe.id, entree);
    }
    return [...parGroupe.values()].map(({ groupe, membres }) => {
      // L'orchestrateur est à droite ou à gauche du groupe : le lien part de la poignée qui fait face au groupe.
      const groupeAGauche = groupe.position.x < orchestrateur.position.x;
      const enMission = membres.some((m) => m.data.assignment === "en mission");
      return {
        id: `orch-lien-${reviewId}-${groupe.id}`,
        source: orchestrateur.id,
        sourceHandle: groupeAGauche ? "gauche" : "droite",
        target: groupe.id,
        targetHandle: groupeAGauche ? "droite" : "gauche",
        animated: enMission,
        style: enMission ? LIEN_MISSION_STYLE : undefined,
        selectable: false,
        deletable: false,
      };
    });
  });
}
