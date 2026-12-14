import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { dedupeGithubModules, parseBoard, parseBoardNodes, serializeBoard } from "./boardFile";
import type { BoardStore } from "./boardStore";
import { errorMessage, imagesFolderFor, importImageAsset, joinImagePath } from "./images";
import { useImportNotice } from "./ImportNotice";
import { createReportCard, isRetiredReportNode, stackReportCards } from "./reports/reportOps";
import type { BoardNode, ImageAsset, ReportContent, ReviewData } from "./types";

const SAVE_DEBOUNCE_MS = 500;
export const REVIEW_POLL_MS = 2000;

// Workspaces déjà purgés pendant ce lancement de l'application.
const purgedWorkspaces = new Set<string>();

// Reviews dont la carte a été fermée pendant ce lancement : le polling ne doit pas recréer la carte.
const dismissedReviewIds = new Set<string>();

// Images référencées par un nœud, quel que soit son type : un nœud d'un autre type peut porter une image.
function referencedImages(nodes: BoardNode[]): ImageAsset[] {
  return nodes.flatMap((node) => {
    const image = node.data.image;
    return image && typeof image.file === "string" ? [image] : [];
  });
}

// Ne garde que les images référencées par le board : appelée uniquement pour un board lu et parsé (R13).
function purgeUnusedImages(workspaceId: string, nodes: BoardNode[]): void {
  const referenced = referencedImages(nodes).map((image) => image.file);
  invoke("purge_unused_images", { workspaceId, referenced }).catch((err) =>
    console.error("Nettoyage des images inutilisées impossible :", err),
  );
}

// Le dossier courant du projet remplace le cwd des cartes agent ; les autres cartes sont renvoyées telles quelles.
export function withFolder(nodes: BoardNode[], folder: string): BoardNode[] {
  return nodes.map((node) =>
    node.type === "agent" && node.data.terminal
      ? { ...node, data: { ...node.data, terminal: { ...node.data.terminal, cwd: folder } } }
      : node,
  );
}

// Le masquage des cartes rapport et avancement se fait au rendu : les nœuds restent dans le store (décision 6 de research.md).
export function hideRetiredReportNodes(nodes: BoardNode[]): BoardNode[] {
  return nodes.filter((n) => !isRetiredReportNode(n));
}

// Sauvegarde chaque modification du board (débouncée). Le retour annule la sauvegarde en attente sans l'écrire.
export function attachAutosave(store: BoardStore): () => void {
  const { workspaceId } = store.getState();
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingNodes: BoardNode[] | undefined;

  function flush() {
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!pendingNodes) return;
    const nodes = pendingNodes;
    pendingNodes = undefined;
    invoke("save_board", { workspaceId, data: serializeBoard(nodes) }).catch((err) =>
      console.error("Sauvegarde du board impossible :", err),
    );
  }

  function scheduleSave(nodes: BoardNode[]) {
    pendingNodes = nodes;
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, SAVE_DEBOUNCE_MS);
  }

  const unsubscribe = store.subscribe((state, prev) => {
    if (state.nodes !== prev.nodes) scheduleSave(state.nodes);
  });
  window.addEventListener("beforeunload", flush);

  return () => {
    unsubscribe();
    window.removeEventListener("beforeunload", flush);
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = undefined;
    pendingNodes = undefined;
  };
}

// Forme de list_review_reports : camelCase, sans corps de rapport ; errorReason vaut null quand il est absent côté Rust.
export type ReviewRecord = Omit<ReviewData, "report" | "errorReason"> & {
  startedAt: number;
  errorReason: string | null;
  reviewedCommit?: string;
  prTitle?: string;
};

// Forme de report renvoyée par read_review_report (tag `kind`).
export type RawReport =
  | { kind: "text"; raw: string }
  | { kind: "missing"; expectedPath: string }
  | { kind: "unreadable"; reason: string };

type DiscoveredReview = { review: Omit<ReviewData, "report">; report: ReportContent };

export function toReview(record: ReviewRecord): Omit<ReviewData, "report"> {
  return {
    reviewId: record.reviewId,
    groupId: record.groupId,
    prRef: record.prRef,
    state: record.state,
    errorReason: record.errorReason ?? undefined,
    failedReviewers: record.failedReviewers,
    dismissed: record.dismissed,
  };
}

export function toReportContent(report: RawReport): ReportContent {
  switch (report.kind) {
    case "text":
      return { kind: "text", raw: report.raw };
    case "missing":
      return { kind: "missing", expectedPath: report.expectedPath };
    case "unreadable":
      return { kind: "unreadable", reason: report.reason };
  }
}

// Un résultat qui n'est pas un tableau compte comme une liste vide.
export async function listReviews(workspaceId: string): Promise<ReviewRecord[]> {
  const listed = await invoke<unknown>("list_review_reports", { workspaceId });
  return Array.isArray(listed) ? (listed as ReviewRecord[]) : [];
}

