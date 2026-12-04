import type { CardSignal } from "../boardStore";
import type { BoardNode, ReviewData } from "../types";
import { reviewerStatus } from "./reviewerTracking";

export type ActivityTone = "working" | "waiting" | "idle" | "done" | "error";

export interface AgentActivity {
  id: string;
  name: string;
  role: "orchestrateur" | "reviewer";
  label: string;
  tone: ActivityTone;
}

// Le nom d'outil vient du hook (Read, view, Edit, apply_patch…) : on le ramène à une action lisible.
export function toolVerb(tool: string | null | undefined): string {
  if (!tool) return "réfléchit";
  const name = tool.toLowerCase();
  if (/read|view|grep|glob|search|list/.test(name)) return "lit";
  if (/edit|write|create|apply_patch|str_replace/.test(name)) return "écrit";
  return "exécute";
}

function workingActivity(signal: CardSignal): { label: string; tone: ActivityTone } {
  if (signal.state === "waiting") return { label: "attend une réponse", tone: "waiting" };
  return { label: toolVerb(signal.tool), tone: "working" };
}

// Ne lit que les cartes liées à cette revue : orchestrateur (rôle) et reviewers (nom).
export function reviewActivities(
  review: Pick<ReviewData, "reviewId" | "failedReviewers">,
  nodes: readonly BoardNode[],
  signals: Record<string, CardSignal>,
): AgentActivity[] {
  const reviewers = nodes.filter((n) => n.data.reviewId === review.reviewId && n.data.reviewer !== undefined);
  const failed = new Set(review.failedReviewers.map((f) => f.name));
  const activities: AgentActivity[] = [];

  const orchestrator = nodes.find((n) => n.data.orchestrator?.reviewId === review.reviewId);
  if (orchestrator) {
    const signal = signals[orchestrator.id];
    const reviewersRunning = reviewers.some(
      (r) => reviewerStatus(r, signals, !failed.has(r.data.reviewer ?? "")) === "running",
    );
    let status: { label: string; tone: ActivityTone };
    if (!signal) status = { label: "démarrage…", tone: "idle" };
    else if (signal.state === "idle") {
      status = reviewersRunning
        ? { label: "attend les reviewers", tone: "waiting" }
        : { label: "en attente", tone: "idle" };
    } else status = workingActivity(signal);
    activities.push({ id: orchestrator.id, name: "Orchestrateur", role: "orchestrateur", ...status });
  }

  for (const reviewer of reviewers) {
    const name = reviewer.data.reviewer ?? "";
    const status = reviewerStatus(reviewer, signals, !failed.has(name));
    let activity: { label: string; tone: ActivityTone };
    if (status === "finished") activity = { label: "terminé ✅", tone: "done" };
    else if (status === "error") activity = { label: "erreur ⚠", tone: "error" };
    else {
      const signal = signals[reviewer.id];
      activity = signal && signal.state !== "idle" ? workingActivity(signal) : { label: "démarrage…", tone: "idle" };
    }
    activities.push({ id: reviewer.id, name, role: "reviewer", ...activity });
  }

  return activities;
}
