import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef } from "react";
import { CONTROL_REVIEW_ID, listReviews, REVIEW_POLL_MS, toReportContent, type RawReport, type ReviewRecord } from "../persistence";
import { readCorrection } from "../reviews/correction/correctionApi";
import type { CorrectionRecord } from "../reviews/correction/types";
import { buildDashboardActions, toThreadProgress, type DashboardAction } from "./actionModel";
import { useDashboardStore } from "./dashboardStore";
import type { PrRef } from "../types";

interface LoadedActions {
  actions: DashboardAction[];
  availableReports: Set<string>;
}

interface ReviewThreadCounts {
  comments: number;
  replies: number;
  resolved: number;
}

interface PrStateEntry {
  pr: PrRef;
  state: string;
}

// Chaque action avec PR fait un appel gh pour ses fils et un pour l'état de sa PR : la cadence reste plus lente que la liste.
const THREADS_POLL_MS = 10_000;
// Au plus 4 appels `gh` simultanés pour les fils, pour ne pas lancer un processus par action.
const THREADS_CONCURRENCY = 4;

// Alimente le store du tableau de bord tant qu'il est ouvert. Rien ne tourne à l'import ni panneau fermé.
export function useDashboardData(workspaceId: string): void {
  const open = useDashboardStore((s) => s.open);
  const setActions = useDashboardStore((s) => s.setActions);
  const markLoaded = useDashboardStore((s) => s.markLoaded);
  const markLoadFailed = useDashboardStore((s) => s.markLoadFailed);
  const resetLoad = useDashboardStore((s) => s.resetLoad);
  const setLastArchivePath = useDashboardStore((s) => s.setLastArchivePath);
  // Un incrément (ex. après archive) relance l'effet de sondage : lecture immédiate, sans attendre REVIEW_POLL_MS.
  const refreshToken = useDashboardStore((s) => s.refreshToken);
  // Clés dont une lecture des fils est en cours : une même clé n'est jamais demandée deux fois à la fois.
  const threadsInFlight = useRef(new Set<string>());

  // Un changement d'espace de travail efface les actions, l'état de chargement et le chemin d'archive de l'espace précédent.
  useEffect(() => {
    setActions([]);
    resetLoad();
    setLastArchivePath(null);
  }, [workspaceId, setActions, resetLoad, setLastArchivePath]);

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
    // Clés `owner/repo#n` des PR fermées sans fusion, mises à jour à la cadence lente.
    const closedPrs = new Set<string>();
    const prStatesInFlight = { current: false };

    const refresh = async () => {
      try {
        const loaded = await loadActions(workspaceId, availableReports, (prRef) => closedPrs.has(prKey(prRef)));
        if (stopped) return;
        availableReports = loaded.availableReports;
        setActions(loaded.actions);
        markLoaded(Date.now());
      } catch (err) {
        if (stopped) return;
        markLoadFailed();
        console.error("Chargement du tableau de bord impossible :", err);
      }
      if (!stopped && Date.now() - lastThreadsAt >= THREADS_POLL_MS) {
        lastThreadsAt = Date.now();
        const { actions } = useDashboardStore.getState();
        refreshThreads(workspaceId, actions, threadErrorKeys, threadsInFlight.current, () => stopped);
        refreshPrStates(actions, closedPrs, prStatesInFlight, () => stopped);
      }
      if (!stopped) timer = setTimeout(refresh, REVIEW_POLL_MS);
    };

    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [open, workspaceId, refreshToken, setActions, markLoaded, markLoadFailed]);
}

// Lit les fils des actions par lots de THREADS_CONCURRENCY appels `gh` simultanés, sans attendre le résultat.
function refreshThreads(
  workspaceId: string,
  actions: readonly DashboardAction[],
  errorKeys: Set<string>,
  inFlight: Set<string>,
  isStopped: () => boolean,
): void {
  const queue = actions.map(({ key }) => key).filter((key) => !inFlight.has(key));
  for (const key of queue) inFlight.add(key);
  const drain = (): void => {
    if (isStopped()) {
      // Panneau fermé : les clés non lues sont libérées pour être relues à la réouverture.
      for (const key of queue) inFlight.delete(key);
      queue.length = 0;
      return;
    }
    const key = queue.shift();
    if (key === undefined) return;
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
        drain();
      });
  };
  for (let i = 0; i < THREADS_CONCURRENCY; i++) drain();
}

function prKey({ owner, repo, number }: PrRef): string {
  return `${owner}/${repo}#${number}`;
}

// Lit l'état de chaque PR des actions sans l'attendre. Une PR absente du résultat (erreur gh) garde son état précédent.
function refreshPrStates(
  actions: readonly DashboardAction[],
  closed: Set<string>,
  inFlight: { current: boolean },
  isStopped: () => boolean,
): void {
  if (inFlight.current) return;
  const prs = uniquePrs(actions);
  if (prs.length === 0) {
    closed.clear();
    return;
  }
  inFlight.current = true;
  invoke<PrStateEntry[]>("read_pr_states", { prs })
    .then((entries) => {
      if (isStopped()) return;
      applyPrStates(closed, prs, entries);
    })
    .catch((err: unknown) => {
      console.error("Lecture de l'état des PR impossible :", err);
    })
    .finally(() => {
      inFlight.current = false;
    });
}

function uniquePrs(actions: readonly DashboardAction[]): PrRef[] {
  const byKey = new Map<string, PrRef>();
  for (const { prRef } of actions) byKey.set(prKey(prRef), prRef);
  return [...byKey.values()];
}

// Une PR fusionnée n'est jamais tenue pour fermée ; une PR qui n'est plus affichée est oubliée.
function applyPrStates(closed: Set<string>, queried: readonly PrRef[], entries: readonly PrStateEntry[]): void {
  const queriedKeys = new Set(queried.map(prKey));
  for (const key of closed) {
    if (!queriedKeys.has(key)) closed.delete(key);
  }
  for (const { pr, state } of entries) {
    if (state === "CLOSED") closed.add(prKey(pr));
    else closed.delete(prKey(pr));
  }
}

async function loadActions(
  workspaceId: string,
  knownAvailable: ReadonlySet<string>,
  isPrClosed: (prRef: PrRef) => boolean,
): Promise<LoadedActions> {
  // Une revue de contrôle vit sur la carte de sa PR source : elle n'a pas de carte à part.
  const reviews: ReviewRecord[] = (await listReviews(workspaceId)).filter((review) => !CONTROL_REVIEW_ID.test(review.reviewId));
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
  const actions = buildDashboardActions(reviews, corrections, Date.now(), isPrClosed, availableReports);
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
// ponytail: le drapeau est par revue et sans purge : au plus une entrée par revue en échec, et l'erreur se répète à chaque 2 s tant que le rapport est illisible ; à purger au changement de workspace si la liste grossit.
const reportReadFailing = new Set<string>();

async function readReportAvailable(workspaceId: string, reviewId: string): Promise<boolean> {
  try {
    const { report } = await invoke<{ report: RawReport }>("read_review_report", { workspaceId, reviewId });
    reportReadFailing.delete(reviewId);
    return toReportContent(report).kind === "text";
  } catch (err) {
    if (!reportReadFailing.has(reviewId)) {
      reportReadFailing.add(reviewId);
      console.error("Lecture du rapport impossible :", err);
    }
    return false;
  }
}
