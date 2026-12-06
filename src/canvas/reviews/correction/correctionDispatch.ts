import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import type { ChatContext } from "../../../chat/commands";
import { getChatContext, onChatContextSet } from "../../../chat/chatRegistry";
import { planLot, runLot, type LotAction } from "../../../chat/executor";
import {
  CORRECTION_DISPATCH_EVENT,
  type DispatchOutcome,
  type DispatchPlan,
  type ReportDispatchInput,
} from "./types";

const MAX_DEV_AGENTS = 3;
const MAX_ARCHITECT_AGENTS = 1;

// Un plan reçu avant l'ouverture du board attend le prochain enregistrement du contexte de son workspace.
// Clé : la review, pour qu'un plan ne remplace jamais celui d'une autre review du même workspace.
const pending = new Map<string, DispatchPlan>();

export async function startCorrectionDispatch(): Promise<void> {
  await listen<DispatchPlan>(CORRECTION_DISPATCH_EVENT, (event) => receive(event.payload)).catch(() => {});
}

function receive(plan: DispatchPlan) {
  const devs = plan.agents.filter((agent) => agent.role === "dev").length;
  const architects = plan.agents.filter((agent) => agent.role === "architecte").length;
  if (devs > MAX_DEV_AGENTS || architects > MAX_ARCHITECT_AGENTS) {
    refuse(plan, `Plan de correction refusé : ${devs} agents dev, ${architects} architecte.`);
    return;
  }
  const ctx = getChatContext(plan.workspaceId);
  if (ctx) {
    dispatch(plan, ctx);
    return;
  }
  defer(plan);
}

function defer(plan: DispatchPlan) {
  pending.set(plan.reviewId, plan);
  const off = onChatContextSet(plan.workspaceId, () => {
    const ctx = getChatContext(plan.workspaceId);
    if (!ctx) return;
    off();
    const next = pending.get(plan.reviewId);
    pending.delete(plan.reviewId);
    if (next) dispatch(next, ctx);
  });
}

function dispatch(plan: DispatchPlan, ctx: ChatContext) {
  const lot: LotAction[] = plan.agents.map((agent) => ({
    name: "add_correction_agent",
    args: { name: agent.name, role: agent.role, brief: agent.brief },
  }));
  const planned = planLot(lot, ctx, { allowInternal: true });
  if (planned.kind !== "ready") {
    refuse(plan, `Plan de correction refusé : ${planned.kind === "rejected" ? planned.message : "confirmation requise."}`);
    return;
  }
  const before = new Set(ctx.store.getState().nodes.map((node) => node.id));
  const failed = runLot(planned.plan, ctx).find((result) => result.status !== "done");
  if (failed) {
    for (const node of ctx.store.getState().nodes) {
      if (!before.has(node.id) && node.type === "agent") ctx.store.getState().removeCard(node.id);
    }
    refuse(plan, `Plan de correction refusé : ${failed.message}`);
    return;
  }
  ctx.reorganize();
  if (plan.kind === "review") report(plan, "started");
}

function refuse(plan: DispatchPlan, motif: string) {
  console.error(motif);
  if (plan.kind === "review") report(plan, "refused", motif);
}

function report(plan: DispatchPlan, outcome: DispatchOutcome, message?: string) {
  const input: ReportDispatchInput = {
    workspaceId: plan.workspaceId,
    reviewId: plan.reviewId,
    outcome,
    ...(message ? { message } : {}),
  };
  invoke("report_correction_dispatch", input).catch((err) => console.error(`Rapport de dispatch échoué : ${err}`));
}
