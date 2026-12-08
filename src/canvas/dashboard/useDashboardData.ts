import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef } from "react";
import { listReviews, REVIEW_POLL_MS, toReportContent, type RawReport, type ReviewRecord } from "../persistence";
import { readCorrection } from "../reviews/correction/correctionApi";
import type { CorrectionRecord } from "../reviews/correction/types";
import { buildDashboardActions, toThreadProgress, type DashboardAction } from "./actionModel";
import { useDashboardStore } from "./dashboardStore";

interface LoadedActions {
  actions: DashboardAction[];
  availableReports: Set<string>;
}

interface ReviewThreadCounts {
  comments: number;
  replies: number;
  resolved: number;
}

// Chaque action avec PR fait un appel gh par relecture des fils : la cadence reste plus lente que la liste.
const THREADS_POLL_MS = 10_000;

// Alimente le store du tableau de bord tant qu'il est ouvert. Rien ne tourne à l'import ni panneau fermé.
export function useDashboardData(workspaceId: string): void {
  const open = useDashboardStore((s) => s.open);
  const setActions = useDashboardStore((s) => s.setActions);
  // Clés dont une lecture des fils est en cours : une même clé n'est jamais demandée deux fois à la fois.
  const threadsInFlight = useRef(new Set<string>());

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
    // Clés dont la lecture des fils a déjà échoué : l'erreur n'est journalisée qu'une fois par épisode.
    const threadErrorKeys = new Set<string>();
    // Le premier tick lit les fils tout de suite ; les suivants attendent THREADS_POLL_MS.
    let lastThreadsAt = 0;

    const refresh = async () => {
      try {
        const loaded = await loadActions(workspaceId, availableReports);
        if (stopped) return;
        availableReports = loaded.availableReports;
        setActions(loaded.actions);
      } catch (err) {
        console.error("Chargement du tableau de bord impossible :", err);
      }
      if (!stopped && Date.now() - lastThreadsAt >= THREADS_POLL_MS) {
        lastThreadsAt = Date.now();
        refreshThreads(workspaceId, useDashboardStore.getState().actions, threadErrorKeys, threadsInFlight.current, () => stopped);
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

// Lance la lecture des fils de chaque action sans l'attendre : un appel `gh` lent ne retarde pas la liste.
function refreshThreads(
  workspaceId: string,
  actions: readonly DashboardAction[],
  errorKeys: Set<string>,
  inFlight: Set<string>,
  isStopped: () => boolean,
): void {
  for (const { key } of actions) {
    if (inFlight.has(key)) continue;
    inFlight.add(key);
    invoke<ReviewThreadCounts>("read_review_thread_counts", { workspaceId, reviewId: key })
      .then((counts) => {
        // Un résultat tardif (panneau fermé ou autre espace) n'est pas appliqué.
        if (isStopped()) return;
        useDashboardStore.getState().setThreads(key, toThreadProgress(counts, new Date().toISOString()));
        errorKeys.delete(key);
      })
      .catch((err: unknown) => {
        if (isStopped() || errorKeys.has(key)) return;
        errorKeys.add(key);
        console.error("Lecture des fils de discussion impossible :", err);
      })
      .finally(() => {
        inFlight.delete(key);
      });
  }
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
