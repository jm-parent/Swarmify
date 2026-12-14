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
  | "pr-report"
  | "pr-progress";
export type CardStatus = "idle" | "active" | "running" | "waiting" | "error";
export type PersonAssignment = "libre" | "en mission";
export type PersonRole = "orchestrateur" | "architecte" | "reviewer" | "dev" | "testeur" | "autre";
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
export type ReportContent =
  | { kind: "text"; raw: string }
  | { kind: "missing"; expectedPath: string }
  | { kind: "unreadable"; reason: string };
// Carte d'avancement : compteurs GitHub de la revue, suivie avec sa carte de rapport.
export interface ProgressData {
  reviewId: string;
  groupId: string;
  prRef: PrRef;
}

export interface ReviewData {
  reviewId: string;
  /** Null tant que l'orchestrateur n'a recruté aucun reviewer. */
  groupId: string | null;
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
  // Présent uniquement sur les nœuds de type "pr-progress".
  progress?: ProgressData;
  // Présents uniquement sur les cartes reviewer créées par le plan d'orchestration.
  reviewId?: string;
  reviewer?: string;
  // Dossier de la revue d'un reviewer : son périmètre d'écriture (cf. copilotScopeFlags).
  reviewFolder?: string;
  // Dossier de travail d'un agent dev : le worktree de correction, où il committe.
  workdir?: string;
  // Présent uniquement sur les agents de l'équipe de correction d'une review.
  correction?: { reviewId: string; role: "orchestrateur" | "dev" | "architecte" | "testeur" | "autre" };
  // Horodatage (ms) du dernier lancement de la carte.
  spawnedAt?: number;
  // Horodatage (ms) de la fin du processus sans erreur (code 0, ou code null si child.wait échoue).
  exitedAt?: number;
  // Présent uniquement sur l'orchestrateur d'une review affectée.
  orchestrator?: OrchestratorRole;
  // Relance la carte avec son rôle orchestrateur (agent réutilisé) ; retiré au lancement.
  pendingLaunch?: boolean;
  // Identité d'une personne recrutée (feature 015) : personId généré une fois, jamais modifié ;
  // displayName est libre et modifiable, mais n'entre jamais dans un chemin.
  personId?: string;
  displayName?: string;
  assignment?: PersonAssignment;
  // Vide quand la personne est libre.
  role?: PersonRole;
  // Absente tant qu'aucune ligne d'état n'existe.
  statusLine?: string;
  // État structuré du test, seul fait affiché sur la carte testeur.
  testResult?: TestResultView;
}

export type TestResultView = { etat: "reussi" | "echec" | "non_execute" | "absent"; motif?: string };

export interface OrchestratorRole {
  reviewId: string;
  reviewFolder: string;
  // Instant (ms) de l'affectation : une session lancée avant ne compte pas comme prête.
  assignedAt: number;
  // Revue de contrôle en cours sur cette carte (`<reviewId>-control-<cycle>`) ; reviewId reste celui de la revue source.
  controlReviewId?: string;
}

export type BoardNode = Node<CardData, CardType>;
