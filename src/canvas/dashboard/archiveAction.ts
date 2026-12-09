import { invoke } from "@tauri-apps/api/core";
import type { BoardStore } from "../boardStore";
import { useWorkspaceStore } from "../../workspaces/workspaceStore";

export function archiveCorrection(workspaceId: string, reviewId: string): Promise<string> {
  return invoke<string>("archive_correction", { workspaceId, reviewId });
}

export async function archiveAndRemove(workspaceId: string, reviewId: string): Promise<string> {
  const archivePath = await archiveCorrection(workspaceId, reviewId);
  const store = useWorkspaceStore.getState().open[workspaceId]?.store;
  if (store) removeArchivedNodes(store, reviewId);
  return archivePath;
}

// Les pr-report ne sont pas retirés : ils restent synchronisés par reviewDispatch.ts.
export function removeArchivedNodes(store: BoardStore, reviewId: string): void {
  const archived = store
    .getState()
    .nodes.filter((n) => n.type === "agent" && n.data.correction?.reviewId === reviewId);
  const parentIds = new Set(archived.map((n) => n.parentId).filter((id): id is string => id !== undefined));

  for (const node of archived) store.getState().removeCard(node.id);

  for (const groupId of parentIds) {
    const hasMembers = store.getState().nodes.some((n) => n.parentId === groupId);
    if (!hasMembers) store.getState().removeCard(groupId);
  }
}
