import type { MessageKey } from "@/i18n/catalogs";
import type { Translate } from "@/lib/records/automation-text";

const REASONS: Record<string, MessageKey> = {
  manual_unenroll: "modules.cadences.reasons.manual_unenroll",
  reply: "modules.cadences.reasons.reply",
  on_reply: "modules.cadences.reasons.reply",
  meeting_booked: "modules.cadences.reasons.meeting_booked",
  field_condition: "modules.cadences.reasons.field_condition",
  record_deleted: "modules.cadences.reasons.record_deleted",
  record_missing: "modules.cadences.reasons.record_missing",
  lead_converted: "modules.cadences.reasons.lead_converted",
  step_failed: "modules.cadences.reasons.step_failed",
  record_locked: "modules.cadences.reasons.record_locked",
  template_unavailable: "modules.cadences.reasons.template_unavailable",
  recipient_not_allowed: "modules.cadences.reasons.recipient_not_allowed",
  mail_sending_closed: "automation.reason.mail_sending_closed",
  mail_sending_changed: "automation.reason.mail_sending_changed",
  mail_not_permitted: "automation.reason.mail_not_permitted",
  default_sender_unavailable: "modules.emails.defaultSenderUnavailable",
  no_mail_account: "modules.cadences.reasons.no_mail_account",
  missing_email: "modules.cadences.reasons.missing_email",
  processing_stopped: "modules.cadences.reasons.processing_stopped",
  opted_out: "modules.cadences.reasons.opted_out",
  missing_mailbox_address: "modules.cadences.reasons.missing_mailbox_address",
  actor_lost_access: "modules.cadences.reasons.actor_lost_access",
};

/** A stored reason in the user's language; an unknown one keeps its code. */
export function reasonLabel(reason: string, t: Translate): string {
  const key = REASONS[reason.replace(/^exit_rule:/, "")];
  return key ? t(key) : reason;
}
