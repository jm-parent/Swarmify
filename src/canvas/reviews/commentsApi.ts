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
  reviewer?: string;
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

export function publishReviewComment(
  workspaceId: string,
  reviewId: string,
  knownReviewers: string[],
  id: string,
): Promise<Proposal> {
  return invoke<Proposal>("publish_review_comment", { workspaceId, reviewId, knownReviewers, id });
}

export function publishReviewCommentsAuto(
  workspaceId: string,
  reviewId: string,
  knownReviewers: string[],
): Promise<void> {
  return invoke<void>("publish_review_comments_auto", { workspaceId, reviewId, knownReviewers });
}

export function publishReviewCommentsNow(
  workspaceId: string,
  reviewId: string,
  knownReviewers: string[],
): Promise<void> {
  return invoke<void>("publish_review_comments_now", { workspaceId, reviewId, knownReviewers });
}

export interface ReviewTarget {
  state: string;
  isCrossRepository: boolean;
  headRefOid: string;
  reviewedCommit: string;
  headMoved: boolean;
}

export function checkReviewTarget(workspaceId: string, reviewId: string): Promise<ReviewTarget> {
  return invoke<ReviewTarget>("check_review_target", { workspaceId, reviewId });
}

export function rejectReviewComment(
  workspaceId: string,
  reviewId: string,
  knownReviewers: string[],
  id: string,
): Promise<Proposal> {
  return invoke<Proposal>("reject_review_comment", { workspaceId, reviewId, knownReviewers, id });
}
