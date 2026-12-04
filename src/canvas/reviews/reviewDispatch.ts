import { invoke } from "@tauri-apps/api/core";
import { getChatContext } from "../../chat/chatRegistry";
import { planLot, runLot, type LotAction } from "../../chat/executor";
import { useWorkspaceStore } from "../../workspaces/workspaceStore";
import type { BoardStore } from "../boardStore";
import { errorMessage } from "../images";
import { ptyWrite, sessionForCard } from "../terminal/ptyBridge";
import type { ReviewData } from "../types";
import { validatePlan } from "./planValidation";

type Phase = "awaiting_plan" | "dispatched" | "error";

const POLL_MS = 2000;
const MAX_INVALID_READS = 5;
// Phase en mémoire : elle n'est pas persistée, elle repart de « awaiting_plan » au rechargement.
const phases = new Map<string, Phase>();

interface Dispatch {
  workspaceId: string;
  store: BoardStore;
  reviewId: string;
  orchestratorCardId: string;
  groupId: string;
  prRef: ReviewData["prRef"];
  folder: string;
  sep: string;
  invalidReads: number;
}

// Pas de helper frontend pour reviews/ : le dossier est dérivé de images_dir, qui vit dans le même workspace_dir.
async function reviewFolder(workspaceId: string, reviewId: string): Promise<{ folder: string; sep: string }> {
  const imagesDir = await invoke<string>("images_dir", { workspaceId });
  const match = /^(.*)([\\/])images$/.exec(imagesDir);
  if (!match) throw new Error(`Dossier d'images inattendu : ${imagesDir}`);
  const sep = match[2];
  return { folder: `${match[1]}${sep}reviews${sep}${reviewId}`, sep };
}

function planRequest(d: Dispatch): string {
  const { owner, repo, number } = d.prRef;
  return [
    `Review ${d.reviewId} : dossier ${d.folder}. PR ${owner}/${repo}#${number}, worktree en lecture seule ${d.folder}${d.sep}worktree.`,
    `Écris d'abord un brief par reviewer dans ${d.folder}${d.sep}briefs${d.sep}<reviewer>.md, puis ${d.folder}${d.sep}plan.json en dernier ;`,
    `chaque fichier passe par un fichier temporaire renommé, et un brief existant n'est jamais réécrit.`,
    `plan.json : {"version":1,"actions":[{"name":"add_reviewer","args":{"reviewer":"...","title":"...","cli":"copilot|claude|codex","brief":"briefs/<reviewer>.md"}}]}, 4 reviewers maximum.`,
    `Une seule commande de build ou de test à la fois dans le worktree ; ne modifie ni le worktree ni les fichiers suivis.`,
  ].join(" ");
}

async function sendLine(cardId: string, line: string): Promise<void> {
  const session = sessionForCard(cardId);
  if (!session) throw new Error("Terminal de l'orchestrateur introuvable.");
  await ptyWrite(session, `${line}\r`);
}

// Une ligne sûre pour le PTY : sans caractères de contrôle, espaces normalisés, 300 caractères au plus.
function ptyLine(text: string): string {
  return Array.from(text.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim())
    .slice(0, 300)
    .join("");
}

function markError(d: Dispatch, reason: string) {
  phases.set(d.reviewId, "error");
  void invoke("record_review_outcome", {
    workspaceId: d.workspaceId,
    reviewId: d.reviewId,
    outcome: { state: "error", errorReason: reason },
  }).catch(() => {});
}

// Refus de plan : passage en erreur puis message 3, une seule fois.
function fail(d: Dispatch, reason: string) {
  markError(d, reason);
  sendLine(d.orchestratorCardId, ptyLine(`Review ${d.reviewId} : ${reason}`)).catch(() => {});
}

function schedule(d: Dispatch) {
  setTimeout(() => void tick(d), POLL_MS);
}

function invalidRead(d: Dispatch) {
  d.invalidReads += 1;
  if (d.invalidReads >= MAX_INVALID_READS) {
    // Pas de message 3 : le contrat le réserve au refus de plan, l'erreur est visible dans l'UI.
    markError(d, `Plan refusé : plan.json illisible ou JSON invalide après ${MAX_INVALID_READS} lectures successives.`);
    return;
  }
  schedule(d);
}

function isJson(raw: string): boolean {
  try {
    JSON.parse(raw);
    return true;
  } catch {
    return false;
  }
}

