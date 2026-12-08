import { invoke } from "@tauri-apps/api/core";

export function archiveCorrection(workspaceId: string, reviewId: string): Promise<string> {
  return invoke<string>("archive_correction", { workspaceId, reviewId });
}
