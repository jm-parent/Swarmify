const MAX_REVIEWERS = 4;
import { makePersonId } from "../agentNames";
const CLIS = ["copilot"];

export type PlanReviewer = {
  reviewer: string;
  title: string;
  cli: string;
  brief: string;
};

export type PlanValidation =
  | { ok: true; reviewers: PlanReviewer[] }
  | { ok: false; reason: string };

function refuse(detail: string): PlanValidation {
  return { ok: false, reason: `Plan refusé : ${detail}` };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validatePlan(
  raw: string,
  existingReviewerNames: string[],
): PlanValidation {
  let plan: unknown;
  try {
    plan = JSON.parse(raw);
  } catch {
    return refuse("JSON invalide.");
  }

  if (!isRecord(plan)) {
    return refuse("Le plan n'est pas un objet JSON.");
  }
  if (plan.version !== 1) {
    return refuse("version différente de 1.");
  }
  if (!Array.isArray(plan.actions)) {
    return refuse("actions absent ou non tableau.");
  }
  if (plan.actions.length === 0) {
    return refuse("Le plan ne contient aucune action.");
  }
  if (plan.actions.length > MAX_REVIEWERS) {
    return refuse(`plus de ${MAX_REVIEWERS} actions.`);
  }

  const reviewers: PlanReviewer[] = [];
  // Les noms sont comparés sans casse : "Security" et "security" sont des doublons.
  const names = new Set<string>();
  for (const action of plan.actions) {
    if (
      !isRecord(action) ||
      action.name !== "add_reviewer" ||
      !isRecord(action.args)
    ) {
      return refuse("action invalide : seule add_reviewer est acceptée.");
    }
    const { reviewer, title, cli, brief } = action.args;
    const label =
      typeof reviewer === "string" ? `reviewer "${reviewer}"` : "reviewer sans nom";

    if (typeof reviewer !== "string" || makePersonId(reviewer) !== reviewer) {
      return refuse(`${label} : nom invalide (attendu un personId : minuscules, chiffres et tirets).`);
    }
    const key = reviewer.toLowerCase();
    if (names.has(key)) {
      return refuse(`${label} : présent plusieurs fois dans le plan.`);
    }
    names.add(key);
    if (typeof title !== "string" || title.trim() === "") {
      return refuse(`${label} : titre absent ou vide.`);
    }
    if (typeof cli !== "string" || !CLIS.includes(cli)) {
      return refuse(
        `${label} : cli non autorisé (seul copilot est accepté).`,
      );
    }
    const expectedBrief = `briefs/${reviewer}.md`;
    if (brief !== expectedBrief) {
      return refuse(`${label} : brief invalide (attendu ${expectedBrief}).`);
    }
    if ("group" in action.args) {
      return refuse(
        `${label} : champ group interdit, le groupe vient de la review.`,
      );
    }
    reviewers.push({ reviewer, title, cli, brief: expectedBrief });
  }

  // Contrôle du plateau en dernier : la forme du plan est vérifiée d'abord (contracts/plan-json.md).
  const existingKeys = new Set(existingReviewerNames.map((n) => n.toLowerCase()));
  for (const { reviewer } of reviewers) {
    if (existingKeys.has(reviewer.toLowerCase())) {
      return refuse(`reviewer "${reviewer}" : existe déjà sur le plateau de la review.`);
    }
  }

  return { ok: true, reviewers };
}
