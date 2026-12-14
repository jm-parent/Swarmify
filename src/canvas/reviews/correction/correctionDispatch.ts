import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import type { ChatContext } from "../../../chat/commands";
import { getChatContext, onChatContextSet } from "../../../chat/chatRegistry";
import { planLot, runLot, type LotAction, type PlannedAction } from "../../../chat/executor";
import type { ActionResult } from "../../../chat/registry";
import type { BoardStore } from "../../boardStore";
import { freeCard, restoreFreeCards, snapshotFreeCards, takeCard } from "../../agentLog";
import { makePersonId } from "../../agentNames";
import { pickOrchestrator, reviewRunning, samePr } from "../assignReview";
import type { BoardNode } from "../../types";
import { readCorrection } from "./correctionApi";
import { reviewFolder } from "../reviewDispatch";
import { devTasks, observeTurn, turnTimedOut, watchDevCard, watchRecruitCard } from "./devCards";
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
  const brief = plan.agents.find((agent) => agent.role === "orchestrateur")?.brief;
  if (!brief) {
    refuse(plan, "Plan de correction refusé : brief du cerveau absent.");
    return;
  }
  if (/["\p{Cc}]/u.test(brief)) {
    refuse(plan, "Plan de correction refusé : brief du cerveau non sûr.");
    return;
  }
  const { folder } = await reviewFolder(plan.workspaceId, plan.reviewId);
  // Le cerveau de la PR fait aussi la correction : il attend d'être libéré (revue en cours) plutôt que de refuser.
  const cerveau = await prendreCerveau(ctx.store, plan.reviewId);
  if (!cerveau) {
    refuse(plan, "Plan de correction refusé : aucun cerveau de la PR sur le tableau.");
    return;
  }
  let started = false;
  try {
    // Seul l'architecte a une carte propre : il rejoint l'équipe Dev. Le cerveau n'entre dans aucun groupe.
    const architectIndexes = plan.agents.flatMap((agent, i) => (agent.role === "orchestrateur" ? [] : [i]));
    const architectIds =
      architectIndexes.length === 0
        ? []
        : await inDevGroup(plan, ctx, (groupId) =>
            launchLot(plan, ctx, { groupId, folder, indexes: architectIndexes, tasksByAgent: plan.agents.map(() => []), origine: plan }),
          );
    if (!architectIds) return;
    const since = relancerCerveau(ctx.store, cerveau, brief);
    started = true;
    report(plan, "started");
    // Le cerveau et les architectes du cycle sont libérés quand le plan dev de ce cycle est traité.
    const cycleCardIds = [cerveau.id, ...architectIds.filter((id): id is string => Boolean(id))];
    watchDevPlan(ctx.store, plan.workspaceId, plan.reviewId, cerveau.id, cycleCardIds, since);
  } finally {
    if (!started) freeCard(ctx.store, cerveau.id, "correction refusée");
  }
}

// Cerveau de la PR : retrouvé par les revues de la même PR que celle du plan, quelle que soit la revue qui l'a reçu en dernier.
function cerveauDeLaPr(nodes: BoardNode[], reviewId: string): BoardNode | undefined {
  const source = nodes.find((n) => n.type === "pr-report" && n.data.review?.reviewId === reviewId);
  const prRef = source?.type === "pr-report" ? source.data.review?.prRef : undefined;
  if (!prRef) return undefined;
  const prReviewIds = nodes.flatMap((n) => (n.type === "pr-report" && n.data.review && samePr(n.data.review.prRef, prRef) ? [n.data.review.reviewId] : []));
  return pickOrchestrator(nodes, prReviewIds);
}

// Cerveau retenu : sa revue tourne encore, ou un cycle de correction le tient. Une revue terminée sans verdict final ne le retient pas.
function cerveauOccupe(nodes: BoardNode[], workspaceId: string, cerveau: BoardNode): boolean {
  if (cerveau.data.assignment !== "en mission") return false;
  const reviewId = cerveau.data.orchestrator?.reviewId;
  if (!reviewId) return false;
  return reviewRunning(nodes, reviewId) || planWatchers.has(`${workspaceId}/${reviewId}`);
}

// Prend le cerveau dès qu'il n'est plus occupé. Undefined si la PR n'a pas de cerveau.
function prendreCerveau(store: BoardStore, reviewId: string): Promise<BoardNode | undefined> {
  return new Promise((resolve) => {
    let off: () => void = () => {};
    const attempt = () => {
      const { nodes, workspaceId } = store.getState();
      const cerveau = cerveauDeLaPr(nodes, reviewId);
      if (cerveau && cerveauOccupe(nodes, workspaceId, cerveau)) return;
      off();
      if (cerveau) takeCard(store, cerveau.id, "correction");
      resolve(cerveau);
    };
    off = store.subscribe(attempt);
    attempt();
  });
}

