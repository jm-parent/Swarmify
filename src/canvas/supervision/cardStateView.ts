import type { CardStatus } from "../types";

export interface CardStateView {
  label: string;
  shapeClass: string;
  colorClass: string;
  tone: "warn" | "danger" | "accent" | "muted";
}

// Toute carte en cours (running, ou le statut legacy « active ») est « Actif ». Sans hooks installés, « en attente » n'est jamais affiché : même règle que le bandeau.
export function cardStateView(status: CardStatus, hooksEnabled = true): CardStateView {
  const effective: CardStatus = status === "waiting" && !hooksEnabled ? "idle" : status;
  switch (effective) {
    case "waiting":
      return { label: "En attente", shapeClass: "state-shape-triangle", colorClass: "state-color-warn", tone: "warn" };
    case "error":
      return { label: "Erreur", shapeClass: "state-shape-square", colorClass: "state-color-danger", tone: "danger" };
    case "running":
    case "active":
      return { label: "Actif", shapeClass: "state-shape-diamond", colorClass: "state-color-accent", tone: "accent" };
    case "idle":
      return { label: "Inactif", shapeClass: "state-shape-ring", colorClass: "state-color-muted", tone: "muted" };
  }
}
