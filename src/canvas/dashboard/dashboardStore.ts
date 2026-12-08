import { create } from "zustand";
import type { DashboardAction, DashboardActionStatus, ThreadProgress } from "./actionModel";

export interface DashboardFilters {
  status: DashboardActionStatus | "all";
  repo: string | "all";
  group: string | "all";
}

export interface DashboardState {
  open: boolean;
  selectedKey: string | null;
  filters: DashboardFilters;
  actions: DashboardAction[];
  threads: Record<string, ThreadProgress>;
  // Horodatage du dernier chargement réussi ; un échec garde l'ancien horodatage et lève `loadFailed`.
  loadedAt: number | null;
  loadFailed: boolean;
  // Incrémenté pour demander un rechargement immédiat (ex. après une archive) ; sans persistance.
  refreshToken: number;
  // Chemin du dossier de la dernière archive réussie ; effacé à une nouvelle archive et à la fermeture du tableau.
  lastArchivePath: string | null;
  setOpen: (open: boolean) => void;
  select: (key: string | null) => void;
  setFilters: (filters: Partial<DashboardFilters>) => void;
  setActions: (actions: DashboardAction[]) => void;
  setThreads: (key: string, progress: ThreadProgress) => void;
  markLoaded: (at: number) => void;
  markLoadFailed: () => void;
  resetLoad: () => void;
  requestRefresh: () => void;
  setLastArchivePath: (path: string | null) => void;
}

export const useDashboardStore = create<DashboardState>()((set, get) => ({
  open: false,
  selectedKey: null,
  filters: { status: "all", repo: "all", group: "all" },
  actions: [],
  threads: {},
  loadedAt: null,
  loadFailed: false,
  refreshToken: 0,
  lastArchivePath: null,
  setOpen: (open) => set(open ? { open } : { open, lastArchivePath: null }),
  select: (key) => set({ selectedKey: key }),
  setFilters: (filters) => set({ filters: { ...get().filters, ...filters } }),
  // La sélection survit à une mise à jour live tant que son action existe encore ; sinon elle est effacée.
  setActions: (actions) => {
    const { selectedKey } = get();
    const stillPresent = selectedKey !== null && actions.some((action) => action.key === selectedKey);
    set({ actions, selectedKey: stillPresent ? selectedKey : null });
  },
  setThreads: (key, progress) => set({ threads: { ...get().threads, [key]: progress } }),
  markLoaded: (at) => set({ loadedAt: at, loadFailed: false }),
  markLoadFailed: () => set({ loadFailed: true }),
  resetLoad: () => set({ loadedAt: null, loadFailed: false }),
  requestRefresh: () => set({ refreshToken: get().refreshToken + 1 }),
  setLastArchivePath: (path) => set({ lastArchivePath: path }),
}));