// Une lecture qui échoue donne une carte « illisible » plutôt qu'une nouvelle tentative toutes les 2 s.
async function readDiscoveredReview(workspaceId: string, record: ReviewRecord): Promise<DiscoveredReview> {
  const review = toReview(record);
  try {
    const { report } = await invoke<{ report: RawReport }>("read_review_report", {
      workspaceId,
      reviewId: record.reviewId,
    });
    return { review, report: toReportContent(report) };
  } catch (err) {
    return { review, report: { kind: "unreadable", reason: errorMessage(err) } };
  }
}

function reviewIdsOnBoard(nodes: BoardNode[]): Set<string> {
  return new Set(nodes.flatMap((n) => (n.type === "pr-report" && n.data.review ? [n.data.review.reviewId] : [])));
}

// Reviews sans carte sur le canvas dont le groupe existe, dans l'ordre de création.
// Une revue de contrôle (`<source>-control-<n>`, n = nombre de lancements) vit sur la carte de la PR source : elle n'est jamais une carte à part.
export const CONTROL_REVIEW_ID = /-control-\d+$/;

function missingReviews(nodes: BoardNode[], listed: ReviewRecord[]): ReviewRecord[] {
  const onBoard = reviewIdsOnBoard(nodes);
  const groupIds = new Set(nodes.filter((n) => n.type === "group").map((n) => n.id));
  return listed
    .filter(
      (record) =>
        !onBoard.has(record.reviewId) &&
        !CONTROL_REVIEW_ID.test(record.reviewId) &&
        !dismissedReviewIds.has(record.reviewId) &&
        record.groupId !== null &&
        groupIds.has(record.groupId),
    )
    .sort((a, b) => a.startedAt - b.startedAt);
}

// Reviews déjà sur une carte du board dont l'état listé a changé. La carte est créée « running » et ne se met pas à jour seule.
function changedReviews(nodes: BoardNode[], listed: ReviewRecord[]): ReviewRecord[] {
  const byId = new Map(listed.map((record) => [record.reviewId, record]));
  return nodes.flatMap((n) => {
    if (n.type !== "pr-report" || !n.data.review) return [];
    const record = byId.get(n.data.review.reviewId);
    return record && record.state !== n.data.review.state ? [record] : [];
  });
}

async function readNewReports(workspaceId: string, nodes: BoardNode[]): Promise<DiscoveredReview[]> {
  const listed = await listReviews(workspaceId);
  const toRead = [...missingReviews(nodes, listed), ...changedReviews(nodes, listed)];
  return Promise.all(toRead.map((record) => readDiscoveredReview(workspaceId, record)));
}

// État et rapport lus sur disque pour une carte déjà posée.
function refreshCard(node: BoardNode, refreshed: Map<string, DiscoveredReview>): BoardNode {
  if (node.type !== "pr-report" || !node.data.review) return node;
  const entry = refreshed.get(node.data.review.reviewId);
  if (!entry) return node;
  const { review, report } = entry;
  return {
    ...node,
    data: {
      ...node.data,
      review: {
        ...node.data.review,
        state: review.state,
        errorReason: review.errorReason,
        failedReviewers: review.failedReviewers,
        report,
      },
    },
  };
}

// Recontrôle le groupe et les doublons au moment d'écrire : le board a pu changer pendant les appels IPC.
// Met à jour les cartes déjà posées, puis ajoute les nouvelles. Renvoie `nodes` tel quel si rien ne change.
function addReportCards(nodes: BoardNode[], discovered: DiscoveredReview[]): BoardNode[] {
  const onBoard = reviewIdsOnBoard(nodes);
  const groups = new Map(nodes.filter((n) => n.type === "group").map((n): [string, BoardNode] => [n.id, n]));
  const refreshed = new Map(
    discovered.filter(({ review }) => onBoard.has(review.reviewId)).map((entry) => [entry.review.reviewId, entry]),
  );
  const fresh: { group: BoardNode; card: BoardNode }[] = [];
  for (const { review, report } of discovered) {
    const group = review.groupId === null ? undefined : groups.get(review.groupId);
    // Une lecture déjà en cours avant la fermeture peut encore ramener la review : le contrôle se fait ici.
    if (!group || onBoard.has(review.reviewId) || dismissedReviewIds.has(review.reviewId)) continue;
    onBoard.add(review.reviewId);
    fresh.push({ group, card: createReportCard(group, review, report) });
  }

  const updated = refreshed.size === 0 ? nodes : nodes.map((n) => refreshCard(n, refreshed));
  if (fresh.length === 0) return updated;

  // Une carte nouvelle est placée après les existantes du tableau : inverser donne la plus récente en tête.
  const all = [...updated, ...fresh.map(({ card }) => card)];
  const stacked = new Map<string, BoardNode>();
  for (const group of new Set(fresh.map(({ group }) => group))) {
    const cards = all.filter((n) => n.type === "pr-report" && n.data.review?.groupId === group.id).reverse();
    for (const card of stackReportCards(group, cards)) stacked.set(card.id, card);
  }
  return all.map((n) => stacked.get(n.id) ?? n);
}

async function withDiscoveredReports(workspaceId: string, nodes: BoardNode[]): Promise<BoardNode[]> {
  try {
    return addReportCards(nodes, await readNewReports(workspaceId, nodes));
  } catch (err) {
    console.error("Découverte des rapports de revue impossible :", err);
    return nodes;
  }
}