async function tick(d: Dispatch) {
  if (phases.get(d.reviewId) !== "awaiting_plan") return;
  const read = await invoke<string | null>("read_review_plan", {
    workspaceId: d.workspaceId,
    reviewId: d.reviewId,
  }).then(
    (value) => ({ ok: true as const, value }),
    () => ({ ok: false as const, value: null }),
  );
  if (!read.ok || (read.value !== null && !isJson(read.value))) {
    invalidRead(d);
    return;
  }
  if (read.value === null) {
    schedule(d);
    return;
  }
  d.invalidReads = 0;
  await handlePlan(d, read.value);
}

async function handlePlan(d: Dispatch, raw: string) {
  const existingNames = d.store
    .getState()
    .nodes.flatMap((n) => (n.type === "agent" && n.data.reviewId === d.reviewId && n.data.reviewer ? [n.data.reviewer] : []));
  const validation = validatePlan(raw, existingNames);
  if (!validation.ok) {
    fail(d, validation.reason);
    return;
  }
  try {
    const briefs = validation.reviewers.map((r) => r.brief);
    const missing = await invoke<string[]>("review_files_exist", {
      workspaceId: d.workspaceId,
      reviewId: d.reviewId,
      paths: briefs,
    });
    if (missing.length > 0) {
      fail(d, `Plan refusé : brief absent (${missing.join(", ")}).`);
      return;
    }
    const ctx = getChatContext(d.workspaceId);
    if (!ctx) throw new Error("le board de ce workspace n'est pas ouvert.");
    const lot: LotAction[] = validation.reviewers.map((r) => ({
      name: "add_reviewer",
      args: {
        reviewer: r.reviewer,
        title: r.title,
        cli: r.cli,
        brief: r.brief,
        reviewId: d.reviewId,
        groupId: d.groupId,
        briefPath: `${d.folder}${d.sep}${r.brief.split("/").join(d.sep)}`,
      },
    }));
    const planned = planLot(lot, ctx, { allowInternal: true });
    if (planned.kind !== "ready") {
      fail(d, `Plan refusé : ${planned.kind === "rejected" ? planned.message : "confirmation requise."}`);
      return;
    }
    const failed = runLot(planned.plan, ctx).find((r) => r.status !== "done");
    if (failed) {
      fail(d, `Plan refusé : ${failed.message}`);
      return;
    }
    phases.set(d.reviewId, "dispatched");
  } catch (err) {
    fail(d, `Plan refusé : ${errorMessage(err)}`);
  }
}

export async function startReviewDispatch(reviewId: string, orchestratorCardId: string): Promise<void> {
  if (phases.has(reviewId)) return;
  const { activeId, open } = useWorkspaceStore.getState();
  if (!activeId || !open[activeId]) throw new Error("Aucun board ouvert : la review ne peut pas être dispatchée.");
  const store = open[activeId].store;
  const review = store
    .getState()
    .nodes.find((n) => n.type === "pr-report" && n.data.review?.reviewId === reviewId)?.data.review;
  if (!review) throw new Error(`Review introuvable sur le board : ${reviewId}.`);
  // Posée avant le premier await : un appel concurrent voit la phase et sort.
  phases.set(reviewId, "awaiting_plan");
  const { folder, sep } = await reviewFolder(activeId, reviewId).catch((err: unknown) => {
    phases.delete(reviewId);
    throw err;
  });
  const d: Dispatch = {
    workspaceId: activeId,
    store,
    reviewId,
    orchestratorCardId,
    groupId: review.groupId,
    prRef: review.prRef,
    folder,
    sep,
    invalidReads: 0,
  };
  // Le worktree doit exister avant le message 1, qui en transmet le chemin à l'orchestrateur.
  try {
    const { owner, repo, number } = d.prRef;
    await invoke<string>("prepare_review_worktree", {
      workspaceId: activeId,
      reviewId,
      folder: store.getState().folder,
      owner,
      repo,
      number,
    });
  } catch (err) {
    markError(d, `Worktree de review non préparé : ${errorMessage(err)}`);
    return;
  }
  try {
    await sendLine(orchestratorCardId, planRequest(d));
  } catch (err) {
    fail(d, `Demande de plan non envoyée : ${errorMessage(err)}`);
    return;
  }
  schedule(d);
}
