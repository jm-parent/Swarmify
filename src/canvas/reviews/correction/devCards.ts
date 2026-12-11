import { invoke } from "@tauri-apps/api/core";
import { freeCard } from "../../agentLog";
import type { BoardStore, CardSignal } from "../../boardStore";
import type { TestResultView } from "../../types";
import { stopCardStatus, watchCardStatus } from "../../statusFile";
import { sessionForCard } from "../../terminal/ptyBridge";
import { ptySubmitConfirmed } from "../../terminal/submit";
import type { AlerteOption, CorrectionRecord, TacheState } from "./types";

const DEV_POLL_MS = 2000;
export const DEV_TURN_TIMEOUT_MS = 60 * 60 * 1000;
// Délai par défaut avant la relance unique d'un dev (FR-035), quand le plan n'en porte pas.
export const DEV_RETRY_DELAY_MS = 2000;

// Forme de `TaskResult` côté Rust (camelCase).
export interface TaskResultInput {
  taskId: string;
  agent: string;
  state: TacheState;
  commitSha: string | null;
  motif?: string | null;
}

// Ce que `read_task_result` renvoie : le résultat déposé par le dev, ou sa décision qui doit arrêter la correction.
export type TaskOutcome =
  | ({ kind: "result" } & TaskResultInput)
  | {
      kind: "decision";
      taskId: string;
      agent: string;
      request: { question: string; explication: string; options: AlerteOption[] };
    };

// Cartes dev encore vivantes, par revue. Une décision les arrête toutes.
const liveCards = new Map<string, Map<string, BoardStore>>();

function reviewKey(workspaceId: string, reviewId: string): string {
  return `${workspaceId}/${reviewId}`;
}

export function trackDevCard(workspaceId: string, reviewId: string, cardId: string, store: BoardStore): void {
  const key = reviewKey(workspaceId, reviewId);
  const cards = liveCards.get(key) ?? new Map<string, BoardStore>();
  cards.set(cardId, store);
  liveCards.set(key, cards);
}

// Faux si la carte n'est plus suivie, c'est-à-dire arrêtée par une décision : elle n'enregistre alors rien.
function untrackDevCard(workspaceId: string, reviewId: string, cardId: string): boolean {
  const key = reviewKey(workspaceId, reviewId);
  const cards = liveCards.get(key);
  if (!cards?.delete(cardId)) return false;
  if (cards.size === 0) liveCards.delete(key);
  return true;
}

// Une décision rend les résultats des autres devs irrecevables avant la réponse : leurs cartes sont arrêtées.
function stopLiveDevCards(workspaceId: string, reviewId: string): void {
  const key = reviewKey(workspaceId, reviewId);
  const cards = liveCards.get(key);
  liveCards.delete(key);
  cards?.forEach((store, cardId) => {
    stopCardStatus(cardId);
    store.getState().removeCard(cardId);
  });
}

// Tâches d'un dev encore en attente de lancement, dans l'ordre du record.
export function devTasks(record: CorrectionRecord, agent: string): string[] {
  return record.tasks.filter((task) => task.agent === agent && task.state === "en attente").map((task) => task.id);
}

// Les briefs vivent dans `<revue>/briefs/<dev>.md` : les résultats vont dans `<revue>/results`.
export function resultsFolder(brief: string): string {
  return `${brief.replace(/[\\/][^\\/]+[\\/][^\\/]+$/, "")}/results`;
}

// Un tour finit quand un signal `idle` suit un `running` postérieur au dernier lancement de la carte.
export function observeTurn(
  spawnedAt: number | undefined,
  runningAt: number | undefined,
  signal: CardSignal | undefined,
): { runningAt?: number; ended: boolean } {
  if (spawnedAt === undefined || !signal || signal.at < spawnedAt) return { runningAt, ended: false };
  if (signal.state === "running") return { runningAt: signal.at, ended: false };
  const ended = signal.state === "idle" && runningAt !== undefined && signal.at >= runningAt;
  return { runningAt, ended };
}

// Au délai, onEnd relit les résultats : une tâche sans fichier passe en échec, ce qui déclenche le blocage. La carte n'est pas arrêtée.
export function turnTimedOut(startedAt: number, now: number, timeoutMs: number = DEV_TURN_TIMEOUT_MS): boolean {
  return now - startedAt >= timeoutMs;
}

// Scrute la carte dev jusqu'à la fin de son tour, sa fermeture, son erreur ou le délai, puis appelle onEnd une seule fois.
// onEnd reçoit `true` seulement au délai : la carte est alors encore vivante.
// `since` : instant d'envoi d'une relance, pour ne pas manquer un tour plus court que le premier poll.
export function watchDevTurn(store: BoardStore, cardId: string, onEnd: (timedOut: boolean) => Promise<void>, since?: number): void {
  let runningAt: number | undefined = since;
  const startedAt = Date.now();
  const tick = () => {
    const state = store.getState();
    const node = state.nodes.find((n) => n.id === cardId);
    const turn = observeTurn(node?.data.spawnedAt, runningAt, state.signals[cardId]);
    runningAt = turn.runningAt;
    if (!node || node.data.status === "error" || turn.ended) {
      void onEnd(false);
      return;
    }
    if (turnTimedOut(startedAt, Date.now())) {
      void onEnd(true);
      return;
    }
    setTimeout(tick, DEV_POLL_MS);
  };
  setTimeout(tick, DEV_POLL_MS);
}