// Marque dismissed la review de chaque carte de rapport fermée (FR-011). L'id entre dans l'ensemble avant l'appel IPC.
export function dismissReviewReports(workspaceId: string, nodes: BoardNode[]): void {
  for (const node of nodes) {
    if (node.type !== "pr-report" || !node.data.review) continue;
    const reviewId = node.data.review.reviewId;
    dismissedReviewIds.add(reviewId);
    invoke("dismiss_review_report", { workspaceId, reviewId }).catch((err) =>
      console.error("Fermeture du rapport de revue impossible :", err),
    );
  }
}

// Crée les cartes des reviews qui apparaissent pendant que le canvas est ouvert (FR-003). Le retour arrête le polling.
export function attachReviewDiscovery(store: BoardStore): () => void {
  const { workspaceId } = store.getState();
  let inFlight = false;
  let stopped = false;

  async function poll() {
    if (inFlight) return;
    inFlight = true;
    try {
      const entries = await readNewReports(workspaceId, store.getState().nodes);
      if (stopped) return;
      const nodes = addReportCards(store.getState().nodes, entries);
      if (nodes !== store.getState().nodes) store.setState({ nodes });
    } catch (err) {
      if (!stopped) console.error("Découverte des rapports de revue impossible :", err);
    } finally {
      inFlight = false;
    }
  }

  const timer = setInterval(poll, REVIEW_POLL_MS);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

// Board sauvegardé d'un workspace, prêt à être donné au store. undefined si rien n'est sauvegardé ; lève une erreur si le board existe mais ne se lit pas.
export async function loadWorkspaceNodes(workspaceId: string, folder: string): Promise<BoardNode[] | undefined> {
  let loaded: { nodes: BoardNode[]; dropped: BoardNode[] };
  try {
    const saved = await invoke<string | null>("load_board", { workspaceId });
    if (!saved) return undefined;
    loaded = dedupeGithubModules(parseBoardNodes(saved));
  } catch (err) {
    throw new Error(`Chargement du board impossible : ${errorMessage(err)}`);
  }
  const nodes = await withDiscoveredReports(workspaceId, withFolder(loaded.nodes, folder));
  // Le doublon écarté reste dans le fichier : il n'est réécrit qu'à la prochaine sauvegarde normale.
  if (loaded.dropped.length > 0) {
    useImportNotice
      .getState()
      .show(loaded.dropped.map((node) => `Module en double écarté (${node.type}) : un seul module par type est gardé.`));
  }
  // Une seule purge par workspace et par lancement : un rechargement pendant la session ne doit pas effacer une image encore annulable.
  if (!purgedWorkspaces.has(workspaceId)) {
    purgedWorkspaces.add(workspaceId);
    // Sans attente : un appel IPC bloqué ne retarde pas le chargement.
    purgeUnusedImages(workspaceId, nodes);
  }
  return nodes;
}

export async function exportBoard(store: BoardStore): Promise<void> {
  const path = await save({
    defaultPath: "board.json",
    filters: [{ name: "Board", extensions: ["json"] }],
  });
  if (!path) return;
  const { workspaceId, nodes } = store.getState();
  await invoke("write_text_file", { path, contents: serializeBoard(nodes) });

  // Une même image peut être référencée par plusieurs cartes (collage) : on la copie une fois.
  const images = new Map<string, string>();
  for (const image of referencedImages(nodes)) images.set(image.file, image.originalName);
  const folder = imagesFolderFor(path);
  const errors: string[] = [];
  for (const [file, originalName] of images) {
    try {
      await invoke("copy_image_file", { workspaceId, file, destPath: joinImagePath(folder, file) });
    } catch (err) {
      errors.push(`${originalName} : ${errorMessage(err)}`);
    }
  }
  if (errors.length > 0) useImportNotice.getState().show(errors);
}

export async function importBoard(store: BoardStore): Promise<void> {
  const path = await open({
    multiple: false,
    filters: [{ name: "Board", extensions: ["json"] }],
  });
  if (typeof path !== "string") return;
  const parsed = parseBoard(await invoke<string>("read_text_file", { path }));
  const { workspaceId } = store.getState();

  // Une image absente du dossier voisin garde son nœud : elle s'affiche en état « introuvable ».
  const folder = imagesFolderFor(path);
  const errors: string[] = [];
  const nodes: BoardNode[] = [];
  for (const node of parsed) {
    const image = node.data.image;
    if (node.type !== "image" || !image) {
      nodes.push(node);
      continue;
    }
    try {
      const { asset } = await importImageAsset(workspaceId, joinImagePath(folder, image.file));
      nodes.push({
        ...node,
        data: {
          ...node.data,
          image: { ...asset, originalName: image.originalName, addedAt: image.addedAt },
        },
      });
    } catch (err) {
      errors.push(`${image.originalName} : ${errorMessage(err)}`);
      nodes.push(node);
    }
  }

  store.getState().checkpoint();
  store.setState({ nodes });
  if (errors.length > 0) useImportNotice.getState().show(errors);
}
