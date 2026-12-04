import type { Node } from "@xyflow/react";
import type { TerminalConfig } from "./terminal/launch";

export type CardType =
  | "note"
  | "kanban"
  | "agent"
  | "image"
  | "group"
  | "agents-panel"
  | "issues"
  | "pulls"
  | "pr-report";
export type CardStatus = "idle" | "active" | "running" | "waiting" | "error";
export type ImageFormat = "png" | "jpeg" | "gif" | "webp" | "svg";
export type GithubKind = "issues" | "pulls";
export type GithubStateFilter = "open" | "closed" | "all";
export interface GithubRepo {
  owner: string;
  repo: string;
}
// `repo` vaut null tant que owner/repo n'a pas été saisi.
export interface GithubModuleData {
  repo: GithubRepo | null;
  state: GithubStateFilter;
}
export interface PrRef {
  owner: string;
  repo: string;
  number: number;
}
export type ReviewState = "running" | "done" | "error";
export interface FailedReviewer {
  name: string;
  reason: string;
}
export type Severity = "critique" | "majeur" | "mineur" | "suggestion";
export interface Finding {
  severity: Severity;
  // Texte brut après le séparateur « — ».
  text: string;
  // « chemin:ligne » si présent.
  location?: string;
}
export interface Level {
  severity: Severity;
  findings: Finding[];
}
export type ReportContent =
  | { kind: "ok"; title?: string; intro?: string; levels: Level[] }
  | { kind: "malformed"; raw: string }
  | { kind: "missing"; expectedPath: string }
  | { kind: "unreadable"; reason: string };
export interface ReviewData {
  reviewId: string;
  groupId: string;
  prRef: PrRef;
  state: ReviewState;
  errorReason?: string;
  failedReviewers: FailedReviewer[];
  dismissed: boolean;
  modifiedFiles?: string[];
  report: ReportContent;
}

export type GroupRole =
  | "frontend"
  | "backend"
  | "testers"
  | "reviewers"
  | "design"
  | "docs"
  | "security"
  | "general";

// "review" : équipe qui accepte une PR via le menu « Affecter à ».
export type GroupTeamType = "review" | "standard";

export interface GroupMeta {
  role: GroupRole;
  // Absent sur les boards anciens : traité comme "standard".
  teamType?: GroupTeamType;
  // Taille choisie à la main, ou la taille par défaut d'un groupe vide.
  minSize: { width: number; height: number };
}

export interface KanbanItem {
  id: string;
  text: string;
  done: boolean;
}

// Image importée : `file` est le nom dans images/ (<uuid>.<ext>), jamais un chemin.
export interface ImageAsset {
  file: string;
  format: ImageFormat;
  originalName: string;
  bytes: number;
  width: number;
  height: number;
  addedAt: string;
}

export interface CardData extends Record<string, unknown> {
  title: string;
  status: CardStatus;
  // Absent sur les boards anciens : traité comme false.
  collapsed: boolean;
  body?: string;
  items?: KanbanItem[];
  terminal?: TerminalConfig;
  // Commande envoyée au shell dès son lancement, une seule fois.
  startCommand?: string;
  image?: ImageAsset;
  // Présent uniquement sur les nœuds de type "group".
  group?: GroupMeta;
  // Présent uniquement sur les nœuds de type "issues" et "pulls".
  github?: GithubModuleData;
  // Présent uniquement sur les nœuds de type "pr-report".
  review?: ReviewData;
  // Présents uniquement sur les cartes reviewer créées par le plan d'orchestration.
  reviewId?: string;
  reviewer?: string;
  // Dossier de la revue d'un reviewer : son périmètre d'écriture (cf. copilotScopeFlags).
  reviewFolder?: string;
  // Horodatage (ms) du dernier lancement de la carte.
  spawnedAt?: number;
  // Présent uniquement sur l'orchestrateur d'une review affectée.
  orchestrator?: OrchestratorRole;
  // Relance la carte avec son rôle orchestrateur (agent réutilisé) ; retiré au lancement.
  pendingLaunch?: boolean;
}

export interface OrchestratorRole {
  reviewId: string;
  reviewFolder: string;
  // Instant (ms) de l'affectation : une session lancée avant ne compte pas comme prête.
  assignedAt: number;
}

export type BoardNode = Node<CardData, CardType>;
