import { invoke } from "@tauri-apps/api/core";
import { getChatContext } from "../../chat/chatRegistry";
import { planLot, runLot, type LotAction } from "../../chat/executor";
import { useWorkspaceStore } from "../../workspaces/workspaceStore";
import { freeCard, restoreFreeCards, snapshotFreeCards, takeCard } from "../agentLog";
import { AGENT_NAMES, makePersonId } from "../agentNames";
import type { BoardStore } from "../boardStore";
import { errorMessage } from "../images";
import { toReportContent, type RawReport, type ReviewRecord } from "../persistence";
import { REPORT_CARD_GAP, REPORT_CARD_SIZE, restackReports } from "../reports/reportOps";
import { stopCardStatus, watchCardStatus } from "../statusFile";
import { sessionForCard } from "../terminal/ptyBridge";
import { awaitPtyQuiet, ptySubmitConfirmed } from "../terminal/submit";
import type { CardData, FailedReviewer, ReviewData } from "../types";
import { publishReviewCommentsAuto, publishReviewCommentsNow } from "./commentsApi";
import { readCorrection } from "./correction/correctionApi";
import type { ControlReviewOutcome } from "./correction/types";
import { validatePlan } from "./planValidation";
import { exitedCleanly, reviewerStatus, type ReviewerStatus } from "./reviewerTracking";

type Phase = "awaiting_plan" | "dispatched" | "awaiting_report" | "error" | "done";

const POLL_MS = 2000;
const READY_POLL_MS = 250;
const READY_CAP_MS = 60_000;
const MAX_INVALID_READS = 5;
const MAX_UNKNOWN_CHECKS = 3;
// Lectures du rapport sans commentaires.json : ≈ 60 s, l'écart observé entre les deux fichiers étant de 13 s.
const MAX_MISSING_COMMENTS = 30;
const RETRY_ATTEMPTS = 2;
const RETRY_DELAY_MS = 5000;
// Après une confirmation ratée, l'orchestrateur peut encore écrire plan.json (30 s et plus observées).
const PLAN_GRACE_MS = 60_000;
const PLAN_GRACE_POLL_MS = 1000;
// Phase en mémoire : elle n'est pas persistée, elle repart de « awaiting_plan » au rechargement.
const phases = new Map<string, Phase>();

// Une carte reviewer créée par le plan ; son nom reste connu même si la carte est supprimée ensuite.
interface Reviewer {
  cardId: string;
  name: string;
}

// Relecteur libre de l'équipe, réaffectable par le plan avant tout recrutement (FR-006).
interface FreeReviewer {
  personId: string;
  displayName: string;
}

// Cible d'une revue de contrôle : la branche corrigée d'une correction, et non la PR.
export interface ControlTarget {
  workspaceId: string;
  // Identifiant propre au cycle (`<source>-control-<cycle>`), attribué par le backend.
  reviewId: string;
  worktree: string;
  branch: string;
  // Commit corrigé à relire : la tête de la branche corrigée au moment de la revue.
  headSha: string;
  retryDelayMs: number;
}

interface Dispatch {
  workspaceId: string;
  store: BoardStore;
  // Clé de la revue dispatchée : la revue source, ou `<source>-control-<cycle>` pour un contrôle.
  reviewId: string;
  sourceReviewId: string;
  control?: ControlTarget;
  retryDelayMs: number;
  orchestratorCardId: string;
  // personId de l'orchestrateur, pour son fichier de statut. Absent si la carte n'est pas sur le board.
  orchestratorPersonId?: string;
  // Null tant qu'aucun reviewer n'a été recruté : l'équipe est créée au premier recrutement.
  groupId: string | null;
  prRef: ReviewData["prRef"];
  folder: string;
  sep: string;
  invalidReads: number;
  // Numéro de la demande de plan : passe à 2 après une course sur un reviewer pris entre-temps.
  planAttempt: number;
  reviewers: Reviewer[];
  // Appels review_files_exist consécutifs en échec, par reviewer.
  unknownChecks: Map<string, number>;
  // Lectures consécutives du rapport sans commentaires.json.
  missingComments: number;
  // Reviewers en échec alors que d'autres ont abouti : la revue reste terminée (rapport produit), ils sont listés.
  failedReviewers: FailedReviewer[];
}

// Pas de helper frontend pour reviews/ : le dossier est dérivé de images_dir, qui vit dans le même workspace_dir.
export async function reviewFolder(workspaceId: string, reviewId: string): Promise<{ folder: string; sep: string }> {
  const imagesDir = await invoke<string>("images_dir", { workspaceId });
  const match = /^(.*)([\\/])images$/.exec(imagesDir);
  if (!match) throw new Error(`Dossier d'images inattendu : ${imagesDir}`);
  const sep = match[2];
  return { folder: `${match[1]}${sep}reviews${sep}${reviewId}`, sep };
}

