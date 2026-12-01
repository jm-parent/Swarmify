import type { CardStatus } from "../types";

export interface CardStateView {
  label: string;
  shapeClass: string;
  colorClass: string;
}

// « Actif » exige le focus ET un état running. Le statut legacy « active » est traité comme running.
export function cardStateView(status: CardStatus, isFocused: boolean): CardStateView {
  switch (status) {
    case "waiting":
      return { label: "En attente", shapeClass: "state-shape-triangle", colorClass: "state-color-warn" };
    case "error":
      return { label: "Erreur", shapeClass: "state-shape-square", colorClass: "state-color-danger" };
    case "running":
    case "active":
      return isFocused
        ? { label: "Actif", shapeClass: "state-shape-diamond", colorClass: "state-color-accent" }
        : { label: "En cours", shapeClass: "state-shape-dot", colorClass: "state-color-success" };
    case "idle":
      return { label: "Inactif", shapeClass: "state-shape-ring", colorClass: "state-color-muted" };
  }
}
