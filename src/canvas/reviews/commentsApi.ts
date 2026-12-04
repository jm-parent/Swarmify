import { invoke } from "@tauri-apps/api/core";

export type ProposalState = "en attente" | "en cours" | "publiée" | "rejetée" | "échec";

export type Placement = "inline" | "general";

export interface Proposal {
  id: string;
  reviewer: string;
  path: string;
  line: number;
  body: string;
  placement: Placement;
  state: ProposalState;
  reason?: string;
  link?: string;
  reviewedCommit: string;
}

export interface RejectedEntry {
  index: number;
  reason: string;
}

export type CommentsStatus = "absent" | "ok" | "illisible";

export interface ReviewCommentsView {
  status: CommentsStatus;
  statusReason?: string;
  proposals: Proposal[];
  rejected: RejectedEntry[];
  warnings: string[];
}

export function readReviewComments(
  workspaceId: string,
  reviewId: string,
  knownReviewers: string[],
): Promise<ReviewCommentsView> {
  return invoke<ReviewCommentsView>("read_review_comments", { workspaceId, reviewId, knownReviewers });
}