// Relance le cerveau sur le brief de correction dans sa session de PR. Seul `assignedAt` change : `reviewId` et `reviewFolder` restent, pour que le contrôle retrouve le cerveau.
function relancerCerveau(store: BoardStore, cerveau: BoardNode, brief: string): number {
  const since = Date.now();
  const orchestrator = cerveau.data.orchestrator;
  if (!orchestrator) return since;
  store.getState().updateCard(cerveau.id, {
    orchestrator: { ...orchestrator, assignedAt: since },
    startCommand: `Tu es le cerveau de la PR, en mission de correction. Lis le brief puis applique-le : "${brief}".`,
    pendingLaunch: true,
  });
  return since;
}

const DEV_PLAN_POLL_MS = 2000;
// Un seul watcher par review : un nouveau cycle remplace l'ancien.
const planWatchers = new Map<string, symbol>();

// Après le lancement de l'orchestrateur : dispatch dev dès que `plan-dev.json` est prêt ; sinon alerte si son tour finit sans plan.
// `since` : début du tour attendu. Un cerveau relancé garde sa session : seuls les signaux après `since` comptent.
function watchDevPlan(store: BoardStore, workspaceId: string, reviewId: string, leadCardId: string, cycleCardIds: string[], since: number) {
  const key = `${workspaceId}/${reviewId}`;
  const token = Symbol(key);
  planWatchers.set(key, token);
  const isCurrent = () => planWatchers.get(key) === token;
  const endCycle = () => cycleCardIds.forEach((cardId) => freeCard(store, cardId, "fin du cycle de correction"));
  const startedAt = since;
  let runningAt: number | undefined;
  const check = async () => {
    if (!isCurrent()) return;
    const state = store.getState();
    const node = state.nodes.find((n) => n.id === leadCardId);
    const turn = observeTurn(since, runningAt, state.signals[leadCardId]);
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
async function inDevGroup<T>(plan: DispatchPlan, ctx: ChatContext, body: (groupId: string) => T | Promise<T>): Promise<T | undefined> {
  const nodes = ctx.store.getState().nodes;
  const member = nodes.find((n) => n.data.correction?.reviewId === plan.reviewId && n.parentId);
  const open = member && nodes.find((n) => n.id === member.parentId && n.type === "group");
  const groupId = open ? open.id : ctx.store.getState().createGroup({ name: DEV_TEAM_NAME, role: "general", teamType: "standard" });
  try {
    return await body(groupId);
  } finally {
    const empty = !ctx.store.getState().nodes.some((n) => n.parentId === groupId);
    if (!open && empty) ctx.store.getState().removeCard(groupId);
  }
}

// Les devs partent d'abord, avec leur worktree et leurs tâches passées en « en cours ».
// Le lot des testeurs et autres membres ne démarre qu'après la libération de toutes les cartes dev : il teste le travail committé.
// Un échec dev ne bloque pas les testeurs (ils sont lancés quand même). Le lot testeurs est contrôlé avant le départ des devs ; un refus de lot les arrête.
async function dispatchDev(plan: DispatchPlan, ctx: ChatContext) {
  // Correction sans tâche dev : Rust l'a déjà terminée, rien à lancer.
  if (plan.agents.length === 0) return;
  const record = await readCorrection(plan.workspaceId, plan.reviewId);
  if (!record || !plan.worktree) {
    refuse(plan, "Plan de correction refusé : correction ou worktree introuvable.");
    return;
  }
  // Seuls les devs ont des tâches : un testeur ou un autre membre n'en reçoit aucune.
  const tasksByAgent = plan.agents.map((agent) => (agent.role === "dev" ? devTasks(record, agent.name) : []));
  const idle = plan.agents.find((agent, i) => agent.role === "dev" && tasksByAgent[i].length === 0);
  if (idle) {
    refuse(plan, `Plan de correction refusé : aucune tâche en attente pour ${idle.name}.`);
    return;
  }
  const { folder } = await reviewFolder(plan.workspaceId, plan.reviewId);
  const devIndexes = plan.agents.flatMap((agent, i) => (agent.role === "dev" ? [i] : []));
  const recruitIndexes = plan.agents.flatMap((agent, i) => (agent.role === "dev" ? [] : [i]));
  // Un slot dev sans carte libre de son nom reprend un dev libre de la PR (FR-006) : le lot part sous ce nom, les tâches et le brief restent ceux du slot.
  const noms = attribuerDevsLibres(
    devIndexes.map((i) => plan.agents[i].name),
    devsLibres(ctx.store, plan.reviewId),
  );
  const effectif: DispatchPlan = {
    ...plan,
    agents: plan.agents.map((agent, i) => {
      const k = devIndexes.indexOf(i);
      return k < 0 ? agent : { ...agent, name: noms[k] };
    }),
  };
  await inDevGroup(plan, ctx, async (groupId) => {
    const devLot = { groupId, folder, indexes: devIndexes, tasksByAgent, origine: plan };
    const recruitLot = { groupId, folder, indexes: recruitIndexes, tasksByAgent, origine: plan };
    // Contrôle du lot testeurs avant tout départ : un refus après le travail des devs arrêterait la correction à tort.
    if (recruitIndexes.length > 0) {
      const checked = planLot(lotActions(effectif, recruitLot), ctx, { allowInternal: true });
      if (checked.kind !== "ready") {
        refuse(plan, `Plan de correction refusé : ${checked.kind === "rejected" ? checked.message : "confirmation requise."}`);
        return;
      }
    }
    const devCardIds = await launchLot(effectif, ctx, devLot);
    if (!devCardIds) return;
    // Le nom d'origine du slot : Rust relie chaque échec à l'agent qui porte ses tâches.
    await Promise.all(
      devIndexes.flatMap((i, k) => {
        const cardId = devCardIds[k];
        return cardId ? [watchDevCard(ctx.store, plan.workspaceId, plan.reviewId, plan.agents[i].name, cardId, tasksByAgent[i], plan.retryDelayMs)] : [];
      }),
    );
    const recruitCardIds = await launchLot(effectif, ctx, recruitLot);
    recruitCardIds?.forEach((cardId) => {
      if (cardId) void watchRecruitCard(ctx.store, plan.workspaceId, plan.reviewId, cardId);
    });
  });
}

// Personnes libres de l'équipe de cette PR : même critère que la carte réaffectée par add_correction_agent (sans import de reviewDispatch, cf. commands.ts).
function devsLibres(store: BoardStore, reviewId: string): string[] {
  return store
    .getState()
    .nodes.filter((n) => n.type === "agent" && n.data.correction?.reviewId === reviewId && n.data.correction?.role === "dev" && n.data.assignment === "libre")
    .map((n) => n.data.personId ?? makePersonId(n.data.title));
}

// Nom effectif de chaque slot dev, dans l'ordre. Un slot sans libre de son nom prend un dev libre, qui ne sert qu'à un slot
// et jamais à un nom que demande un autre slot du plan : un libre sans slot reste libre.
export function attribuerDevsLibres(slots: string[], libres: string[]): string[] {
  const demandes = new Set(slots);
  const reserve = libres.filter((nom, i) => !demandes.has(nom) && libres.indexOf(nom) === i);
  return slots.map((slot) => (libres.includes(slot) ? slot : (reserve.shift() ?? slot)));
}

// Actions `add_correction_agent` d'un lot (indices dans le plan), partagées entre le contrôle préalable et le lancement.
// `origine` est le plan avant renommage : un dev libre qui reprend un slot garde son nom de carte, mais ses décisions et résultats portent le nom du slot (taskAgent).
function lotActions(plan: DispatchPlan, lot: { groupId: string; folder: string; indexes: number[]; tasksByAgent: string[][]; origine: DispatchPlan }): LotAction[] {
  return lot.indexes.map((i) => {
    const agent = plan.agents[i];
    return {
      name: "add_correction_agent",
      args: {
        name: agent.name,
        role: agent.role,
        brief: agent.brief,
        groupId: lot.groupId,
        reviewId: plan.reviewId,
        reviewFolder: lot.folder,
        // Un plan review n'a pas de worktree (absent côté Rust) : seuls les agents d'un plan dev ont un cwd.
        ...(plan.worktree ? { workdir: plan.worktree } : {}),
        ...(agent.role === "dev" ? { tasks: lot.tasksByAgent[i].join(","), headRef: plan.headRefName, taskAgent: lot.origine.agents[i].name } : {}),
      },
    };
  });
}

// Lance les agents d'un lot (indices dans le plan) : planifie, passe leurs tâches en « en cours », crée ou réaffecte leurs cartes, puis réorganise.
// Renvoie les ids de cartes dans l'ordre des indices, ou undefined si le lot est refusé (le motif est signalé).
async function launchLot(
  plan: DispatchPlan,
  ctx: ChatContext,
  lot: { groupId: string; folder: string; indexes: number[]; tasksByAgent: string[][]; origine: DispatchPlan },
): Promise<(string | undefined)[] | undefined> {
  if (lot.indexes.length === 0) return [];
  const planned = planLot(lotActions(plan, lot), ctx, { allowInternal: true });
  if (planned.kind !== "ready") {
    refuse(plan, `Plan de correction refusé : ${planned.kind === "rejected" ? planned.message : "confirmation requise."}`);
    return undefined;
  }
  for (const i of lot.indexes) {
    for (const taskId of lot.tasksByAgent[i]) {
      try {
        await invoke("start_task", { workspaceId: plan.workspaceId, reviewId: plan.reviewId, taskId });
      } catch (err) {
        refuse(plan, `Plan de correction refusé : ${err}`);
        return undefined;
      }
    }
  }
  const run = runCards(ctx, planned.plan);
  if (!run.ok) {
    refuse(plan, `Plan de correction refusé : ${run.message}`);
    return undefined;
  }
  ctx.reorganize();
  return run.results.map((result) => result.cardId);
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
