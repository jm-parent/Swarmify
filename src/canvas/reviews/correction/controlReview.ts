import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useWorkspaceStore } from "../../../workspaces/workspaceStore";
import { errorMessage } from "../../images";
import { useImportNotice } from "../../ImportNotice";
import { startReviewDispatch, type ControlTarget } from "../reviewDispatch";
import { CORRECTION_CONTROL_REVIEW_EVENT, type ControlReviewPayload } from "./types";

function notify(message: string) {
  useImportNotice.getState().show([message]);
}

export async function startControlReviewDispatch(): Promise<void> {
  await listen<ControlReviewPayload>(CORRECTION_CONTROL_REVIEW_EVENT, (event) => {
    void launch(event.payload);
  }).catch(() => {});
}

// La revue de contrôle est confiée à l'orchestrateur de la PR d'origine, qui porte la revue source.
async function launch(payload: ControlReviewPayload) {
  const store = useWorkspaceStore.getState().open[payload.workspaceId]?.store;
  const orchestrator = store?.getState().nodes.find((n) => n.data.orchestrator?.reviewId === payload.reviewId);
  if (!orchestrator) {
    await fail(payload, `orchestrateur introuvable pour la branche ${payload.branch}`);
    return;
  }
  const control: ControlTarget = {
    workspaceId: payload.workspaceId,
    reviewId: payload.controlReviewId,
    worktree: payload.worktree,
    branch: payload.branch,
    headSha: payload.headSha,
    retryDelayMs: payload.retryDelayMs,
  };
  try {
    await startReviewDispatch(payload.reviewId, orchestrator.id, control);
  } catch {
    await new Promise((resolve) => setTimeout(resolve, payload.retryDelayMs));
    try {
      await startReviewDispatch(payload.reviewId, orchestrator.id, control);
    } catch (err) {
      await fail(payload, errorMessage(err));
    }
  }
}

// La correction s'arrête sur un blocage nommant l'orchestrateur (FR-025) ; si le blocage ne s'enregistre pas, le message le dit.
async function fail(payload: ControlReviewPayload, reason: string) {
  let message = `Revue de contrôle impossible : ${reason}`;
  try {
    await invoke("report_control_review_failure", { workspaceId: payload.workspaceId, reviewId: payload.reviewId, motif: reason });
  } catch (err) {
    message += ` (blocage non enregistré : ${errorMessage(err)})`;
  }
  notify(message);
}
