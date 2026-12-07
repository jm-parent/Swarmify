import { GROUP_ROLES } from "./groups/groupOps";
import type { BoardNode, CardStatus, ImageFormat } from "./types";

export const BOARD_FILE_VERSION = 1;

const CARD_TYPES = ["note", "kanban", "agent", "image", "group", "agents-panel", "issues", "pulls"];
const GITHUB_CARD_TYPES = ["issues", "pulls"];
const GITHUB_STATES = ["open", "closed", "all"];
const CARD_STATUSES: CardStatus[] = ["idle", "active", "running", "waiting", "error"];
const IMAGE_FILE_PATTERN = /^[0-9a-f-]{36}\.(png|jpg|gif|webp|svg)$/;
const IMAGE_FORMATS: ImageFormat[] = ["png", "jpeg", "gif", "webp", "svg"];
const IMAGE_MAX_BYTES = 20971520;

function isValidImage(image: any): boolean {
  return (
    typeof image === "object" &&
    image !== null &&
    typeof image.file === "string" &&
    IMAGE_FILE_PATTERN.test(image.file) &&
    IMAGE_FORMATS.includes(image.format) &&
    typeof image.originalName === "string" &&
    typeof image.bytes === "number" &&
    image.bytes > 0 &&
    image.bytes <= IMAGE_MAX_BYTES &&
    typeof image.width === "number" &&
    image.width > 0 &&
    typeof image.height === "number" &&
    image.height > 0 &&
    typeof image.addedAt === "string"
  );
}

function isValidGroup(group: any): boolean {
  return (
    typeof group === "object" &&
    group !== null &&
    GROUP_ROLES.includes(group.role) &&
    // 0 = pas de minimum manuel (écrit à la réduction du groupe).
    typeof group.minSize?.width === "number" &&
    group.minSize.width >= 0 &&
    typeof group.minSize?.height === "number" &&
    group.minSize.height >= 0
  );
}

function isValidGithub(github: any): boolean {
  return (
    typeof github === "object" &&
    github !== null &&
    GITHUB_STATES.includes(github.state) &&
    (github.repo === null ||
      (typeof github.repo === "object" &&
        typeof github.repo.owner === "string" &&
        github.repo.owner !== "" &&
        typeof github.repo.repo === "string" &&
        github.repo.repo !== ""))
  );
}

export function serializeBoard(nodes: BoardNode[]): string {
  // Les cartes de rapport sont recréées depuis reviews/ au chargement : elles ne sont jamais écrites dans board.json.
  // parentId vaut undefined hors groupe : JSON.stringify l'omet, le fichier reste identique à la version 1 sans groupe.
  const stored = nodes.filter((node) => node.type !== "pr-report" && node.type !== "pr-progress").map(({ id, type, position, width, height, data, parentId }) => ({
    id,
    type,
    position,
    width,
    height,
    data,
    parentId,
  }));
  return JSON.stringify({ version: BOARD_FILE_VERSION, nodes: stored }, null, 2);
}

// Valide le contenu importé avant de le donner à React Flow. Les doublons GitHub ne sont pas écartés ici (voir parseBoard).
export function parseBoardNodes(text: string): BoardNode[] {
  const file = JSON.parse(text) as { version?: unknown; nodes?: unknown };
  if (file.version !== BOARD_FILE_VERSION) {
    throw new Error(`Format de board non supporté (version ${String(file.version)}).`);
  }
  if (!Array.isArray(file.nodes)) throw new Error("Fichier de board invalide.");

  const nodes = file.nodes.map((raw: any) => {
    const valid =
      typeof raw?.id === "string" &&
      CARD_TYPES.includes(raw.type) &&
      typeof raw.position?.x === "number" &&
      typeof raw.position?.y === "number" &&
      typeof raw.data?.title === "string" &&
      CARD_STATUSES.includes(raw.data?.status) &&
      (raw.type !== "agent" || typeof raw.data?.terminal?.sessionId === "string") &&
      (raw.type !== "image" || isValidImage(raw.data?.image)) &&
      (raw.type !== "group" || isValidGroup(raw.data?.group)) &&
      (!GITHUB_CARD_TYPES.includes(raw.type) || isValidGithub(raw.data?.github)) &&
      (raw.parentId === undefined || (raw.type === "agent" && typeof raw.parentId === "string"));
    if (!valid) throw new Error("Fichier de board invalide.");
    // Aucun processus ne survit à la fermeture de l'app : un statut d'exécution restauré devient « idle ».
    const status = ["running", "active", "waiting"].includes(raw.data.status) ? "idle" : raw.data.status;
    return { ...raw, selected: false, data: { ...raw.data, status, collapsed: false } } as BoardNode;
  });

  // Un membre doit pointer vers un groupe présent dans le fichier.
  const groupIds = new Set(nodes.filter((n) => n.type === "group").map((n) => n.id));
  for (const node of nodes) {
    if (node.parentId !== undefined && !groupIds.has(node.parentId)) {
      throw new Error("Fichier de board invalide.");
    }
  }

  // Invariant I8 : les groupes précèdent leurs membres dans le tableau.
  return [...nodes.filter((n) => n.type === "group"), ...nodes.filter((n) => n.type !== "group")];
}

// Au plus un module par type issues / pulls : le premier gagne, les suivants sont renvoyés comme écartés.
export function dedupeGithubModules(nodes: BoardNode[]): { nodes: BoardNode[]; dropped: BoardNode[] } {
  const seen = new Set<string>();
  const kept: BoardNode[] = [];
  const dropped: BoardNode[] = [];
  for (const node of nodes) {
    if (!GITHUB_CARD_TYPES.includes(node.type)) {
      kept.push(node);
    } else if (seen.has(node.type)) {
      dropped.push(node);
    } else {
      seen.add(node.type);
      kept.push(node);
    }
  }
  return { nodes: kept, dropped };
}

export function parseBoard(text: string): BoardNode[] {
  return dedupeGithubModules(parseBoardNodes(text)).nodes;
}