function planRequest(d: Dispatch, free: FreeReviewer[]): string {
  const { owner, repo, number } = d.prRef;
  const reviewerShell = d.control
    ? "Les reviewers de contrôle n'ont que git en lecture (diff, log, show, rev-parse) et lisent le worktree."
    : "Les reviewers n'ont pas le shell : ils lisent pr.md, pr.diff et le worktree.";
  const context = d.control
    ? `Revue de contrôle ${d.reviewId} de la branche corrigée ${d.control.branch}, issue de la review ${d.sourceReviewId} : dossier ${d.folder}. PR ${owner}/${repo}#${number}. Le commit à relire est ${d.control.headSha}. Lis en lecture seule le worktree ${d.control.worktree}, qui doit être sur ce commit (git -C <worktree> rev-parse HEAD) : c'est le code corrigé à reviewer. Ne lis jamais la branche principale. Si tu ne peux pas lire ce worktree sur ce commit, n'écris aucun verdict : écris dans ${d.folder}${d.sep}blocage.json un objet {"motif": "...", "occurrence": "<horodatage ISO 8601 du blocage>"} qui dit pourquoi, puis arrête.`
    : `Review ${d.reviewId} : dossier ${d.folder}. PR ${owner}/${repo}#${number}. Lis ${d.folder}${d.sep}pr.md (titre, description, stats) et ${d.folder}${d.sep}pr.diff (diff complet) ; le worktree en lecture seule ${d.folder}${d.sep}worktree sert à lire le code complet.`;
  const controlFils = d.control
    ? [`${d.folder}${d.sep}fils-a-verifier.json liste les fils à vérifier (constatId, path, line, reponse). Chaque brief doit demander au reviewer de vérifier, dans le worktree, si la correction de chaque constatId est présente, et de le consigner dans son findings.`]
    : [];
  const statusFile = d.orchestratorPersonId
    ? [`Tiens à jour "${d.folder}${d.sep}status${d.sep}${d.orchestratorPersonId}.md" : ce fichier ne contient qu'une seule ligne, l'état courant suivi de l'heure de la dernière mise à jour (par exemple « lit pr.diff, 14:32 » ou « écrit plan.json, 14:35 »). Réécris-le entièrement, en remplaçant son contenu, à chaque lecture de document (pr.md, pr.diff, brief, findings, fichier du worktree) et à chaque écriture de fichier. Crée le dossier status/ s'il n'existe pas.`]
    : [];
  const reuse = free.length > 0
    ? `Relecteurs libres de cette équipe : ${free.map((f) => `« ${f.displayName} » (personId « ${f.personId} »)`).join(", ")}. Réaffecte-les d'abord, même s'ils ont déjà relu la PR : pour chacun, "reviewer" est son personId et "title" son nom, tels qu'indiqués ici. Ne recrute un prénom de la liste ci-dessous que si cette liste est épuisée.`
    : "Aucun relecteur libre dans cette équipe : tous les reviewers sont recrutés avec un prénom de la liste ci-dessous.";
  const relance = d.planAttempt > 1
    ? ["Relance du plan : un relecteur de ton plan précédent n'est plus libre ; refais plan.json avec les relecteurs libres indiqués ci-dessus."]
    : [];
  // Les cartes non relecteurs (devs, orchestrateur) gardent leur prénom : status/ et logs/ sont indexés par personId à l'échelle du board.
  const busy = new Set(
    d.store
      .getState()
      .nodes.filter((n) => n.type === "agent" && (n.data.assignment === "en mission" || !n.data.reviewer))
      .flatMap((n) => [n.data.personId, n.data.reviewer]),
  );
  // Repli : si tous les prénoms sont en mission, la liste complète reste proposée (cas improbable).
  const pool = AGENT_NAMES.filter((name) => !busy.has(makePersonId(name)));
  const names = pool.length > 0 ? pool : AGENT_NAMES;
  return [
    `${context} Tu es l'orchestrateur : tu ne fais PAS la revue, tu ne rédiges aucun finding. Tu es autonome : ne pose aucune question, tranche seul et consigne tes hypothèses dans les briefs.`,
    `Écris d'abord un brief par reviewer dans ${d.folder}${d.sep}briefs${d.sep}<reviewer>.md, puis ${d.folder}${d.sep}plan.json en dernier ;`,
    `les dossiers briefs/ et findings/ existent déjà : n'en crée aucun. Écris chaque fichier directement sous son nom final avec l'outil d'écriture, sans shell ni fichier temporaire ; un brief existant n'est jamais réécrit.`,
    `plan.json : {"version":1,"actions":[{"name":"add_reviewer","args":{"reviewer":"...","title":"...","cli":"copilot","brief":"briefs/<reviewer>.md"}}]}, 4 reviewers maximum.`,
    `Swarmify crée les reviewers à partir de ton plan : ce sont eux qui lisent le code et font la revue, chacun sur un axe précis décrit dans son brief, et chacun écrit son constat dans ${d.folder}${d.sep}findings${d.sep}<reviewer>.md.`,
    reuse,
    ...relance,
    `Prénoms des reviewers : choisis pour chaque nouveau reviewer un prénom distinct dans cette liste : ${names.join(", ")}. "title" est ce prénom tel qu'il est écrit, accents compris (ex. "Théo"). "reviewer" est son personId : le prénom en minuscules, accents retirés, tout caractère non alphanumérique remplacé par "-" (ex. "Théo" donne "theo", "Léïla" donne "leila"). Dans tout ce prompt, <reviewer> désigne ce personId : les fichiers briefs/<reviewer>.md et findings/<reviewer>.md sont nommés par personId.`,
    `${reviewerShell} Ne demande aux briefs ni build ni test. Tu ne modifies ni le worktree ni les fichiers suivis.`,
    ...controlFils,
    ...statusFile,
  ].join(" ");
}


const REVIEW_TEAM_NAME = "Équipe Review";

// Équipe de la revue, créée au premier recrutement (jamais vide sur le board). `created` permet de la défaire si le lot échoue.
function ensureReviewGroup(d: Dispatch): { groupId: string; created: boolean } {
  const { nodes } = d.store.getState();
  if (d.groupId && nodes.some((n) => n.id === d.groupId && n.type === "group")) return { groupId: d.groupId, created: false };
  const report = nodes.find((n) => n.type === "pr-report" && n.data.review?.reviewId === d.sourceReviewId);
  if (!report) throw new Error(`carte de rapport introuvable pour la revue ${d.sourceReviewId}.`);
  const groupId = d.store.getState().createGroup({
    name: REVIEW_TEAM_NAME,
    role: "reviewers",
    teamType: "review",
    position: { x: report.position.x + REPORT_CARD_SIZE.width + REPORT_CARD_GAP, y: report.position.y },
  });
  d.groupId = groupId;
  return { groupId, created: true };
}

