import { invoke } from "@tauri-apps/api/core";
import type { BoardStore } from "../boardStore";
import { errorMessage } from "../images";
import { useImportNotice } from "../ImportNotice";
import { closeReview, createReportCard, stackReportCards } from "../reports/reportOps";
import type { PrRef } from "../types";
import { startReviewDispatch } from "./reviewDispatch";

export const REVIEW_TEAM_NAME = "Équipe Review";
export const ORCHESTRATOR_PRESET = "copilot";
const REPORT_EXPECTED_PATH = "rapport.md";

function notify(message: string) {
  useImportNotice.getState().show([message]);
}

// « Affecter à » : crée la revue, ajoute l'orchestrateur à l'équipe, pose la carte de rapport, puis lance le dispatch.
export async function assignPrToReviewTeam(store: BoardStore, groupId: string, prRef: PrRef): Promise<void> {
  const groupExists = () => store.getState().nodes.some((n) => n.id === groupId && n.type === "group");
  if (!groupExists()) {
    notify("Équipe introuvable sur le board");
    return;
  }
  const { workspaceId } = store.getState();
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

  const [orchestratorId] = store.getState().addAgentsToGroup(groupId, [ORCHESTRATOR_PRESET]);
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
  store.setState({ nodes: [...nodes.map((n) => placed.get(n.id) ?? n), placedCard] });

  void startReviewDispatch(reviewId, orchestratorId).catch((err) => notify(`Revue interrompue : ${errorMessage(err)}`));
}
