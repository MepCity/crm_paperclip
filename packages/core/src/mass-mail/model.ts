import { isMadeModule } from "../records/made-modules";

/** Modules whose records have an address that mass e-mail goes to. */
export const hasMassMail = (module: string): boolean =>
  ["Leads", "Contacts", "Cases", "Vendors"].includes(module) ||
  mailsThroughContact(module) ||
  isMadeModule(module);
/** Modules without an address of their own: the messages go to the contact of the record. */
export const mailsThroughContact = (module: string): boolean => module === "Deals";

/** Messages of one organization in one of its days. */
export const MASS_MAIL_DAILY_LIMIT = 1_000;
/** Scheduled ones per module. */
export const MASS_MAIL_SCHEDULED = 10;
/** Records of one mass e-mail; the daily limit ends it earlier. */
export const MASS_MAIL_RECORDS = 5_000;

export type MassMailStatus = "scheduled" | "sending" | "sent" | "stopped";
/** Why a mass e-mail stopped by itself, or `person` when somebody stopped it. */
export type MassMailStop =
  | "person"
  | "not_a_member"
  | "not_allowed"
  | "no_mailbox"
  | "mail_sending_closed"
  | "mail_sending_changed"
  | "sender_choice_disabled"
  | "organization_sender_deleted"
  | "organization_sender_forbidden"
  | "mailbox_disconnected"
  | "template_gone"
  | "list_gone"
  | "too_many"
  | "failed";
/** Why a record gets no message. */
export type MassMailSkip =
  | "not_visible"
  | "no_address"
  | "opted_out"
  | "restricted"
  | "locked"
  | "test_only"
  | "mail_sending_closed"
  | "mail_sending_changed"
  /** An earlier record of the same mass e-mail has the address. */
  | "same_address"
  | "limit"
  | "refused";

export interface MassMailCounts {
  total: number;
  /** Not looked at yet. */
  waiting: number;
  sent: number;
  /** Handed over, and the mail service has not answered yet. */
  queued: number;
  notSent: number;
  skipped: number;
}
export interface MassMail {
  id: string;
  module: string;
  templateId: string | null;
  templateName: string;
  listName: string;
  /** Null: chosen records. */
  viewId: string | null;
  mailboxId: string;
  status: MassMailStatus;
  stopReason: MassMailStop | null;
  scheduledAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdBy: string;
  createdAt: string;
  /** When its creator last asked for it: created, planned anew or started it. */
  requestedAt: string | null;
  generation: number;
  counts: MassMailCounts;
}
export interface MassMailRecipient {
  position: number;
  /** Null once the person was erased. */
  recordId: string | null;
  state: "waiting" | "queued" | "sent" | "not_sent" | "skipped";
  /** A `MassMailSkip`, or the reason the outbox keeps for a message that did not leave. */
  reason: string | null;
}
