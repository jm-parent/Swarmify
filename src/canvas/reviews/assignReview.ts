import { invoke } from "@tauri-apps/api/core";
import type { XYPosition } from "@xyflow/react";
import { freeCard, takeCard } from "../agentLog";
import type { BoardStore } from "../boardStore";
import { errorMessage } from "../images";
import { useImportNotice } from "../ImportNotice";
import { listReviews } from "../persistence";
import { closeReview, createReportCardAt } from "../reports/reportOps";
import type { BoardNode, PrRef } from "../types";
import { reviewFolder, startReviewDispatch } from "./reviewDispatch";

export const ORCHESTRATOR_PRESET = "copilot";
export const ORCHESTRATOR_GAP = 80;
const REPORT_EXPECTED_PATH = "rapport.md";

function notify(message: string) {
  useImportNotice.getState().show([message]);
}

// Agent copilot de l'équipe, hors cartes reviewer : seuls ceux-ci peuvent porter le périmètre d'orchestrateur.
function isCopilotAgent(n: BoardNode): boolean {
  return n.data.terminal?.preset === ORCHESTRATOR_PRESET && n.data.terminal.shell === "powershell" && !n.data.reviewId;
}

export function samePr(a: PrRef | undefined, b: PrRef): boolean {
  return a?.owner === b.owner && a.repo === b.repo && a.number === b.number;
}

// Une erreur de vérification ne bloque pas : la revue est alors traitée comme sans verdict.
async function hasVerdictFinal(workspaceId: string, reviewId: string): Promise<boolean> {
  try {
    const missing = await invoke<string[]>("review_files_exist", {
      workspaceId,
      reviewId,
      paths: ["verdict-final.json"],
    });
    return missing.length === 0;
  } catch {
    return false;
  }
}

// Les revues sur disque survivent à la suppression de l'équipe ou de leurs cartes : elles comptent aussi pour le verdict.
async function listedReviewIds(workspaceId: string, prRef: PrRef): Promise<string[]> {
  try {
    return (await listReviews(workspaceId)).filter((review) => samePr(review.prRef, prRef)).map((review) => review.reviewId);
  } catch {
    return [];
  }
}

export function reviewRunning(nodes: BoardNode[], reviewId: string): boolean {
  return nodes.some((n) => n.type === "pr-report" && n.data.review?.reviewId === reviewId && n.data.review?.state === "running");
}

// Revue fermée côté Rust (close_review la passe en error) : la carte ne reste pas « running ».
function markReportFailed(store: BoardStore, reviewId: string): void {
  store.setState((state) => ({
    nodes: state.nodes.map((n) =>
      n.type === "pr-report" && n.data.review?.reviewId === reviewId
        ? { ...n, data: { ...n.data, review: { ...n.data.review, state: "error" as const } } }
        : n,
    ),
  }));
}

// L'orchestrateur est propre à la PR, pas à l'équipe : il est retrouvé par les revues de cette PR, et reçoit la nouvelle revue.
export function pickOrchestrator(nodes: BoardNode[], prReviewIds: string[]): BoardNode | undefined {
  return nodes.find((n) => isCopilotAgent(n) && !!n.data.orchestrator && prReviewIds.includes(n.data.orchestrator.reviewId));
}

// Pas d'équipe au lancement : l'orchestrateur est posé à la position d'origine, sans groupe.
// Le groupe de reviewers n'est créé que lorsque l'orchestrateur recrute un reviewer (cf. ensureReviewGroup).
function addOrchestratorCard(store: BoardStore, position: XYPosition): string {
  const id = store.getState().addCard("agent", position);
  store.getState().updateCard(id, { terminal: { shell: "powershell", preset: ORCHESTRATOR_PRESET, cwd: "", sessionId: crypto.randomUUID() } });
  return id;
}

// Une affectation à la fois par PR : le verrou est posé avant le premier await et tenu jusqu'à la fin du dispatch.
const assignmentsInFlight = new Set<string>();

function prLockKey({ owner, repo, number }: PrRef): string {
  return `${owner}/${repo}#${number}`;
}

