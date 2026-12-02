import type { GithubError } from "./githubApi";
import type { GithubStateFilter } from "../types";

export type RefreshState = "running" | "suspended";
export type RefreshEvent = { type: "success" } | { type: "error"; kind: GithubError["kind"] } | { type: "manual" };

export const FILTER_OPTIONS: ReadonlyArray<{ value: GithubStateFilter; label: string }> = [
  { value: "open", label: "ouverts" },
  { value: "closed", label: "fermés" },
  { value: "all", label: "tous" },
];

export function nextRefreshState(state: RefreshState, event: RefreshEvent): RefreshState {
  if (event.type === "manual") return "running";
  if (event.type === "error" && event.kind === "rate_limited") return "suspended";
  return state;
}

export function isStale(requestId: number, latestId: number): boolean {
  return requestId !== latestId;
}

const MESSAGES: Record<Exclude<GithubError["kind"], "unknown">, string> = {
  not_connected: "Connecte-toi à GitHub sur cette machine (`gh auth login`).",
  repo_not_found: "Repo introuvable ou inaccessible avec ta connexion GitHub.",
  rate_limited: "Quota GitHub atteint. Rechargement automatique suspendu.",
  offline: "GitHub est injoignable. Vérifie ta connexion.",
  gh_missing: "GitHub CLI (gh) est introuvable. Installe-le pour utiliser ce module.",
};

export function errorMessage(error: GithubError): string {
  if (error.kind === "unknown") return error.message;
  return MESSAGES[error.kind];
}
