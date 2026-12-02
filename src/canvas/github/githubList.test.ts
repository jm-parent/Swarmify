import { describe, expect, it } from "vitest";
import type { GithubError } from "./githubApi";
import {
  errorMessage,
  FILTER_OPTIONS,
  isStale,
  nextRefreshState,
  type RefreshEvent,
  type RefreshState,
} from "./githubList";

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

describe("FILTER_OPTIONS", () => {
  it("liste ouverts, fermés puis tous, avec leurs valeurs de filtre", () => {
    expect(FILTER_OPTIONS).toEqual([
      { value: "open", label: "ouverts" },
      { value: "closed", label: "fermés" },
      { value: "all", label: "tous" },
    ]);
  });
});

describe("nextRefreshState", () => {
  it("redémarre le timer sur actualisation manuelle depuis suspended", () => {
    const state: RefreshState = "suspended";
    const event: RefreshEvent = { type: "manual" };
    expect(nextRefreshState(state, event)).toBe("running");
  });

  it("suspend le timer sur rate_limited", () => {
    const event: RefreshEvent = { type: "error", kind: "rate_limited" };
    expect(nextRefreshState("running", event)).toBe("suspended");
  });

  it.each(["offline", "unknown"] as const)("garde le timer après une erreur %s", (kind) => {
    const event: RefreshEvent = { type: "error", kind };
    expect(nextRefreshState("running", event)).toBe("running");
  });

  it("garde le timer après un succès", () => {
    expect(nextRefreshState("running", { type: "success" })).toBe("running");
  });
});

describe("isStale", () => {
  it.each([
    [1, 2, true],
    [3, 3, false],
  ])("requestId %i face à latestId %i renvoie %s", (requestId, latestId, expected) => {
    expect(isStale(requestId, latestId)).toBe(expected);
  });
});
