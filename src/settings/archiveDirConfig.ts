import { invoke } from "@tauri-apps/api/core";

export function getArchiveDir(): Promise<string> {
  return invoke<string>("get_archive_dir");
}

export function setArchiveDir(path: string): Promise<string> {
  return invoke<string>("set_archive_dir", { path });
}
