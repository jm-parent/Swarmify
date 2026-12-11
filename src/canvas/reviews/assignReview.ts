import { invoke } from "@tauri-apps/api/core";
import { freeCard, takeCard } from "../agentLog";
import type { BoardStore } from "../boardStore";
import { errorMessage } from "../images";
import { useImportNotice } from "../ImportNotice";
import { membersOf } from "../groups/groupOps";
import { listReviews } from "../persistence";
import { closeReview, createReportCard, stackReportCards } from "../reports/reportOps";
import type { BoardNode, PrRef } from "../types";
import { reviewFolder, startReviewDispatch } from "./reviewDispatch";

export const REVIEW_TEAM_NAME = "Équipe Review";
export const ORCHESTRATOR_PRESET = "copilot";
const REPORT_EXPECTED_PATH = "rapport.md";

function notify(message: string) {
  useImportNotice.getState().show([message]);
}

// Agent copilot de l'équipe, hors cartes reviewer : seuls ceux-ci peuvent porter le périmètre d'orchestrateur.
function isCopilotAgent(n: BoardNode): boolean {
  return n.data.terminal?.preset === ORCHESTRATOR_PRESET && n.data.terminal.shell === "powershell" && !n.data.reviewId;
}

function samePr(a: PrRef | undefined, b: PrRef): boolean {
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

function reviewRunning(nodes: BoardNode[], reviewId: string): boolean {
  return nodes.some((n) => n.type === "pr-report" && n.data.review?.reviewId === reviewId && n.data.review?.state === "running");
}

// L'orchestrateur en place reçoit la nouvelle revue. Sinon, le premier agent copilot libre de l'équipe le devient.
function pickOrchestrator(store: BoardStore, groupId: string): BoardNode | undefined {
  const { nodes, signals } = store.getState();
  const agents = membersOf(nodes, groupId).filter(isCopilotAgent);
  const incumbent = agents.find((n) => n.data.orchestrator);
  if (incumbent) return incumbent;
  return agents.find((n) => {
    const state = signals[n.id]?.state;
    return state !== "running" && state !== "waiting";
  });
}

// « Affecter à » : crée la revue, ajoute l'orchestrateur à l'équipe, pose la carte de rapport, puis lance le dispatch.
export async function assignPrToReviewTeam(store: BoardStore, groupId: string, prRef: PrRef): Promise<void> {
  const groupExists = () => store.getState().nodes.some((n) => n.id === groupId && n.type === "group");
  if (!groupExists()) {
    notify("Équipe introuvable sur le board");
    return;
  }
  const { workspaceId } = store.getState();
  const boardReviews = store.getState().nodes.flatMap((n) => {
    const review = n.type === "pr-report" ? n.data.review : undefined;
    return review && samePr(review.prRef, prRef) ? [review.reviewId] : [];
  });
  const finishedReviews = [...new Set([...boardReviews, ...(await listedReviewIds(workspaceId, prRef))])];
  const verdicts = await Promise.all(finishedReviews.map((reviewId) => hasVerdictFinal(workspaceId, reviewId)));
  if (verdicts.some(Boolean)) {
    notify("PR déjà terminée, aucun nouveau cycle");
    return;
  }
  const incumbent = pickOrchestrator(store, groupId);
  if (incumbent?.data.orchestrator && reviewRunning(store.getState().nodes, incumbent.data.orchestrator.reviewId)) {
    notify("L'orchestrateur de l'équipe est déjà en revue");
    return;
  }
  const reviewId = crypto.randomUUID();
  try {
    await invoke("create_review", { workspaceId, reviewId, groupId, prRef });
  } catch (err) {
    notify(`Revue impossible : ${errorMessage(err)}`);
    return;
  }
  if (!groupExists()) {
    await closeReview(workspaceId, reviewId).catch(() => undefined);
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
  const reused = pickOrchestrator(store, groupId);
  let orchestratorId: string | undefined = reused?.id;
  if (reused) {
    store.getState().updateCard(reused.id, { orchestrator, pendingLaunch: true });
    takeCard(store, reused.id, "revue");
  } else {
    [orchestratorId] = store.getState().addAgentsToGroup(groupId, [ORCHESTRATOR_PRESET]);
    if (orchestratorId) {
      store.getState().updateCard(orchestratorId, { orchestrator });
      takeCard(store, orchestratorId, "revue");
    }
  }
  if (!orchestratorId) {
    await closeReview(workspaceId, reviewId).catch(() => undefined);
    notify("Impossible d'ajouter l'orchestrateur à l'équipe");
    return;
  }

  const nodes = store.getState().nodes;
  const group = nodes.find((n) => n.id === groupId);
  if (!group) return;
  const existing = nodes.filter((n) => n.type === "pr-report" && n.data.review?.groupId === groupId).reverse();
  const card = createReportCard(
    group,
    { reviewId, groupId, prRef, state: "running", failedReviewers: [], dismissed: false },
    { kind: "missing", expectedPath: REPORT_EXPECTED_PATH },
  );
  const [placedCard, ...placedExisting] = stackReportCards(group, [card, ...existing]);
  const placed = new Map(placedExisting.map((c) => [c.id, c]));
  store.getState().checkpoint();
  store.setState({
    nodes: [...nodes.map((n) => placed.get(n.id) ?? n), placedCard],
  });

  const startedOrchestratorId = orchestratorId;
  void startReviewDispatch(reviewId, startedOrchestratorId).catch((err) => {
    freeCard(store, startedOrchestratorId, "erreur");
    notify(`Revue interrompue : ${errorMessage(err)}`);
  });
}
