import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import type { ChatContext } from "../../../chat/commands";
import { getChatContext, onChatContextSet } from "../../../chat/chatRegistry";
import { planLot, runLot, type LotAction, type PlannedAction } from "../../../chat/executor";
import type { ActionResult } from "../../../chat/registry";
import { readCorrection } from "./correctionApi";
import { devTasks, recordDevResults, watchDevTurn } from "./devCards";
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
    launch(plan, ctx);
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
    if (next) launch(next, ctx);
  });
}

function launch(plan: DispatchPlan, ctx: ChatContext) {
  dispatch(plan, ctx).catch((err) => refuse(plan, `Plan de correction refusé : ${err}`));
}

async function dispatch(plan: DispatchPlan, ctx: ChatContext) {
  if (plan.kind === "dev") {
    await dispatchDev(plan, ctx);
    return;
  }
  const lot: LotAction[] = plan.agents.map((agent) => ({
    name: "add_correction_agent",
    args: { name: agent.name, role: agent.role, brief: agent.brief },
  }));
  const planned = planLot(lot, ctx, { allowInternal: true });
  if (planned.kind !== "ready") {
    refuse(plan, `Plan de correction refusé : ${planned.kind === "rejected" ? planned.message : "confirmation requise."}`);
    return;
  }
  const run = runCards(ctx, planned.plan);
  if (!run.ok) {
    refuse(plan, `Plan de correction refusé : ${run.message}`);
    return;
  }
  ctx.reorganize();
  report(plan, "started");
}

// Un dev reçoit son worktree et ses tâches, passées en « en cours » ; son tour terminé, ses résultats sont relus.
async function dispatchDev(plan: DispatchPlan, ctx: ChatContext) {
  const record = await readCorrection(plan.workspaceId, plan.reviewId);
  if (!record || !plan.worktree) {
    refuse(plan, "Plan de correction refusé : correction ou worktree introuvable.");
    return;
  }
  const tasksByAgent = plan.agents.map((agent) => devTasks(record, agent.name));
  const idle = plan.agents.find((_, i) => tasksByAgent[i].length === 0);
  if (idle) {
    refuse(plan, `Plan de correction refusé : aucune tâche en attente pour ${idle.name}.`);
    return;
  }
  const lot: LotAction[] = plan.agents.map((agent, i) => ({
    name: "add_correction_agent",
    args: { name: agent.name, role: agent.role, brief: agent.brief, workdir: plan.worktree, tasks: tasksByAgent[i].join(",") },
  }));
  const planned = planLot(lot, ctx, { allowInternal: true });
  if (planned.kind !== "ready") {
    refuse(plan, `Plan de correction refusé : ${planned.kind === "rejected" ? planned.message : "confirmation requise."}`);
    return;
  }
  for (const taskId of tasksByAgent.flat()) {
    try {
      await invoke("start_task", { workspaceId: plan.workspaceId, reviewId: plan.reviewId, taskId });
    } catch (err) {
      refuse(plan, `Plan de correction refusé : ${err}`);
      return;
    }
  }
  const run = runCards(ctx, planned.plan);
  if (!run.ok) {
    refuse(plan, `Plan de correction refusé : ${run.message}`);
    return;
  }
  ctx.reorganize();
  plan.agents.forEach((agent, i) => {
    const cardId = run.results[i]?.cardId;
    if (cardId) {
      watchDevTurn(ctx.store, cardId, () => recordDevResults(plan.workspaceId, plan.reviewId, agent.name, tasksByAgent[i]));
    }
  });
}

type RunOutcome = { ok: true; results: ActionResult[] } | { ok: false; message: string };

// Exécute le lot ; s'il échoue, retire les cartes créées pour lui.
function runCards(ctx: ChatContext, plan: PlannedAction<ChatContext>[]): RunOutcome {
  const before = new Set(ctx.store.getState().nodes.map((node) => node.id));
  const results = runLot(plan, ctx);
  const failed = results.find((result) => result.status !== "done");
  if (!failed) return { ok: true, results };
  for (const node of ctx.store.getState().nodes) {
    if (!before.has(node.id) && node.type === "agent") ctx.store.getState().removeCard(node.id);
  }
  return { ok: false, message: failed.message };
}

function refuse(plan: DispatchPlan, motif: string) {
  console.error(motif);
  if (plan.kind === "review") {
    report(plan, "refused", motif);
    return;
  }
  invoke("report_dev_dispatch_refusal", { workspaceId: plan.workspaceId, reviewId: plan.reviewId, motif }).catch((err) =>
    console.error(`Refus dev non signalé : ${err}`),
  );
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