// Après un lot réussi : l'équipe est persistée côté Rust (pas avant, pour qu'un lot raté ne laisse pas de groupe fantôme) et la carte source la rejoint.
async function attachReviewGroup(d: Dispatch, groupId: string): Promise<void> {
  for (const reviewId of new Set([d.sourceReviewId, d.reviewId])) {
    await withRetry(() => invoke("set_review_group", { workspaceId: d.workspaceId, reviewId, groupId }), d.retryDelayMs);
  }
  d.store.setState((state) => {
    const nodes = state.nodes.map((n) =>
      n.type === "pr-report" && n.data.review?.reviewId === d.sourceReviewId
        ? { ...n, data: { ...n.data, review: { ...n.data.review, groupId } } }
        : n,
    );
    return { nodes: restackReports(nodes, groupId) };
  });
}

async function requestPlan(d: Dispatch): Promise<void> {
  try {
    await withRetry(() => sendLine(d, d.orchestratorCardId, planRequest(d, freeReviewers(d.store, d.groupId))), d.retryDelayMs);
  } catch (err) {
    if (await planWritten(d)) return;
    throw err;
  }
}

async function planWritten(d: Dispatch): Promise<boolean> {
  const deadline = Date.now() + PLAN_GRACE_MS;
  for (;;) {
    const missing = await invoke<string[]>("review_files_exist", {
      workspaceId: d.workspaceId,
      reviewId: d.reviewId,
      paths: ["plan.json"],
    }).catch(() => ["plan.json"]);
    if (missing.length === 0) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, PLAN_GRACE_POLL_MS));
  }
}

function reportRequest(d: Dispatch): string {
  const controlFils = d.control
    ? ` Écris aussi ${d.folder}${d.sep}fils.json : {"fils":[{"constatId":"<constatId de fils-a-verifier.json>","corrige":<true|false>,"motif":"<texte non vide>"}]}, une entrée par fil de fils-a-verifier.json, d'après les findings. Un fil n'est "corrige":true que si les findings confirment que la correction est présente.`
    : "";
  return `Tu es autonome : ne pose aucune question. Lis OBLIGATOIREMENT chaque fichier ${d.folder}${d.sep}findings${d.sep}*.md (un par reviewer) et ${d.folder}${d.sep}memory.md s'il existe. Écris seul ${d.folder}${d.sep}rapport.md en Markdown : un titre #, une synthèse, puis les constats de tous les reviewers sans en omettre aucun. En plus de rapport.md, écris ${d.folder}${d.sep}commentaires.json dans le dossier de la revue, au format {"version":1,"comments":[{"reviewer":"<reviewer (personId) présent dans plan.json>","path":"<chemin relatif au dépôt, sans .. ni chemin absolu>","line":<entier au moins égal à 1>,"body":"<texte Markdown non vide>","severity":"<bloquant|majeur|mineur|information>"}]} : une entrée par point à commenter sur une ligne précise de la PR. Chaque reviewer doit correspondre à un reviewer de plan.json. N'écris pas de commentaire pour un point général : il reste dans le rapport. Si aucun point ne mérite un commentaire, écris "comments": [].${controlFils} Si la PR est entièrement revue, c'est-à-dire qu'aucun constat bloquant ou majeur ne reste à corriger${d.control ? " et que chaque fil est corrigé" : ""}, écris aussi ${d.folder}${d.sep}verdict-final.json : {"decision":"pr_complete","date":"<horodatage ISO 8601>"}. Sinon, n'écris pas ce fichier : la PR reste ouverte à un cycle suivant. Ne demande rien à l'utilisateur. Ne réponds qu'une fois le fichier écrit.`;
}


