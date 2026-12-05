import { listen } from "@tauri-apps/api/event";
import type { ChatContext } from "../../../chat/commands";
import { getChatContext, onChatContextSet } from "../../../chat/chatRegistry";
import { planLot, runLot, type LotAction } from "../../../chat/executor";
import { CORRECTION_DISPATCH_EVENT, type DispatchPlan } from "./types";

const MAX_AGENTS = 4;
const MAX_DEV_AGENTS = 3;

// Un plan reçu avant l'ouverture du board attend le prochain enregistrement du contexte de son workspace.
const pending = new Map<string, DispatchPlan>();

export function startCorrectionDispatch(): void {
  void listen<DispatchPlan>(CORRECTION_DISPATCH_EVENT, (event) => receive(event.payload)).catch(() => {});
}

function receive(plan: DispatchPlan) {
  const devs = plan.agents.filter((agent) => agent.role === "dev").length;
  if (plan.agents.length > MAX_AGENTS || devs > MAX_DEV_AGENTS) {
    console.error(`Plan de correction refusé : ${plan.agents.length} agents dont ${devs} dev.`);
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
  pending.set(plan.workspaceId, plan);
  const off = onChatContextSet(plan.workspaceId, () => {
    const ctx = getChatContext(plan.workspaceId);
    if (!ctx) return;
    off();
    const next = pending.get(plan.workspaceId);
    pending.delete(plan.workspaceId);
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
    console.error(`Plan de correction refusé : ${planned.kind === "rejected" ? planned.message : "confirmation requise."}`);
    return;
  }
  const before = new Set(ctx.store.getState().nodes.map((node) => node.id));
  const failed = runLot(planned.plan, ctx).find((result) => result.status !== "done");
  if (failed) {
    for (const node of ctx.store.getState().nodes) {
      if (!before.has(node.id) && node.type === "agent") ctx.store.getState().removeCard(node.id);
    }
    console.error(`Plan de correction refusé : ${failed.message}`);
    return;
  }
  ctx.reorganize();
}
