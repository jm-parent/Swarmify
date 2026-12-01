import { create } from "zustand";
import type { Viewport } from "@xyflow/react";

// Vue mémorisée avant un zoom, pour le bouton « Retour ». Volontairement hors de `nodes` : pas d'autosave.
interface ViewHistoryState {
  saved: Viewport | null;
  remember: (viewport: Viewport) => void;
  take: () => Viewport | null;
  clear: () => void;
}

export const viewHistory = create<ViewHistoryState>()((set, get) => ({
  saved: null,
  remember: (viewport) => set({ saved: viewport }),
  take: () => {
    const { saved } = get();
    set({ saved: null });
    return saved;
  },
  clear: () => set({ saved: null }),
}));
