import { schema as dbSchema } from "@crm/db";
import { and, asc, eq, sql } from "drizzle-orm";
import { writeRecordAttribution } from "../ads/service";
import { matchesCondition } from "../approvals/criteria";
import type { ProcessCondition } from "../approvals/types";
import type { JobQueue } from "../jobs/types";
import { createJourneysService } from "../journeys";
import type { FieldDefinition, RecordData } from "../records/contract";
import { isJsonObject } from "../records/json";
import type { RuleAssignment } from "../records/thresholds";
import { organizationSystemContext } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import type { WebformAutomation } from "./ingestion";
import { isWebformEmailField, type Webform, type WebformSettings } from "./types";

export const WEBFORM_AUTO_RESPONSE_JOB_KIND = "webform.auto_response";
export const WEBFORM_AUTO_RESPONSE_JOB_VERSION = 1;

export const ATTRIBUTION_KEYS = [
  "gclid",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
] as const;
export type SubmissionAttribution = Partial<Record<(typeof ATTRIBUTION_KEYS)[number], string>>;

/** The advertising parameters of one submission; null when none came or none are wanted. */
export function submittedAttribution(
  settings: WebformSettings,
  data: Readonly<Record<string, unknown>>,
): SubmissionAttribution | null {
  if (!settings.captureAttribution) return null;
  const found: SubmissionAttribution = {};
  for (const key of ATTRIBUTION_KEYS) {
    const value = data[key];
    if (typeof value === "string" && value.trim()) found[key] = value.trim();
  }
  return Object.keys(found).length ? found : null;
}

/** Who owns the record a submission creates; the form's creator when nobody else resolves. */
export async function resolveSubmissionOwner(
  tx: Transaction,
  form: Webform,
  settings: WebformSettings,
): Promise<string> {
  // An assignment rule that resolves nobody falls back to the creator.
  if (settings.ownerKind !== "user" || !settings.ownerRef?.trim()) return form.createdBy;
  const [member] = await tx
    .select({ userId: dbSchema.memberships.userId })
    .from(dbSchema.memberships)
    .where(
      and(
        eq(dbSchema.memberships.organizationId, form.organizationId),
        eq(dbSchema.memberships.userId, settings.ownerRef),
      ),
    );
  return member?.userId ?? form.createdBy;
}

/** The owner of a record about to be created. An assignment rule takes its turn only here. */
export async function assignSubmissionOwner(
  tx: Transaction,
  form: Webform,
  settings: WebformSettings,
  fields: RecordData["fields"],
  automation: WebformAutomation | undefined,
): Promise<{ ownerId: string; assignment?: RuleAssignment; release(): Promise<void> }> {
  const assigned =
    settings.ownerKind === "assignment_rule" && settings.ownerRef
      ? await automation?.assignOwner(form.organizationId, form.module, settings.ownerRef, fields)
      : null;
  return {
    ...(assigned?.chosen
      ? {
          assignment: {
            ...assigned.chosen,
            channel: "webform" as const,
            fallbackOwnerId: form.createdBy,
          },
        }
      : {}),
    ownerId: assigned?.userId ?? (await resolveSubmissionOwner(tx, form, settings)),
    release: async () => assigned?.release(),
  };
}

/** Who really got the record: an assignment threshold can send it to the default assignee. */
export function recordOwner({ fields: { Owner: owner } }: RecordData): string | null {
  if (typeof owner === "string") return owner;
  return isJsonObject(owner) && typeof owner.id === "string" ? owner.id : null;
}

/** Runs what automation deferred after the commit: a rule must not wait for its locks, nor undo it. */
export async function withDeferredAutomation<T>(
  run: (defer: (work: () => Promise<void>) => void) => Promise<T>,
): Promise<T> {
  const later: (() => Promise<void>)[] = [];
  const result = await run((work) => later.push(work));
  for (const work of later)
    await work().catch((error) => console.error("Webform automation failed", error));
  return result;
}

/** Prefer the standard email, then the first email field the visitor completed. */
export function submittedEmail(
  fields: Iterable<Pick<FieldDefinition, "apiName" | "dataType">>,
  submitted: Readonly<Record<string, unknown>>,
): string | null {
  let first: string | null = null;
  for (const field of fields) {
    if (!isWebformEmailField(field)) continue;
    const value = submitted[field.apiName];
    if (typeof value !== "string" || !value.trim()) continue;
    if (field.apiName === "Email") return value.trim();
    first ??= value.trim();
  }
  return first;
}

export interface AcceptedSubmission {
  form: Webform;
  settings: WebformSettings;
  submissionId: string;
  ownerId: string;
  record: RecordData;
  email: string | null;
  attribution: SubmissionAttribution | null;
  now: Date;
  queue?: JobQueue;
  automation?: WebformAutomation;
}

/**
 * Everything that follows a record created from a submission (ADR 0019 §3.8), whether it was
 * accepted at once or approved later: attribution, owner notification, auto-response, journeys.
 */