// Reprise des erreurs transitoires : deux nouvelles tentatives espacées de delayMs, puis l'erreur remonte.
// Une revue de contrôle passe son délai configuré (retryDelayMs) ; les autres gardent RETRY_DELAY_MS.
async function withRetry<T>(action: () => Promise<T>, delayMs = RETRY_DELAY_MS): Promise<T> {
  for (let retry = 0; ; retry += 1) {
    try {
      return await action();
    } catch (err) {
      if (retry >= RETRY_ATTEMPTS) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

// Copilot passe en « running » à la prise en compte du message (hook userPromptSubmitted) : un signal postérieur à l'envoi la prouve.
async function sendLine(d: Dispatch, cardId: string, line: string): Promise<void> {
  const session = sessionForCard(cardId);
  if (!session) throw new Error("Terminal de l'orchestrateur introuvable.");
  const taken = (since: number) => {
    const signal = d.store.getState().signals[cardId];
    return signal?.state === "running" && signal.at >= since;
  };
  await ptySubmitConfirmed(session, line, taken);
  // Prompt pris en compte : l'orchestrateur est actif sans attendre le prochain signal.
  d.store.getState().updateCard(cardId, { status: "running" });
}

// Prêt = session lancée après l'affectation, puis sortie PTY calme. Sans marqueur d'affectation, seule la session compte.
async function awaitOrchestratorReady(store: BoardStore, cardId: string): Promise<void> {
  const nodeData = () => store.getState().nodes.find((n) => n.id === cardId)?.data;
  const assignedAt = nodeData()?.orchestrator?.assignedAt ?? 0;
  const deadline = Date.now() + READY_CAP_MS;
  for (;;) {
    const spawnedAt = nodeData()?.spawnedAt ?? 0;
    const session = sessionForCard(cardId);
    if (session && spawnedAt >= assignedAt) {
      await awaitPtyQuiet(session, spawnedAt);
      return;
    }
    if (Date.now() >= deadline) throw new Error("session de l'orchestrateur non lancée.");
    await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS));
  }
}

// Une ligne sûre pour le PTY : sans caractères de contrôle, espaces normalisés, sans troncature.
function cleanLine(text: string): string {
  return text.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim();
}

// Relecteurs libres de l'équipe (même groupe) : ils se réaffectent avant tout recrutement.
function freeReviewers(store: BoardStore, groupId: string | null): FreeReviewer[] {
  if (groupId === null) return [];
  return store.getState().nodes.flatMap((n) => {
    if (n.type !== "agent" || n.parentId !== groupId || n.data.assignment !== "libre" || !n.data.reviewer) return [];
    return [{ personId: n.data.personId ?? n.data.reviewer, displayName: cleanLine(n.data.displayName ?? n.data.title) }];
  });
}

export interface EquipeCarte {
  id: string;
  data: CardData;
}

export interface EquipePR<T extends EquipeCarte = EquipeCarte> {
  // Premier orchestrateur par ordre d'entrée ; undefined s'il n'y en a aucun.
  orchestrateur: T | undefined;
  // Tous les orchestrateurs de la PR : plus d'un élément est un défaut de données à signaler.
  orchestrateurs: T[];
  // Membres qui ne sont pas orchestrateurs : un doublon d'orchestrateur n'y figure pas.
  recrues: T[];
}

// Revue dont une carte est l'orchestrateur, ou undefined : prédicat commun à deriveEquipePR et aux liens du tableau.
export function reviewIdOrchestrateur(data: CardData): string | undefined {
  return data.orchestrator?.reviewId;
}

// Équipe d'une PR, dérivée des seules cartes : appartenance par reviewId (revues de contrôle comprises), correction ou orchestrateur.
export function deriveEquipePR<T extends EquipeCarte>(cartes: T[], reviewId: string): EquipePR<T> {
  const membres = cartes.filter(
    ({ data }) =>
      data.reviewId === reviewId ||
      data.reviewId?.startsWith(`${reviewId}-control-`) ||
      data.correction?.reviewId === reviewId ||
      reviewIdOrchestrateur(data) === reviewId,
  );
  const orchestrateurs = membres.filter(({ data }) => reviewIdOrchestrateur(data) === reviewId);
  return {
    orchestrateur: orchestrateurs[0],
    orchestrateurs,
    recrues: membres.filter(({ data }) => reviewIdOrchestrateur(data) !== reviewId),
  };
}

// Message de refus : 300 caractères au plus, sans couper un caractère.
function ptyLine(text: string): string {
  return Array.from(cleanLine(text))
    .slice(0, 300)
    .join("");
}

// L'orchestrateur est libéré au verdict final de la revue qui le détient ; une carte réaffectée depuis ne l'est pas.
// Sans verdict-final.json, ou avec un test en échec (ou si une vérification échoue), il reste en mission.
async function releaseOrchestratorAtVerdict(d: Dispatch, reason: string) {
  const owns = () => d.store.getState().nodes.find((n) => n.id === d.orchestratorCardId)?.data.orchestrator?.reviewId === d.sourceReviewId;
  if (!owns()) return;
  try {
    const missing = await invoke<string[]>("review_files_exist", {
      workspaceId: d.workspaceId,
      reviewId: d.sourceReviewId,
      paths: ["verdict-final.json"],
    });
    if (missing.length > 0) return;
    // Seul un refus explicite (false) libère : un résultat absent ou une erreur garde l'orchestrateur en mission.
    const blocked = await invoke<boolean>("test_failures_block_verdict", {
      workspaceId: d.workspaceId,
      reviewId: d.sourceReviewId,
    });
    if (blocked !== false) return;
  } catch {
    return;
  }
  // Revérifié après l'appel : la carte a pu être réaffectée pendant l'attente.
  if (!owns()) return;
  stopCardStatus(d.orchestratorCardId);
  freeCard(d.store, d.orchestratorCardId, reason);
}

function markError(d: Dispatch, reason: string, failedReviewers?: FailedReviewer[]) {
  phases.set(d.reviewId, "error");
  void invoke("record_review_outcome", {
    workspaceId: d.workspaceId,
    reviewId: d.reviewId,
    outcome: { state: "error", errorReason: reason, failedReviewers },
  }).catch(() => {});
}

// Une seule surveillance par carte : une nouvelle surveillance remplace l'ancienne, dont le jeton ne correspond plus et qui s'arrête au relevé suivant.
const outageWatchers = new Map<string, object>();

// Panne en plein cycle : carte sans session ni verdict, hors relance (pendingLaunch). Signalée après deux relevés consécutifs, une fois.
function watchOrchestratorOutage(d: Dispatch) {
  const { store, workspaceId, sourceReviewId, orchestratorCardId: cardId } = d;
  const token = {};
  outageWatchers.set(cardId, token);
  const stop = () => {
    if (outageWatchers.get(cardId) === token) outageWatchers.delete(cardId);
  };
  let absentReads = 0;
  let signaled = false;
  const node = () => store.getState().nodes.find((n) => n.id === cardId);
  const owned = () => node()?.data.orchestrator?.reviewId === sourceReviewId;
  const live = () => {
    const phase = phases.get(d.reviewId);
    return owned() && phase !== undefined && phase !== "error" && phase !== "done";
  };
  const absent = () => {
    const data = node()?.data;
    return data !== undefined && !data.pendingLaunch && data.spawnedAt !== undefined && sessionForCard(cardId) === undefined;
  };
  // true : verdict absent ; false : verdict présent ; undefined : erreur IPC, on ne sait pas.
  const verdictAbsent = async (): Promise<boolean | undefined> => {
    try {
      return (await invoke<string[]>("review_files_exist", { workspaceId, reviewId: sourceReviewId, paths: ["verdict-final.json"] })).length > 0;
    } catch {
      return undefined;
    }
  };
  const reschedule = () => setTimeout(() => void tick(), POLL_MS);
  const tick = async (): Promise<void> => {
    if (outageWatchers.get(cardId) !== token) return;
    if (!live()) {
      stop();
      return;
    }
    if (!absent()) {
      absentReads = 0;
      signaled = false;
      reschedule();
      return;
    }
    const missing = await verdictAbsent();
    if (outageWatchers.get(cardId) !== token) return;
    if (!live()) {
      stop();
      return;
    }
    if (missing === false) {
      stop();
      return;
    }
    if (missing === true) {
      if (absent()) {
        absentReads += 1;
        if (absentReads >= 2 && !signaled) {
          signaled = true;
          phases.set(d.reviewId, "error");
          void invoke("record_review_outcome", {
            workspaceId,
            reviewId: d.reviewId,
            outcome: { state: "error", errorReason: "l'orchestrateur de la PR n'est plus actif en plein cycle de revue ; recrée un orchestrateur pour cette PR." },
          }).catch(() => {});
        }
      } else {
        absentReads = 0;
        signaled = false;
      }
    }
    reschedule();
  };
  reschedule();
}


// Refus de plan : passage en erreur puis message 3, une seule fois.
function fail(d: Dispatch, reason: string) {
  markError(d, reason);
  stopCardStatus(d.orchestratorCardId);
  sendLine(d, d.orchestratorCardId, ptyLine(`Review ${d.reviewId} : ${reason}`)).catch(() => {});
}

function schedule(d: Dispatch) {
  setTimeout(() => void tick(d), POLL_MS);
}

// Le suivi ne démarre que pour une review « dispatched ».
function watch(d: Dispatch) {
  if (phases.get(d.reviewId) !== "dispatched") return;
  setTimeout(() => void monitor(d), POLL_MS);
}

function reviewerCards(d: Dispatch): Reviewer[] {
  return d.store
    .getState()
    .nodes.flatMap((n) => (n.type === "agent" && n.data.reviewId === d.reviewId && n.data.reviewer ? [{ cardId: n.id, name: n.data.reviewer }] : []));
}

interface Verdict {
  name: string;
  status: ReviewerStatus;
  reason: string;
}

// Un échec d'appel est « unknown » : il ne prouve ni la présence ni l'absence des findings.
type FindingsCheck = "present" | "absent" | "unknown";

async function commentsFileExists(d: Dispatch): Promise<boolean> {
  const missing = await invoke<string[]>("review_files_exist", {
    workspaceId: d.workspaceId,
    reviewId: d.reviewId,
    paths: ["commentaires.json"],
  });
  return missing.length === 0;
}

// Un fichier findings/<reviewer>.md n'est vérifié que si le hook est idle ou si le processus s'est terminé proprement.
async function checkFindings(d: Dispatch, name: string): Promise<FindingsCheck> {
  try {
    const missing = await invoke<string[]>("review_files_exist", {
      workspaceId: d.workspaceId,
      reviewId: d.reviewId,
      paths: [`findings/${name}.md`],
    });
    return missing.length === 0 ? "present" : "absent";
  } catch {
    return "unknown";
  }
}

async function verdictOf(d: Dispatch, reviewer: Reviewer): Promise<Verdict> {
  const verdict = await judge(d, reviewer);
  // Toute issue en erreur passe la carte en erreur, quel que soit le chemin qui l'a produite.
  if (verdict.status === "error") {
    const card = d.store.getState().nodes.find((n) => n.id === reviewer.cardId);
    if (card && card.data.status !== "error") d.store.getState().updateCard(card.id, { status: "error" });
  }
  if (verdict.status !== "running") {
    stopCardStatus(reviewer.cardId);
    freeCard(d.store, reviewer.cardId, verdict.status === "error" ? "erreur" : "finding remis");
  }
  return verdict;
}

async function judge(d: Dispatch, reviewer: Reviewer): Promise<Verdict> {
  const { name } = reviewer;
  const { nodes, signals } = d.store.getState();
  const card = nodes.find((n) => n.id === reviewer.cardId);
  if (!card) return { name, status: "error", reason: "carte supprimée pendant la review" };
  const check = signals[card.id]?.state === "idle" || exitedCleanly(card) ? await checkFindings(d, name) : undefined;
  if (check === "unknown") {
    const checks = (d.unknownChecks.get(name) ?? 0) + 1;
    d.unknownChecks.set(name, checks);
    if (checks < MAX_UNKNOWN_CHECKS) return { name, status: "running", reason: "" };
    return { name, status: "error", reason: "vérification des findings impossible (appel IPC échoué)" };
  }
  if (check !== undefined) d.unknownChecks.delete(name);
  const status = reviewerStatus(card, signals, check === "present");
  // Une carte en erreur sans signal idle après son lancement (échec de spawn, sortie PTY non nulle) ne se réglera pas seule.
  if (status === "running" && card.data.status === "error") {
    return { name, status: "error", reason: "processus du reviewer terminé en erreur" };
  }
  return { name, status, reason: `findings/${name}.md absent à la fin du tour` };
}

async function monitor(d: Dispatch) {
  if (phases.get(d.reviewId) !== "dispatched") return;
  const verdicts = await Promise.all(d.reviewers.map((r) => verdictOf(d, r)));
  if (verdicts.some((v) => v.status === "running")) {
    watch(d);
    return;
  }
  const failed = verdicts.filter((v) => v.status === "error");
  const failures = failed.map((v) => ({ name: v.name, reason: v.reason }));
  // Tous en échec : rien à synthétiser. Sinon l'orchestrateur rédige avec les reviewers qui ont abouti.
  if (failed.length > 0 && failed.length === verdicts.length) {
    markError(d, `Reviewers en erreur : ${failed.map((v) => v.name).join(", ")}.`, failures);
    return;
  }
  d.failedReviewers = failures;
  await requestReport(d);
}

// La review close depuis la carte de rapport n'est plus « running » sur le plateau : pas de demande de rapport.
// Sans carte de rapport, la review garde le comportement antérieur.
function reviewRunning(d: Dispatch): boolean {
  if (d.control) return true;
  const review = d.store
    .getState()
    .nodes.find((n) => n.type === "pr-report" && n.data.review?.reviewId === d.reviewId)?.data.review;
  return review === undefined || review.state === "running";
}

// La phase passe à « awaiting_report » avant le premier await : monitor ne relance plus de demande.
async function requestReport(d: Dispatch) {
  phases.set(d.reviewId, "awaiting_report");
  // Le worktree d'une revue de contrôle est celui de la correction : il n'appartient pas à la revue, rien n'y est suivi.
  if (!d.control) {
    let modifiedFiles: string[];
    try {
      modifiedFiles = await withRetry(() =>
        invoke<string[]>("check_review_worktree", { workspaceId: d.workspaceId, reviewId: d.reviewId }),
      );
    } catch (err) {
      markError(d, `Vérification du worktree impossible : ${errorMessage(err)}`);
      return;
    }
    try {
      await withRetry(() =>
        invoke("record_review_outcome", {
          workspaceId: d.workspaceId,
          reviewId: d.reviewId,
          outcome: { state: "running", modifiedFiles },
        }),
      );
    } catch (err) {
      markError(d, `Enregistrement des fichiers modifiés impossible : ${errorMessage(err)}`);
      return;
    }
  }
  if (!reviewRunning(d)) return;
  try {
    await withRetry(() => sendLine(d, d.orchestratorCardId, cleanLine(reportRequest(d))), d.retryDelayMs);
  } catch (err) {
    markError(d, `Demande de rapport non envoyée : ${errorMessage(err)}`);
    return;
  }
  scheduleReport(d);
}

function scheduleReport(d: Dispatch) {
  setTimeout(() => void pollReport(d), POLL_MS);
}

// Un échec, qu'il vienne de l'IPC ou d'une réponse inattendue, ne change pas l'état : la lecture est reprogrammée.
async function pollReport(d: Dispatch) {
  if (phases.get(d.reviewId) !== "awaiting_report") return;
  try {
    const { review, report } = await invoke<{ review: ReviewRecord; report: RawReport }>("read_review_report", {
      workspaceId: d.workspaceId,
      reviewId: d.reviewId,
    });
    if (review.state !== "running") return;
    const content = toReportContent(report);
    if (content.kind !== "text" || content.raw.trim() === "") {
      scheduleReport(d);
      return;
    }
    if (d.control) {
      await finishControlReview(d);
      return;
    }
    // Le rapport peut être écrit avant commentaires.json : la revue n'est terminée qu'avec ce fichier.
    if (!(await commentsFileExists(d))) {
      d.missingComments += 1;
      if (d.missingComments >= MAX_MISSING_COMMENTS) {
        markError(d, `commentaires.json absent après ${MAX_MISSING_COMMENTS} lectures du rapport.`);
        return;
      }
      scheduleReport(d);
      return;
    }
    await invoke("record_review_outcome", {
      workspaceId: d.workspaceId,
      reviewId: d.reviewId,
      outcome: { state: "done", failedReviewers: d.failedReviewers },
    });
    phases.set(d.reviewId, "done");
    await releaseOrchestratorAtVerdict(d, "revue terminée");
    // Publication des commentaires en arrière-plan : elle ne bloque pas la fin de la revue.
    publishReviewCommentsAuto(d.workspaceId, d.reviewId, reviewerNames(d)).catch(console.error);
  } catch {
    scheduleReport(d);
  }
}

// Issue de la revue de contrôle : le verdict vient des constats bloquants ; ses commentaires sont publiés une fois l'issue enregistrée.
async function finishControlReview(d: Dispatch) {
  // Un reviewer qui n'a pas pu relire la correction laisse son motif : sans relecture, il n'y a pas de verdict.
  try {
    const blocage = await withRetry(
      () => invoke<{ motif: string; occurrence: string } | null>("read_control_block_motif", { workspaceId: d.workspaceId, reviewId: d.sourceReviewId, controlReviewId: d.reviewId }),
      d.retryDelayMs,
    );
    if (blocage !== null) {
      await failControlReview(d, `Revue de contrôle bloquée : ${blocage.motif.trim() || "aucun motif indiqué"}`, blocage.occurrence);
      return;
    }
  } catch (err) {
    await failControlReview(d, `Lecture du blocage de la revue de contrôle impossible : ${errorMessage(err)}`);
    return;
  }
  let blockingFindings: number;
  try {
    blockingFindings = await withRetry(
      () => invoke<number>("read_review_blocking_count", { workspaceId: d.workspaceId, reviewId: d.sourceReviewId, controlReviewId: d.reviewId }),
      d.retryDelayMs,
    );
  } catch (err) {
    await failControlReview(d, `Lecture des constats de la revue de contrôle impossible : ${errorMessage(err)}`);
    return;
  }
  // Publication attendue avant l'issue : la résolution des fils et l'import du cycle suivant lisent leurs identifiants (FR-013).
  await publishReviewCommentsNow(d.workspaceId, d.reviewId, reviewerNames(d)).catch(console.error);
  try {
    await recordControlOutcome(d, {
      verdict: blockingFindings === 0 ? "green" : "red",
      blockingFindings,
      reviewFolder: d.folder,
    });
  } catch (err) {
    await failControlReview(d, `Enregistrement de la revue de contrôle impossible : ${errorMessage(err)}`);
    return;
  }
  try {
    await withRetry(
      () => invoke("record_review_outcome", { workspaceId: d.workspaceId, reviewId: d.reviewId, outcome: { state: "done", failedReviewers: d.failedReviewers } }),
      d.retryDelayMs,
    );
    phases.set(d.reviewId, "done");
    await releaseOrchestratorAtVerdict(d, "revue de contrôle terminée");
  } catch (err) {
    markError(d, `Clôture de la revue de contrôle impossible : ${errorMessage(err)}`);
  }
}

const NO_PENDING_CONTROL = "Aucune revue de contrôle en attente";

// Un appel relancé après une réponse perdue : « aucune revue en attente » n'est un succès que si le verdict est déjà enregistré.
async function recordControlOutcome(d: Dispatch, outcome: ControlReviewOutcome): Promise<void> {
  try {
    await withRetry(
      () => invoke("record_control_review_outcome", { workspaceId: d.workspaceId, reviewId: d.sourceReviewId, outcome }),
      d.retryDelayMs,
    );
  } catch (err) {
    if (!errorMessage(err).includes(NO_PENDING_CONTROL)) throw err;
    const stored = await readCorrection(d.workspaceId, d.sourceReviewId);
    if (stored?.controlReview?.status === "done" && stored.controlReview.outcome?.verdict === outcome.verdict) return;
    throw err;
  }
}

// La correction s'arrête sur un blocage nommant l'orchestrateur (FR-025) ; si le blocage ne s'enregistre pas, le motif le dit.
async function failControlReview(d: Dispatch, reason: string, occurrence?: string) {
  let message = reason;
  try {
    await invoke("report_control_review_failure", { workspaceId: d.workspaceId, reviewId: d.sourceReviewId, motif: reason, occurrence });
  } catch (err) {
    message = `${reason} (blocage non enregistré : ${errorMessage(err)})`;
  }
  markError(d, message);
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

// Compare aux ids d'avant le lot : une commande peut échouer après avoir créé sa carte, sans la renvoyer.
// Pas de filtre reviewId : la carte peut ne pas encore être étiquetée, et runLot est synchrone.
// Une suppression en échec n'empêche pas de retirer les autres cartes du lot ; la première erreur est relancée à la fin.
function removeLotCards(d: Dispatch, before: ReadonlySet<string>) {
  let failure: { error: unknown } | null = null;
  for (const node of d.store.getState().nodes) {
    if (!before.has(node.id) && node.type === "agent") {
      try {
        d.store.getState().removeCard(node.id);
      } catch (error) {
        failure ??= { error };
      }
    }
  }
  if (failure) throw failure.error;
}

function reviewerNames(d: Dispatch): string[] {
  return d.store
    .getState()
    .nodes.flatMap((n) => (n.type === "agent" && n.data.reviewId === d.reviewId && n.data.reviewer ? [n.data.reviewer] : []));
}

async function handlePlan(d: Dispatch, raw: string) {
  const validation = validatePlan(raw, reviewerNames(d));
  if (!validation.ok) {
    fail(d, validation.reason);
    return;
  }
  try {
    const briefs = validation.reviewers.map((r) => r.brief);
    const missing = await withRetry(() =>
      invoke<string[]>("review_files_exist", {
        workspaceId: d.workspaceId,
        reviewId: d.reviewId,
        paths: briefs,
      }),
      d.retryDelayMs,
    );
    if (missing.length > 0) {
      fail(d, `Plan refusé : brief absent (${missing.join(", ")}).`);
      return;
    }
    const { nodes } = d.store.getState();
    const taken = validation.reviewers.some((r) =>
      nodes.some(
        (n) =>
          n.type === "agent" &&
          n.data.assignment === "en mission" &&
          n.data.reviewId !== d.reviewId &&
          (n.data.personId === r.reviewer || n.data.reviewer === r.reviewer),
      ),
    );
    if (taken) {
      if (d.planAttempt >= 2) {
        fail(d, "Plan refusé : reviewer déjà en mission sur une autre review, relance épuisée.");
        return;
      }
      d.planAttempt += 1;
      d.invalidReads = 0;
      try {
        await withRetry(
          () => invoke("clear_review_plan", { workspaceId: d.workspaceId, reviewId: d.reviewId }),
          d.retryDelayMs,
        );
        await requestPlan(d);
      } catch (err) {
        fail(d, `Demande de plan non envoyée : ${errorMessage(err)}`);
        return;
      }
      schedule(d);
      return;
    }
    await invoke("record_review_reviewers", {
      workspaceId: d.workspaceId,
      reviewId: d.reviewId,
      reviewers: validation.reviewers.map((r) => r.reviewer),
    });
    const ctx = getChatContext(d.workspaceId);
    if (!ctx) throw new Error("le board de ce workspace n'est pas ouvert.");
    const team = ensureReviewGroup(d);
    const lot: LotAction[] = validation.reviewers.map((r) => ({
      name: "add_reviewer",
      args: {
        reviewer: r.reviewer,
        title: r.title,
        cli: r.cli,
        brief: r.brief,
        reviewId: d.reviewId,
        groupId: team.groupId,
        briefPath: `${d.folder}${d.sep}${r.brief.split("/").join(d.sep)}`,
        reviewFolder: d.folder,
      },
    }));
    const planned = planLot(lot, ctx, { allowInternal: true });
    if (planned.kind !== "ready") {
      if (team.created) d.store.getState().deleteGroup(team.groupId);
      fail(d, `Plan refusé : ${planned.kind === "rejected" ? planned.message : "confirmation requise."}`);
      return;
    }
    const before = new Set(d.store.getState().nodes.map((n) => n.id));
    const freeBefore = snapshotFreeCards(d.store);
    const failed = runLot(planned.plan, ctx).find((r) => r.status !== "done");
    if (failed) {
      let cleanupError: string | null = null;
      try {
        restoreFreeCards(d.store, freeBefore, "échec du lot");
        removeLotCards(d, before);
      } catch (cleanup) {
        cleanupError = errorMessage(cleanup);
      }
      if (team.created) {
        try {
          d.store.getState().deleteGroup(team.groupId);
        } catch (cleanup) {
          cleanupError ??= errorMessage(cleanup);
        }
      }
      const suffix = cleanupError ? ` Nettoyage incomplet : ${cleanupError}` : "";
      fail(d, `Plan refusé : ${failed.message}${suffix}`);
      return;
    }
    if (team.created) await attachReviewGroup(d, team.groupId);
    ctx.reorganize();
    phases.set(d.reviewId, "dispatched");
    d.reviewers = reviewerCards(d);
    d.reviewers.forEach((reviewer) => watchCardStatus(d.store, reviewer.cardId));
    watch(d);
  } catch (err) {
    fail(d, `Plan refusé : ${errorMessage(err)}`);
  }
}

export async function startReviewDispatch(reviewId: string, orchestratorCardId: string, control?: ControlTarget): Promise<void> {
  const dispatchId = control ? control.reviewId : reviewId;
  if (phases.has(dispatchId)) return;
  const { activeId, open } = useWorkspaceStore.getState();
  const workspaceId = control?.workspaceId ?? activeId;
  if (!workspaceId || !open[workspaceId]) throw new Error("Aucun board ouvert : la review ne peut pas être dispatchée.");
  const store = open[workspaceId].store;
  const review = store
    .getState()
    .nodes.find((n) => n.type === "pr-report" && n.data.review?.reviewId === reviewId)?.data.review;
  if (!review) throw new Error(`Review introuvable sur le board : ${reviewId}.`);
  // Posée avant le premier await : un appel concurrent voit la phase et sort.
  phases.set(dispatchId, "awaiting_plan");
  let folder: string;
  let sep: string;
  try {
    if (control) {
      await invoke("create_review", { workspaceId, reviewId: dispatchId, groupId: review.groupId, prRef: review.prRef });
    }
    ({ folder, sep } = await reviewFolder(workspaceId, dispatchId));
  } catch (err) {
    phases.delete(dispatchId);
    throw err;
  }
  // L'orchestrateur de la PR reçoit l'affectation de la revue de contrôle : son terminal est relancé avant le message 1.
  if (control) {
    // reviewId reste celui de la revue source : les recherches par orchestrateur la suivent (FR-032).
    store.getState().updateCard(orchestratorCardId, {
      orchestrator: { reviewId, reviewFolder: folder, assignedAt: Date.now(), controlReviewId: dispatchId },
      pendingLaunch: true,
    });
    takeCard(store, orchestratorCardId, "revue de contrôle");
  }
  // Le dossier de l'orchestrateur est posé à ce stade : son statut remonte sur la carte jusqu'à libération.
  watchCardStatus(store, orchestratorCardId);
  const orchestratorNode = store.getState().nodes.find((n) => n.id === orchestratorCardId);
  const d: Dispatch = {
    workspaceId,
    store,
    reviewId: dispatchId,
    sourceReviewId: reviewId,
    control,
    retryDelayMs: control?.retryDelayMs ?? RETRY_DELAY_MS,
    orchestratorCardId,
    orchestratorPersonId: orchestratorNode ? (orchestratorNode.data.personId ?? makePersonId(orchestratorNode.data.title)) : undefined,
    groupId: review.groupId,
    prRef: review.prRef,
    folder,
    sep,
    invalidReads: 0,
    planAttempt: 1,
    reviewers: [],
    unknownChecks: new Map(),
    missingComments: 0,
    failedReviewers: [],
  };
  // Le worktree doit exister avant le message 1, qui en transmet le chemin à l'orchestrateur. Une correction le fournit déjà.
  if (!control) {
    try {
      const { owner, repo, number } = d.prRef;
      await withRetry(() =>
        invoke<string>("prepare_review_worktree", {
          workspaceId,
          reviewId,
          folder: store.getState().folder,
          owner,
          repo,
          number,
        }),
      );
    } catch (err) {
      markError(d, `Worktree de review non préparé : ${errorMessage(err)}`);
      return;
    }
  }
  try {
    await awaitOrchestratorReady(store, orchestratorCardId);
    watchOrchestratorOutage(d);
    await requestPlan(d);
  } catch (err) {
    fail(d, `Demande de plan non envoyée : ${errorMessage(err)}`);
    return;
  }
  schedule(d);
}
