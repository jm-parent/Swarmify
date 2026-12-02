import { describe, expect, it } from "vitest";
import type { GithubError } from "./githubApi";
import { errorMessage } from "./githubList";

describe("errorMessage", () => {
  it("renvoie le message français de chaque kind connu", () => {
    const cases: Array<[GithubError["kind"], string]> = [
      ["not_connected", "Connecte-toi à GitHub sur cette machine (`gh auth login`)."],
      ["repo_not_found", "Repo introuvable ou inaccessible avec ta connexion GitHub."],
      ["rate_limited", "Quota GitHub atteint. Rechargement automatique suspendu."],
      ["offline", "GitHub est injoignable. Vérifie ta connexion."],
      ["gh_missing", "GitHub CLI (gh) est introuvable. Installe-le pour utiliser ce module."],
    ];
    for (const [kind, expected] of cases) {
      expect(errorMessage({ kind, message: "stderr brut" })).toBe(expected);
    }
  });

  it("renvoie le message du backend pour unknown", () => {
    expect(errorMessage({ kind: "unknown", message: "boom au premier plan" })).toBe("boom au premier plan");
  });
});