export async function finishAcceptedSubmission(
  tx: Transaction,
  {
    form,
    settings,
    submissionId,
    ownerId,
    record,
    email,
    attribution,
    now,
    queue,
    automation,
  }: AcceptedSubmission,
): Promise<void> {
  const orgId = form.organizationId;
  if (attribution)
    await writeRecordAttribution(tx, orgId, {
      recordModule: form.module,
      recordId: record.id,
      gclid: attribution.gclid ?? null,
      utmSource: attribution.utm_source ?? null,
      utmMedium: attribution.utm_medium ?? null,
      utmCampaign: attribution.utm_campaign ?? null,
      utmTerm: attribution.utm_term ?? null,
      utmContent: attribution.utm_content ?? null,
      source: "webform",
    });

  // 9. After create (§3.8)
  let notificationState: "none" | "queued" | "sent" | "failed" = "none";
  try {
    const signalled = await automation?.signal?.(orgId, {
      id: submissionId,
      module: form.module,
      recordId: record.id,
    });
    // Owner notification; the signal of the same submission takes its place.
    if (settings.notifyOwner && !signalled) {
      await tx.insert(dbSchema.notifications).values({
        organizationId: orgId,
        recipientUserId: ownerId,
        kind: "webform_submission",
        subject: {
          formId: form.id,
          formName: form.name,
          recordModule: form.module,
          recordId: record.id,
          submissionId: submissionId,
        },
      });
      notificationState = "queued";
    }

    // Auto-response rules
    const autoRules = email
      ? await tx
          .select()
          .from(dbSchema.webformAutoResponseRules)
          .where(
            and(
              eq(dbSchema.webformAutoResponseRules.organizationId, orgId),
              eq(dbSchema.webformAutoResponseRules.module, form.module),
              eq(dbSchema.webformAutoResponseRules.active, true),
            ),
          )
          .orderBy(asc(dbSchema.webformAutoResponseRules.position))
      : [];

    if (autoRules.length > 0 && email) {
      // Frequency check: at most 1 per recipient per form per 24 h
      const limitBucket = `auto_resp:${form.id}:${email.toLowerCase()}`;
      const dayMs = 24 * 60 * 60 * 1000;
      const windowStartDay = new Date(Math.floor(now.getTime() / dayMs) * dayMs);

      const [existingLimit] = await tx
        .select({ count: dbSchema.publicRateLimits.count })
        .from(dbSchema.publicRateLimits)
        .where(
          and(
            eq(dbSchema.publicRateLimits.organizationId, orgId),
            eq(dbSchema.publicRateLimits.bucket, limitBucket),
            eq(dbSchema.publicRateLimits.windowStart, windowStartDay),
          ),
        );

      if (!existingLimit) {
        const [organization] = await tx
          .select({ timeZone: dbSchema.organizations.timeZone })
          .from(dbSchema.organizations)
          .where(eq(dbSchema.organizations.id, orgId));
        // Find first matching active rule
        for (const rule of autoRules) {
          const matches = matchesCondition(
            record.fields,
            rule.criteria as ProcessCondition,
            organization?.timeZone,
          );
          if (matches) {
            // Record frequency limit mark
            await tx.insert(dbSchema.publicRateLimits).values({
              organizationId: orgId,
              bucket: limitBucket,
              windowStart: windowStartDay,
              count: 1,
            });

            // Enqueue auto-response job
            if (queue) {
              await queue.enqueue(
                { organizationId: orgId },
                {
                  kind: WEBFORM_AUTO_RESPONSE_JOB_KIND,
                  payloadVersion: WEBFORM_AUTO_RESPONSE_JOB_VERSION,
                  payload: {
                    submissionId: submissionId,
                    ruleId: rule.id,
                  },
                  idempotencyKey: submissionId,
                },
              );
            }
            notificationState = "queued";
            break;
          }
        }
      }
    }

    if (notificationState !== "none") {
      await tx
        .update(dbSchema.webformSubmissions)
        .set({ notificationState })
        .where(
          and(
            eq(dbSchema.webformSubmissions.organizationId, orgId),
            eq(dbSchema.webformSubmissions.id, submissionId),
          ),
        );
    }

    if (automation?.trackSubmission)
      await automation
        .trackSubmission(await organizationSystemContext(orgId, ownerId), {
          id: submissionId,
          module: form.module,
          record,
          occurredAt: now.toISOString(),
        })
        .catch((error: unknown) => console.error("Webform PathFinder trigger failed", error));

    // Journey trigger: webform_submitted
    try {
      const journeyService = createJourneysService();
      // This work began with the form, however long it took.
      const { rows } = await tx.execute(sql`SELECT now()`);
      await journeyService.handleWebformSubmitted(await organizationSystemContext(orgId, ownerId), {
        formId: form.id,
        recordModule: form.module,
        recordId: record.id,
        record: record,
        askedAt: new Date(rows[0]?.now as string | Date).toISOString(),
      });
    } catch (err) {
      console.error("Webform journey trigger failed", err);
    }
  } catch (err) {
    console.error("Webform after-create notification failed", err);
    // Failures set notification_state = failed; the record stays
    await tx
      .update(dbSchema.webformSubmissions)
      .set({ notificationState: "failed" })
      .where(
        and(
          eq(dbSchema.webformSubmissions.organizationId, orgId),
          eq(dbSchema.webformSubmissions.id, submissionId),
        ),
      );
    notificationState = "failed";
  }
}
