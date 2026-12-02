import { invoke } from "@tauri-apps/api/core";
import type { GithubKind, GithubRepo, GithubStateFilter } from "../types";

export interface GithubItem {
  number: number;
  title: string;
  state: string;
  author: string;
  updatedAt: string;
  url: string;
}

export interface GithubError {
  kind: "not_connected" | "gh_missing" | "repo_not_found" | "offline" | "rate_limited" | "unknown";
  message: string;
}

export function detectGithubRepo(folder: string): Promise<GithubRepo | null> {
  return invoke<GithubRepo | null>("github_detect_repo", { folder });
}

export function listGithubItems(
  kind: GithubKind,
  repo: GithubRepo,
  state: GithubStateFilter,
): Promise<GithubItem[]> {
  return invoke<GithubItem[]>("github_list_items", { kind, owner: repo.owner, repo: repo.repo, state });
}
