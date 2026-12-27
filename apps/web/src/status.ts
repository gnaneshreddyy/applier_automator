import type { TargetStatus } from "./server/db/schema.ts";

export const statusLabel: Record<TargetStatus, string> = {
  queued: "In the queue",
  researching: "Looking now",
  needs_input: "Needs an answer",
  writing: "Writing for you",
  ready: "Ready for you",
  no_openings: "Nothing open",
  not_found: "Not found",
  failed: "Stopped",
  applied: "Applied",
  interviewing: "Interviewing",
  offer: "Offer",
  rejected: "Rejected",
  closed: "Closed",
};

export type StatusGroup = "you" | "working" | "sent" | "ended";

/** Groups follow whose move it is, which is what the list is for. */
export const statusGroup: Record<TargetStatus, StatusGroup> = {
  needs_input: "you",
  ready: "you",
  failed: "you",
  not_found: "you",
  offer: "you",
  queued: "working",
  researching: "working",
  writing: "working",
  applied: "sent",
  interviewing: "sent",
  no_openings: "ended",
  rejected: "ended",
  closed: "ended",
};

export const isOpenStatus = (status: TargetStatus) => statusGroup[status] !== "ended";
