import type { SignalView } from "../signals/model";

export const NOTIFICATION_KINDS = [
  "mention",
  "post_comment",
  "post_like",
  "followed_update",
  "approval_assigned",
  "approval_decided",
  "review_assigned",
  "review_decided",
  "webform_submission",
  "workflow_rule",
  "journey_notification",
  "activity_reminder",
  "task_assigned",
  "api_usage_threshold",
  "data_backup",
  "document_merge",
  /** What a customer did (ADR 0039); its row names the signal, which holds the content. */
  "signal",
  /** A deal registration waits for a reviewer. */
  "deal_registration",
  /** Incentives that wait for a decision; its row names the plan and how many (ADR 0045). */
  "incentive_approval",
  /** The reminder of a sticky note (ADR 0058); its row names the note, never its words. */
  "sticky_note",
  /** Somebody shared a record with the person (ADR 0054). */
  "record_shared",
  /** An A/B test of a web form has a winner (ADR 0060). */
  "webform_ab_test",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Ids only: the viewer's access to the target is re-checked when the item is opened. */
export type NotificationSubject = Readonly<Record<string, string | number | boolean | null>>;

export type NotificationItem = {
  id: string;
  kind: NotificationKind;
  actor: { id: string; name: string } | null;
  subject: NotificationSubject;
  createdAt: string;
  seenAt: string | null;
  readAt: string | null;
  signalId?: string;
  /** The signal as this person may see it now. */
  signal?: SignalView;
};

export type NotificationPage = { items: NotificationItem[]; nextCursor: string | null };
