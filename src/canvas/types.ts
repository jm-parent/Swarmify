import type { Node } from "@xyflow/react";
import type { TerminalConfig } from "./terminal/launch";

export type CardType = "note" | "kanban" | "agent" | "image" | "group" | "agents-panel" | "issues" | "pulls";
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
export type GroupRole =
  | "frontend"
  | "backend"
  | "testers"
  | "reviewers"
  | "design"
  | "docs"
  | "security"
  | "general";

export interface GroupMeta {
  role: GroupRole;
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
}

export type BoardNode = Node<CardData, CardType>;
