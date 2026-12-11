import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import type { ChatContext } from "../../../chat/commands";
import { getChatContext, onChatContextSet } from "../../../chat/chatRegistry";
import { planLot, runLot, type LotAction, type PlannedAction } from "../../../chat/executor";
import type { ActionResult } from "../../../chat/registry";
import type { BoardStore } from "../../boardStore";
import { freeCard, restoreFreeCards, snapshotFreeCards } from "../../agentLog";
import { readCorrection } from "./correctionApi";
import { reviewFolder } from "../reviewDispatch";
import { devTasks, observeTurn, turnTimedOut, watchDevCard } from "./devCards";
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
  const { folder } = await reviewFolder(plan.workspaceId, plan.reviewId);
  await inDevGroup(plan, ctx, (groupId) => {
    const lot: LotAction[] = plan.agents.map((agent) => ({
      name: "add_correction_agent",
      args: { name: agent.name, role: agent.role, brief: agent.brief, groupId, reviewId: plan.reviewId, reviewFolder: folder },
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
    const leadCardId = run.results[plan.agents.findIndex((agent) => agent.role === "orchestrateur")]?.cardId;
    // L'orchestrateur et l'architecte du cycle sont libérés quand le plan dev de ce cycle est traité.
    const cycleCardIds = plan.agents.flatMap((agent, i) =>
      agent.role === "orchestrateur" || agent.role === "architecte" ? [run.results[i]?.cardId] : [],
    );
    if (leadCardId) watchDevPlan(ctx.store, plan.workspaceId, plan.reviewId, leadCardId, cycleCardIds.filter((id): id is string => Boolean(id)));
  });
}

const DEV_PLAN_POLL_MS = 2000;
// Un seul watcher par review : un nouveau cycle remplace l'ancien.
const planWatchers = new Map<string, symbol>();

// Après le lancement de l'orchestrateur : dispatch dev dès que `plan-dev.json` est prêt ; sinon alerte si son tour finit sans plan.
function watchDevPlan(store: BoardStore, workspaceId: string, reviewId: string, leadCardId: string, cycleCardIds: string[]) {
  const key = `${workspaceId}/${reviewId}`;
  const token = Symbol(key);
  planWatchers.set(key, token);
  const isCurrent = () => planWatchers.get(key) === token;
  const endCycle = () => cycleCardIds.forEach((cardId) => freeCard(store, cardId, "fin du cycle de correction"));
  const startedAt = Date.now();
  let runningAt: number | undefined;
  const check = async () => {
    if (!isCurrent()) return;
    const state = store.getState();
    const node = state.nodes.find((n) => n.id === leadCardId);
    const turn = observeTurn(node?.data.spawnedAt, runningAt, state.signals[leadCardId]);
    runningAt = turn.runningAt;
    const ended = !node || node.data.status === "error" || turn.ended;
    const ready = await invoke<boolean>("dev_plan_ready", { workspaceId, reviewId }).catch(() => false);
    if (!isCurrent()) return;
    if (ready) {
      planWatchers.delete(key);
      await invoke("dispatch_dev_plan", { workspaceId, reviewId }).catch((err) => console.error(`Dispatch dev échoué : ${err}`));
      endCycle();
      return;
    }
    if (ended || turnTimedOut(startedAt, Date.now())) {
      planWatchers.delete(key);
      // Rust relit triage.json et plan-dev.json : s'ils sont invalides ou absents, il arrête la correction avec le motif réel.
      await invoke("dispatch_dev_plan", { workspaceId, reviewId }).catch((err) => console.error(`Dispatch dev refusé : ${err}`));
      endCycle();
      return;
    }
    setTimeout(check, DEV_PLAN_POLL_MS);
  };
  setTimeout(check, DEV_PLAN_POLL_MS);
}

// Groupe « Équipe Dev » de la review : celui déjà ouvert, sinon un nouveau. Un groupe créé pour un lot refusé est retiré.
const DEV_TEAM_NAME = "Équipe Dev";
async function inDevGroup(plan: DispatchPlan, ctx: ChatContext, body: (groupId: string) => void | Promise<void>) {
  const nodes = ctx.store.getState().nodes;
  const member = nodes.find((n) => n.data.correction?.reviewId === plan.reviewId && n.parentId);
  const open = member && nodes.find((n) => n.id === member.parentId && n.type === "group");
  const groupId = open ? open.id : ctx.store.getState().createGroup({ name: DEV_TEAM_NAME, role: "general", teamType: "standard" });
  try {
    await body(groupId);
  } finally {
    const empty = !ctx.store.getState().nodes.some((n) => n.parentId === groupId);
    if (!open && empty) ctx.store.getState().removeCard(groupId);
  }
}

// Un dev reçoit son worktree et ses tâches, passées en « en cours » ; son tour terminé, ses résultats sont relus.
async function dispatchDev(plan: DispatchPlan, ctx: ChatContext) {
  // Correction sans tâche dev : Rust l'a déjà terminée, rien à lancer.
  if (plan.agents.length === 0) return;
  const record = await readCorrection(plan.workspaceId, plan.reviewId);
  if (!record || !plan.worktree) {
    refuse(plan, "Plan de correction refusé : correction ou worktree introuvable.");
    return;
  }
  const tasksByAgent = plan.agents.map((agent) => devTasks(record, agent.name));
  const idle = plan.agents.find((agent, i) => agent.role === "dev" && tasksByAgent[i].length === 0);
  if (idle) {
    refuse(plan, `Plan de correction refusé : aucune tâche en attente pour ${idle.name}.`);
    return;
  }
  const { folder } = await reviewFolder(plan.workspaceId, plan.reviewId);
  await inDevGroup(plan, ctx, async (groupId) => {
    const lot: LotAction[] = plan.agents.map((agent, i) => ({
      name: "add_correction_agent",
      args: {
        name: agent.name,
        role: agent.role,
        brief: agent.brief,
        groupId,
        reviewId: plan.reviewId,
        reviewFolder: folder,
        workdir: plan.worktree,
        ...(agent.role === "dev" ? { tasks: tasksByAgent[i].join(","), headRef: plan.headRefName } : {}),
      },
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
      if (agent.role === "dev" && cardId) watchDevCard(ctx.store, plan.workspaceId, plan.reviewId, agent.name, cardId, tasksByAgent[i], plan.retryDelayMs);
    });
  });
}

type RunOutcome = { ok: true; results: ActionResult[] } | { ok: false; message: string };

// Exécute le lot ; s'il échoue, remet les cartes libres réaffectées dans leur état d'avant et retire les cartes créées pour lui.
function runCards(ctx: ChatContext, plan: PlannedAction<ChatContext>[]): RunOutcome {
  const before = new Set(ctx.store.getState().nodes.map((node) => node.id));
  const freeBefore = snapshotFreeCards(ctx.store);
  const results = runLot(plan, ctx);
  const failed = results.find((result) => result.status !== "done");
  if (!failed) return { ok: true, results };
  restoreFreeCards(ctx.store, freeBefore, "échec du lot");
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