// Une carte encore suivie n'a pas été arrêtée par une décision entre-temps.
function isTracked(workspaceId: string, reviewId: string, cardId: string): boolean {
  return liveCards.get(reviewKey(workspaceId, reviewId))?.has(cardId) ?? false;
}

async function readOutcome(workspaceId: string, reviewId: string, taskId: string): Promise<TaskOutcome | null> {
  return invoke<TaskOutcome | null>("read_task_result", { workspaceId, reviewId, taskId }).catch(() => null);
}

// Tâches sans résultat vérifiable ou en échec. Une décision en attente ne se relance pas : elle arrête la correction.
export async function failedTasks(workspaceId: string, reviewId: string, taskIds: string[]): Promise<string[]> {
  const failed: string[] = [];
  for (const taskId of taskIds) {
    const outcome = await readOutcome(workspaceId, reviewId, taskId);
    if (outcome?.kind === "decision") return [];
    if (outcome?.kind !== "result" || outcome.state === "échec") failed.push(taskId);
  }
  return failed;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function retryLine(taskIds: string[]): string {
  return `Relance : la tâche ${taskIds.join(", ")} n'a pas de résultat vérifiable. Reprends-la, puis écris son résultat comme le demande ton brief.`;
}

// Relance unique (FR-035) : les tâches sans résultat vérifiable repartent après retryDelayMs.
// Renvoie l'instant d'envoi, ou undefined si rien n'est relancé (rien à relancer, carte arrêtée ou morte, envoi refusé).
export async function relaunchFailedTasks(
  store: BoardStore,
  workspaceId: string,
  reviewId: string,
  cardId: string,
  taskIds: string[],
  retryDelayMs: number,
): Promise<number | undefined> {
  const failed = await failedTasks(workspaceId, reviewId, taskIds);
  if (failed.length === 0) return undefined;
  await sleep(retryDelayMs);
  const node = store.getState().nodes.find((n) => n.id === cardId);
  const session = sessionForCard(cardId);
  if (!isTracked(workspaceId, reviewId, cardId) || !node || node.data.status === "error" || !session) return undefined;
  const sentAt = Date.now();
  const taken = (since: number) => {
    const signal = store.getState().signals[cardId];
    return signal?.state === "running" && signal.at >= since;
  };
  try {
    await ptySubmitConfirmed(session, retryLine(failed), taken);
    return sentAt;
  } catch (err) {
    console.error(`Relance de ${cardId} non envoyée : ${err}`);
    return undefined;
  }
}

// Suit le tour d'une carte dev et enregistre ses résultats à la fin, sauf si une décision l'a arrêtée entre-temps.
// Un tour sans résultat vérifiable est relancé une fois ; un délai n'est pas relancé.
// Après un délai, la carte reste vivante : on la suit jusqu'à son arrêt pour signaler un commit tardif.
// La promesse se résout quand la carte est libérée ou sortie du suivi (une seule fois), relance comprise.
export function watchDevCard(
  store: BoardStore,
  workspaceId: string,
  reviewId: string,
  agent: string,
  cardId: string,
  taskIds: string[],
  retryDelayMs: number = DEV_RETRY_DELAY_MS,
): Promise<void> {
  trackDevCard(workspaceId, reviewId, cardId, store);
  watchCardStatus(store, cardId);
  return new Promise<void>((resolve) => {
    const onTurnEnd = async (timedOut: boolean, relaunchedAt?: number): Promise<void> => {
      if (!isTracked(workspaceId, reviewId, cardId)) return resolve();
      if (!timedOut && relaunchedAt === undefined) {
        const sentAt = await relaunchFailedTasks(store, workspaceId, reviewId, cardId, taskIds, retryDelayMs);
        if (sentAt !== undefined) {
          watchDevTurn(store, cardId, (again) => onTurnEnd(again, sentAt), sentAt);
          return;
        }
      }
      if (!untrackDevCard(workspaceId, reviewId, cardId)) return resolve();
      stopCardStatus(cardId);
      try {
        const failed = await recordDevResults(workspaceId, reviewId, agent, taskIds);
        freeCard(store, cardId, failed.length === 0 ? "commit" : "échec");
        if (timedOut && failed.length > 0) {
          watchDevTurn(store, cardId, () => reportLateCommits(workspaceId, reviewId, failed));
        }
      } finally {
        resolve();
      }
    };
    watchDevTurn(store, cardId, (timedOut) => onTurnEnd(timedOut));
  });
}

// Résultat structuré du test d'un testeur. Fichier absent ou erreur d'IPC : aucun résultat déposé, jamais « réussi ».
async function readTestResult(workspaceId: string, reviewId: string, personId: string): Promise<TestResultView> {
  const result = await invoke<{ etat: TestResultView["etat"]; commande: string | null; motif: string | null } | null>(
    "read_test_result",
    { workspaceId, reviewId, personId },
  ).catch(() => null);
  return result ? { etat: result.etat, motif: result.motif ?? undefined } : { etat: "absent" };
}

// Testeur ou autre membre du lot : son tour fini (ou délai), il est libéré. Pas de relance ni de résultat dev.
// Un testeur affiche son résultat de test structuré avant d'être libéré. Sa ligne de statut est suivie pendant son tour.
export function watchRecruitCard(store: BoardStore, workspaceId: string, reviewId: string, cardId: string): Promise<void> {
  watchCardStatus(store, cardId);
  return new Promise<void>((resolve) => {
    watchDevTurn(store, cardId, async () => {
      try {
        const node = store.getState().nodes.find((n) => n.id === cardId);
        if (node?.data.correction?.role === "testeur" && node.data.personId) {
          const testResult = await readTestResult(workspaceId, reviewId, node.data.personId);
          store.getState().updateCard(cardId, { testResult });
        }
      } finally {
        stopCardStatus(cardId);
        freeCard(store, cardId, "fin du travail");
        resolve();
      }
    });
  });
}

// Enregistre en une fois les échecs sans résultat vérifiable : un tour terminé sans fichier ne prouve rien.
// Renvoie les tâches effectivement passées en échec.
async function recordMissingFailures(
  workspaceId: string,
  reviewId: string,
  agent: string,
  taskIds: string[],
): Promise<string[]> {
  if (taskIds.length === 0) return [];
  return invoke("record_dev_failures", { workspaceId, reviewId, agent, taskIds }).then(
    () => taskIds,
    (err) => {
      console.error(`Échecs de ${agent} non enregistrés : ${err}`);
      return [];
    },
  );
}

// Enregistre le résultat de chaque tâche du dev : le fichier de l'agent s'il est vérifiable, un échec sinon.
// Une décision est levée, arrête les autres cartes de la revue, et laisse les tâches restantes du dev en cours.
// Renvoie les tâches enregistrées en échec, candidates à un commit tardif.
export async function recordDevResults(
  workspaceId: string,
  reviewId: string,
  agent: string,
  taskIds: string[],
): Promise<string[]> {
  const failed: string[] = [];
  const missing: string[] = [];
  for (const taskId of taskIds) {
    const outcome = await invoke<TaskOutcome | null>("read_task_result", { workspaceId, reviewId, taskId }).catch(
      (err) => {
        console.error(`Résultat de ${taskId} illisible : ${err}`);
        return null;
      },
    );
    if (outcome?.kind === "decision") {
      // Les échecs sans résultat partent avant la décision : la correction ne sera plus « en cours » après.
      failed.push(...(await recordMissingFailures(workspaceId, reviewId, agent, missing.splice(0))));
      const raised = await invoke("raise_task_decision", { workspaceId, reviewId, taskId }).then(
        () => true,
        (err) => {
          console.error(`Décision de ${taskId} non levée : ${err}`);
          return false;
        },
      );
      stopLiveDevCards(workspaceId, reviewId);
      if (raised) return failed;
      missing.push(taskId);
      continue;
    }
    if (outcome?.kind !== "result") {
      missing.push(taskId);
      continue;
    }
    const result = {
      taskId: outcome.taskId,
      agent: outcome.agent,
      state: outcome.state,
      commitSha: outcome.commitSha,
      motif: outcome.motif ?? null,
    };
    const recorded = await invoke("record_task_result", { workspaceId, reviewId, result }).then(
      () => true,
      (err) => {
        console.error(`Résultat de ${taskId} non enregistré : ${err}`);
        return false;
      },
    );
    if (recorded && result.state === "échec") failed.push(taskId);
  }
  failed.push(...(await recordMissingFailures(workspaceId, reviewId, agent, missing)));
  return failed;
}

// Un dev qui dépasse le délai peut finir son commit après que sa tâche a été passée en échec.
// Le commit reste dans la branche : on le signale à l'humain sans changer l'état de la tâche.
export async function reportLateCommits(workspaceId: string, reviewId: string, taskIds: string[]): Promise<void> {
  for (const taskId of taskIds) {
    const outcome = await invoke<TaskOutcome | null>("read_task_result", { workspaceId, reviewId, taskId }).catch(
      () => null,
    );
    if (outcome?.kind !== "result" || outcome.state !== "terminée" || !outcome.commitSha) continue;
    await invoke("report_late_commit", { workspaceId, reviewId, taskId, commitSha: outcome.commitSha }).catch((err) =>
      console.error(`Commit tardif de ${taskId} non signalé : ${err}`),
    );
  }
}
