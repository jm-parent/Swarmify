import { invoke } from "@tauri-apps/api/core";
import type { BoardStore, CardSignal } from "../../boardStore";
import type { CorrectionRecord, TacheState } from "./types";

const DEV_POLL_MS = 2000;
export const DEV_TURN_TIMEOUT_MS = 60 * 60 * 1000;

// Forme de `TaskResult` côté Rust (camelCase).
export interface TaskResultInput {
  taskId: string;
  agent: string;
  state: TacheState;
  commitSha: string | null;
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
export function watchDevTurn(store: BoardStore, cardId: string, onEnd: () => Promise<void>): void {
  let runningAt: number | undefined;
  const startedAt = Date.now();
  const tick = () => {
    const state = store.getState();
    const node = state.nodes.find((n) => n.id === cardId);
    const turn = observeTurn(node?.data.spawnedAt, runningAt, state.signals[cardId]);
    runningAt = turn.runningAt;
    if (!node || node.data.status === "error" || turn.ended || turnTimedOut(startedAt, Date.now())) {
      void onEnd();
      return;
    }
    setTimeout(tick, DEV_POLL_MS);
  };
  setTimeout(tick, DEV_POLL_MS);
}

// Sans résultat fiable, une tâche est en échec : un tour terminé sans fichier ne prouve rien.
function fallbackResult(taskId: string, agent: string): TaskResultInput {
  return { taskId, agent, state: "échec", commitSha: null };
}

// Enregistre le résultat de chaque tâche du dev : le fichier de l'agent s'il est vérifiable, un échec sinon.
export async function recordDevResults(
  workspaceId: string,
  reviewId: string,
  agent: string,
  taskIds: string[],
): Promise<void> {
  for (const taskId of taskIds) {
    const found = await invoke<TaskResultInput | null>("read_task_result", { workspaceId, reviewId, taskId }).catch(
      (err) => {
        console.error(`Résultat de ${taskId} illisible : ${err}`);
        return null;
      },
    );
    const result = found ?? fallbackResult(taskId, agent);
    await invoke("record_task_result", { workspaceId, reviewId, result }).catch((err) =>
      console.error(`Résultat de ${taskId} non enregistré : ${err}`),
    );
  }
}
