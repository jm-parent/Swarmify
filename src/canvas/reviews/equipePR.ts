import type { CardData } from "../types";

export interface EquipeCarte {
  id: string;
  data: CardData;
}

export interface EquipePR<T extends EquipeCarte = EquipeCarte> {
  // Premier orchestrateur par ordre d'entrée ; undefined s'il n'y en a aucun.
  orchestrateur: T | undefined;
  // Tous les orchestrateurs de la PR : plus d'un élément est un défaut de données à signaler.
  orchestrateurs: T[];
  // Membres qui ne sont pas orchestrateurs : un doublon d'orchestrateur n'y figure pas.
  recrues: T[];
}

// Revue dont une carte est l'orchestrateur, ou undefined : prédicat commun à deriveEquipePR et aux liens du tableau.
export function reviewIdOrchestrateur(data: CardData): string | undefined {
  return data.orchestrator?.reviewId;
}

// Équipe d'une PR, dérivée des seules cartes : appartenance par reviewId (revues de contrôle comprises), correction ou orchestrateur.
export function deriveEquipePR<T extends EquipeCarte>(cartes: T[], reviewId: string): EquipePR<T> {
  const membres = cartes.filter(
    ({ data }) =>
      data.reviewId === reviewId ||
      data.reviewId?.startsWith(`${reviewId}-control-`) ||
      data.correction?.reviewId === reviewId ||
      reviewIdOrchestrateur(data) === reviewId,
  );
  const orchestrateurs = membres.filter(({ data }) => reviewIdOrchestrateur(data) === reviewId);
  return {
    orchestrateur: orchestrateurs[0],
    orchestrateurs,
    recrues: membres.filter(({ data }) => reviewIdOrchestrateur(data) !== reviewId),
  };
}
