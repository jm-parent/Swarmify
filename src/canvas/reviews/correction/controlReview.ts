import { listen } from "@tauri-apps/api/event";
import { useWorkspaceStore } from "../../../workspaces/workspaceStore";
import { errorMessage } from "../../images";
import { useImportNotice } from "../../ImportNotice";
import { startReviewDispatch, type ControlTarget } from "../reviewDispatch";
import { CORRECTION_CONTROL_REVIEW_EVENT, type ControlReviewPayload } from "./types";

const RETRY_DELAY_MS = 2000;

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
    notify(`Revue de contrôle impossible : orchestrateur introuvable pour la branche ${payload.branch}`);
    return;
  }
  const control: ControlTarget = {
    workspaceId: payload.workspaceId,
    worktree: payload.worktree,
    branch: payload.branch,
  };
  try {
    await startReviewDispatch(payload.reviewId, orchestrator.id, control);
  } catch {
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    try {
      await startReviewDispatch(payload.reviewId, orchestrator.id, control);
    } catch (err) {
      notify(`Revue de contrôle impossible : ${errorMessage(err)}`);
    }
  }
}
