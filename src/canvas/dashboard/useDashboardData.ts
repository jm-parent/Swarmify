import { invoke } from "@tauri-apps/api/core";
import { useEffect } from "react";
import { useBoardStore } from "../boardStore";
import { listReviews, REVIEW_POLL_MS, toReportContent, type RawReport, type ReviewRecord } from "../persistence";
import { readCorrection } from "../reviews/correction/correctionApi";
import type { CorrectionRecord } from "../reviews/correction/types";
import { buildDashboardActions, type DashboardAction } from "./actionModel";
import { useDashboardStore } from "./dashboardStore";

interface LoadedActions {
  actions: DashboardAction[];
  availableReports: Set<string>;
}

// Alimente le store du tableau de bord tant qu'il est ouvert. Rien ne tourne à l'import ni panneau fermé.
export function useDashboardData(): void {
  const open = useDashboardStore((s) => s.open);
  const setActions = useDashboardStore((s) => s.setActions);
  const workspaceId = useBoardStore((s) => s.workspaceId);

  // Un changement d'espace de travail efface les actions et la sélection de l'espace précédent.
  useEffect(() => {
    setActions([]);
  }, [workspaceId, setActions]);

  useEffect(() => {
    if (!open) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Un rapport déjà vu disponible ne sera pas relu : le texte complet ne doit pas transiter toutes les 2 s.
    let availableReports = new Set<string>();

    const refresh = async () => {
      try {
        const loaded = await loadActions(workspaceId, availableReports);
        if (stopped) return;
        availableReports = loaded.availableReports;
        setActions(loaded.actions);
      } catch (err) {
        console.error("Chargement du tableau de bord impossible :", err);
      }
      if (!stopped) timer = setTimeout(refresh, REVIEW_POLL_MS);
    };

    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [open, workspaceId, setActions]);
}

async function loadActions(workspaceId: string, knownAvailable: ReadonlySet<string>): Promise<LoadedActions> {
  const reviews: ReviewRecord[] = await listReviews(workspaceId);
  const [corrections, availability] = await Promise.all([
    readCorrections(workspaceId, reviews),
    Promise.all(
      reviews.map(async (review) => {
        const available = knownAvailable.has(review.reviewId) || (await readReportAvailable(workspaceId, review.reviewId));
        return [review.reviewId, available] as const;
      }),
    ),
  ]);
  const availableReports = new Set(availability.filter(([, available]) => available).map(([reviewId]) => reviewId));
  // Aucune donnée de l'app ne porte l'état de la PR : aucune n'est tenue pour fermée. Une PR fusionnée ne doit jamais l'être (seule une PR fermée sans fusion compte).
  const actions = buildDashboardActions(reviews, corrections, Date.now(), () => false, availableReports);
  return { actions, availableReports };
}

// Une review sans enregistrement de correction n'a pas été lancée : elle est absente de la map.
async function readCorrections(
  workspaceId: string,
  reviews: readonly ReviewRecord[],
): Promise<Map<string, CorrectionRecord | "illisible">> {
  const entries = await Promise.all(
    reviews.map(async (review) => [review.reviewId, await readCorrectionEntry(workspaceId, review.reviewId)] as const),
  );
  const corrections = new Map<string, CorrectionRecord | "illisible">();
  for (const [reviewId, entry] of entries) {
    if (entry !== null) corrections.set(reviewId, entry);
  }
  return corrections;
}

async function readCorrectionEntry(
  workspaceId: string,
  reviewId: string,
): Promise<CorrectionRecord | "illisible" | null> {
  try {
    return await readCorrection(workspaceId, reviewId);
  } catch (err) {
    console.error("Lecture de la correction impossible :", err);
    return "illisible";
  }
}

// Le rapport est disponible seulement quand read_review_report renvoie un texte ; absent ou illisible, il ne l'est pas.
async function readReportAvailable(workspaceId: string, reviewId: string): Promise<boolean> {
  try {
    const { report } = await invoke<{ report: RawReport }>("read_review_report", { workspaceId, reviewId });
    return toReportContent(report).kind === "text";
  } catch (err) {
    console.error("Lecture du rapport impossible :", err);
    return false;
  }
}
