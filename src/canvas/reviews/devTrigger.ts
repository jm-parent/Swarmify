import { startReviewDispatch } from "./reviewDispatch";

// Temporaire : déclencheur de dev pour valider 009 à la main. Retiré en 010 au profit du drag-and-drop.
declare global {
  interface Window {
    __swarmifyStartReview?: (reviewId: string, orchestratorCardId: string) => Promise<void>;
  }
}

export function installDevTrigger(): void {
  window.__swarmifyStartReview = startReviewDispatch;
}