// « Affecter à » : crée la revue sans groupe, rattache l'orchestrateur de la PR, pose la carte de rapport, puis lance le dispatch.
export async function assignPrToReviewTeam(store: BoardStore, prRef: PrRef, origin: XYPosition): Promise<void> {
  const key = prLockKey(prRef);
  if (assignmentsInFlight.has(key)) {
    notify("Une affectation est déjà en cours pour cette PR");
    return;
  }
  assignmentsInFlight.add(key);
  let started: { dispatch: Promise<void> } | undefined;
  try {
    started = await assignLocked(store, prRef, origin);
  } finally {
    if (!started) assignmentsInFlight.delete(key);
  }
  void started?.dispatch.finally(() => assignmentsInFlight.delete(key));
}

async function assignLocked(store: BoardStore, prRef: PrRef, origin: XYPosition): Promise<{ dispatch: Promise<void> } | undefined> {
  const { workspaceId } = store.getState();
  const boardReviews = store.getState().nodes.flatMap((n) => {
    const review = n.type === "pr-report" ? n.data.review : undefined;
    return review && samePr(review.prRef, prRef) ? [review.reviewId] : [];
  });
  const prReviews = [...new Set([...boardReviews, ...(await listedReviewIds(workspaceId, prRef))])];
  const verdicts = await Promise.all(prReviews.map((reviewId) => hasVerdictFinal(workspaceId, reviewId)));
  if (verdicts.some(Boolean)) {
    notify("PR déjà terminée, aucun nouveau cycle");
    return;
  }
  const incumbent = pickOrchestrator(store.getState().nodes, prReviews);
  if (incumbent?.data.orchestrator && reviewRunning(store.getState().nodes, incumbent.data.orchestrator.reviewId)) {
    notify("L'orchestrateur de l'équipe est déjà en revue");
    return;
  }
  const reviewId = crypto.randomUUID();
  try {
    await invoke("create_review", { workspaceId, reviewId, groupId: null, prRef });
  } catch (err) {
    notify(`Revue impossible : ${errorMessage(err)}`);
    return;
  }

  let folder: string;
  try {
    ({ folder } = await reviewFolder(workspaceId, reviewId));
  } catch (err) {
    await closeReview(workspaceId, reviewId).catch(() => undefined);
    notify(`Revue impossible : ${errorMessage(err)}`);
    return;
  }

  const orchestrator = { reviewId, reviewFolder: folder, assignedAt: Date.now() };
  const reused = pickOrchestrator(store.getState().nodes, prReviews);
  const orchestratorId = reused?.id ?? addOrchestratorCard(store, origin);
  if (reused) {
    store.getState().updateCard(reused.id, { orchestrator, pendingLaunch: true });
  } else {
    store.getState().updateCard(orchestratorId, { orchestrator });
  }
  takeCard(store, orchestratorId, "revue");

  const nodes = store.getState().nodes;
  const orchestratorNode = nodes.find((n) => n.id === orchestratorId);
  if (!orchestratorNode) {
    await closeReview(workspaceId, reviewId).catch(() => undefined);
    return;
  }
  const reportPosition = {
    x: orchestratorNode.position.x + (orchestratorNode.width ?? 0) + ORCHESTRATOR_GAP,
    y: orchestratorNode.position.y,
  };
  const card = createReportCardAt(
    reportPosition,
    { reviewId, groupId: null, prRef, state: "running", failedReviewers: [], dismissed: false },
    { kind: "missing", expectedPath: REPORT_EXPECTED_PATH },
  );
  store.getState().checkpoint();
  store.setState({ nodes: [...nodes, card] });

  const dispatch = startReviewDispatch(reviewId, orchestratorId).catch(async (err) => {
    freeCard(store, orchestratorId, "erreur");
    store.getState().updateCard(orchestratorId, { orchestrator: undefined });
    await closeReview(workspaceId, reviewId).catch(() => undefined);
    markReportFailed(store, reviewId);
    notify(`Revue interrompue : ${errorMessage(err)}`);
  });
  return { dispatch };
}
