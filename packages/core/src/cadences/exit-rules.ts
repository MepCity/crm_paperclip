import { matchesCondition } from "../approvals/criteria";
import type { MailRepository } from "../mail/types";
import type { RecordData, RecordService } from "../records";
import type { CadenceExitRule, CadenceModule } from "./types";

export interface ExitRuleContext {
  record: RecordData;
  recordModule: CadenceModule;
  recordId: string;
  enrollmentCreatedAt: Date;
  orgId: string;
  recordService?: Pick<RecordService, "list">;
  mailRepository?: Pick<MailRepository, "read">;
}

/**
 * Evaluates cadence exit rules against the record state and history.
 * Exit rules win over simultaneous steps (ADR 0019 §6, spec C3).
 */
export async function evaluateExitRules(
  exitRules: readonly CadenceExitRule[],
  context: ExitRuleContext,
): Promise<CadenceExitRule | null> {
  for (const rule of exitRules) {
    if (rule.kind === "field_condition") {
      if (matchesCondition(context.record.fields, rule.condition)) {
        return rule;
      }
    } else if (rule.kind === "reply" || rule.kind === "on_reply") {
      if (context.mailRepository && (await hasReplySince(context))) return rule;
    } else if (rule.kind === "meeting_booked") {
      if (context.recordService && (await hasMeetingSince(context))) return rule;
    }
  }
  return null;
}

/** An inbox message since the enrollment that is linked to the record or sent from its address. */
async function hasReplySince(context: ExitRuleContext): Promise<boolean> {
  if (!context.mailRepository) return false;
  const snapshot = await context.mailRepository.read(context.orgId);
  const address = context.record.fields.Email;
  const email = typeof address === "string" ? address.toLowerCase().trim() : null;
  const linked = new Set(
    snapshot.links
      .filter(
        (link) =>
          link.module.toLowerCase() === context.recordModule.toLowerCase() &&
          link.recordId === context.recordId,
      )
      .map((link) => link.messageId),
  );
  return snapshot.messages.some((message) => {
    if (message.folder !== "inbox") return false;
    if (
      message.receivedAt &&
      new Date(message.receivedAt).getTime() < context.enrollmentCreatedAt.getTime()
    )
      return false;
    return (
      linked.has(message.id) ||
      (email !== null && message.from.some((from) => from.address.toLowerCase().trim() === email))
    );
  });
}

/** A meeting created since the enrollment that names the record: related to, contact or participant. */
async function hasMeetingSince(context: ExitRuleContext): Promise<boolean> {
  const { recordId, recordService } = context;
  if (!recordService) return false;
  const names = (value: unknown) =>
    typeof value === "object" && value !== null && (value as { id?: unknown }).id === recordId;
  for (let page = 1; ; page++) {
    const listed = await recordService.list("Events", {
      viewId: "all-meetings",
      page,
      perPage: 100,
      sort: { field: "Created_Time", order: "desc" },
    });
    for (const event of listed.records) {
      const created = Date.parse(String(event.fields.Created_Time ?? ""));
      if (created && created < context.enrollmentCreatedAt.getTime()) return false;
      const participants = event.fields.Participants;
      if (
        names(event.fields.What_Id) ||
        names(event.fields.Who_Id) ||
        (Array.isArray(participants) &&
          participants.some(
            (item) => names(item) || (item as { participant?: unknown })?.participant === recordId,
          ))
      )
        return true;
    }
    if (!listed.moreRecords) return false;
  }
}
