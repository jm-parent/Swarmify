import type { GithubError } from "./githubApi";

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
