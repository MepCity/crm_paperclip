import { createHash } from "node:crypto";
import { schema as dbSchema } from "@crm/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../database";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import {
  DOTTED_DAY_FIRST_FORMAT,
  formatOptionsFromOrganization,
  isRecordDay,
  isRecordInstant,
  parseNumberInput,
  zonedDateTimeToInstant,
  zonedDay,
} from "../format";
import type { JobQueue } from "../jobs/types";
import type { ActorRef, FieldDefinition, FieldValue, RecordData } from "../records/contract";
import { settleDependencies } from "../records/field-dependencies";
import { createFixtureRecordService } from "../records/fixture";
import { concealed } from "../records/fixture/unseen-errors";
import { isValidDateOnly } from "../records/fixture/validation";
import { isOpenPicklist } from "../records/picklist-policy";
import type { ChosenOwner } from "../records/thresholds";
import type { RecordWriteObserver } from "../records/write-observer";
import { getOrganizationTimeZone, isSandbox, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { countAbVisitor } from "./ab-tests";
import {
  ATTRIBUTION_KEYS,
  assignSubmissionOwner,
  finishAcceptedSubmission,
  recordOwner,
  submittedAttribution,
  submittedEmail,
  withDeferredAutomation,
} from "./accept-submission";
import { defaultModuleView, duplicateCriteria } from "./duplicate-match";
import { availableWebformModule } from "./modules";
import { checkRateLimit, consumeRenderToken, type RateLimitCheckResult } from "./rate-limit";
import type { RenderTokenPayload } from "./tokens";
import { computeClientHash, verifyChallenge, verifyRenderToken } from "./tokens";
import type {
  Webform,
  WebformField,
  WebformLocation,
  WebformModule,
  WebformSettings,
  WebformVersion,
} from "./types";
import {
  isFieldEligible,
  isSameOrigin,
  normalizeOrigin,
  webformSettingsSchema,
} from "./validation";

const STOCK_FIELD_TR_LABELS: Record<string, string> = {
  Last_Name: "Soyadı",
  Company: "Şirket",
  First_Name: "Adı",
  Email: "E-posta",
  Phone: "Telefon",
  Mobile: "Cep Telefonu",
  Subject: "Konu",
  Status: "Durum",
  Case_Origin: "Servis Dosyası Kaynağı",
  Priority: "Öncelik",
  Type: "Tür",
  Case_Reason: "Servis Dosyası Nedeni",
  Lead_Source: "Müşteri Adayı Kaynağı",
  Lead_Status: "Müşteri Adayı Durumu",
  Account_Name: "Firma Adı",
};

export function hashPublicKey(publicKey: string): string {
  return createHash("sha256").update(publicKey).digest("base64url");
}

export function mapVersion(row: typeof dbSchema.webformVersions.$inferSelect): WebformVersion {
  return {
    id: row.id,
    organizationId: row.organizationId,
    formId: row.formId,
    number: row.number,
    state: row.state as WebformVersion["state"],
    fields: (row.fields as WebformField[]) ?? [],
    settings: (row.settings as WebformSettings) ?? webformSettingsSchema.parse({}),
    publishedAt: row.publishedAt?.toISOString() ?? null,
    publishedBy: row.publishedBy,
    createdAt: row.createdAt.toISOString(),
  };
}

export function mapForm(row: typeof dbSchema.webforms.$inferSelect): Webform {
  return {
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    module: row.module as WebformModule,
    status: row.status as Webform["status"],
    draftVersionId: row.draftVersionId,
    publishedVersionId: row.publishedVersionId,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
  };
}

function mapLocation(row: typeof dbSchema.webformLocations.$inferSelect): WebformLocation {
  return {
    organizationId: row.organizationId,
    formId: row.formId,
    origin: row.origin,
    label: row.label,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface ResolvedPublicForm {
  orgId: string;
  form: Webform;
  version: WebformVersion;
  locations: WebformLocation[];
}

export async function resolvePublicForm(publicKey: string): Promise<ResolvedPublicForm | null> {
  const keyHash = hashPublicKey(publicKey);

  // 1. Hash lookup in public_endpoint_keys (crm_auth boundary, no org id from client)
  const [keyRow] = await getDb()
    .select()
    .from(dbSchema.publicEndpointKeys)
    .where(
      and(
        eq(dbSchema.publicEndpointKeys.keyHash, keyHash),
        eq(dbSchema.publicEndpointKeys.kind, "webform"),
        isNull(dbSchema.publicEndpointKeys.revokedAt),
      ),
    );

  // Nobody comes into a sandbox from outside (ADR 0043).
  if (!keyRow || (await isSandbox(keyRow.organizationId))) return null;

  // 2. Normal tenant-local crm_app transaction under RLS
  const ctx: OrgContext = {
    orgId: keyRow.organizationId,
    orgSlug: "public-access",
    orgName: "Public Webform Access",
    userId: "00000000-0000-0000-0000-000000000000",
    role: "member",
  };

  return withOrg(ctx, async (tx) => {
    const [formRow] = await tx
      .select()
      .from(dbSchema.webforms)
      .where(
        and(
          eq(dbSchema.webforms.organizationId, keyRow.organizationId),
          eq(dbSchema.webforms.id, keyRow.targetId),
        ),
      );

    // Inactive / never-published / draft -> null (form unavailable)
    if (formRow?.status !== "active" || !formRow.publishedVersionId) {
      return null;
    }

    if (!(await availableWebformModule(ctx, formRow.module))) return null;

    const [versionRow] = await tx
      .select()
      .from(dbSchema.webformVersions)
      .where(
        and(
          eq(dbSchema.webformVersions.organizationId, keyRow.organizationId),
          eq(dbSchema.webformVersions.id, formRow.publishedVersionId),
        ),
      );

    if (!versionRow) return null;

    const locations = await tx
      .select()
      .from(dbSchema.webformLocations)
      .where(
        and(
          eq(dbSchema.webformLocations.organizationId, keyRow.organizationId),
          eq(dbSchema.webformLocations.formId, formRow.id),
        ),
      );

    return {
      orgId: keyRow.organizationId,
      form: mapForm(formRow),
      version: mapVersion(versionRow),
      locations: locations.map(mapLocation),
    };
  });
}

export async function recordVisit(
  orgId: string,
  formId: string,
  location: string,
  now = new Date(),
): Promise<void> {
  const day = zonedDay(now, await getOrganizationTimeZone(orgId));
  const ctx: OrgContext = {
    orgId,
    orgSlug: "public",
    orgName: "Public",
    userId: "00000000-0000-0000-0000-000000000000",
    role: "member",
  };

  await withOrg(ctx, async (tx) => {
    await tx
      .insert(dbSchema.webformDailyStats)
      .values({
        organizationId: orgId,
        formId,
        day,
        location,
        visits: 1,
      })
      .onConflictDoUpdate({
        target: [
          dbSchema.webformDailyStats.organizationId,
          dbSchema.webformDailyStats.formId,
          dbSchema.webformDailyStats.day,
          dbSchema.webformDailyStats.location,
        ],
        set: { visits: sql`${dbSchema.webformDailyStats.visits} + 1` },
      });
  });
}

export interface SubmissionInput {
  publicKey: string;
  data: Record<string, unknown>;
  origin?: string | null;
  referer?: string | null;
  isHostedRoute?: boolean;
  appOrigin?: string | null;
  ip: string;
  now?: Date;
  queue?: JobQueue;
  /** Automation rules (ADR 0013); without it the form's creator owns rule-assigned records. */
  automation?: WebformAutomation;
}

export interface WebformAutomation {
  /** The owner an assignment rule chooses, or null when it chooses nobody. */
  assignOwner(
    orgId: string,
    module: string,
    ruleId: string,
    fields: RecordData["fields"],
  ): Promise<{
    userId: string;
    chosen?: ChosenOwner;
    release(): Promise<void>;
  } | null>;
  /** Hears of the created record; what rules do waits in `defer`. `userId` made the form. */
  observer(
    ctx: OrgContext,
    userId: string,
    defer: (work: () => Promise<void>) => void,
  ): RecordWriteObserver;
  trackSubmission?(
    ctx: OrgContext,
    event: { id: string; module: string; record: RecordData; occurredAt: string },
  ): Promise<void>;
  /**
   * Raises the signal of a submission in the caller's transaction (ADR 0039). False while the
   * signal is switched off: then the form's own notice tells the owner.
   */
  signal?(
    orgId: string,
    submission: { id: string; module: string; recordId: string },
  ): Promise<boolean>;
}

export type SubmissionOutcome =
  | "accepted"
  | "invalid"
  | "spam"
  | "duplicate_pending_approval"
  | "pending_approval"
  | "pending_double_opt_in"
  | "rejected_location"
  | "rate_limited"
  | "unavailable";

/** Language-neutral validation issue, so a public page can word it in the visitor's language. */
export type SubmissionIssueCode =
  | "required"
  | "picklist"
  | "integer"
  | "number"
  | "date"
  | "datetime"
  | "email"
  | "boolean"
  | "tooLong"
  | "unexpected"
  /** About no field of the form: the visitor can do nothing, and learns no name. */
  | "unseen";

export interface SubmissionIssue {
  code: SubmissionIssueCode;
  /** Field API name (or the submitted key for attribution/unexpected keys). */
  field: string;
  /** Label as stored on the form version (may be the stock label or one typed by the admin). */
  label?: string;
  /** Stock metadata label of the field, when the form field maps to one. */
  stockLabel?: string;
}

export interface SubmissionResult {
  outcome: SubmissionOutcome;
  recordId?: string;
  acknowledgement?: WebformSettings["acknowledgement"];
  errors?: Record<string, string[]>;
  issues?: SubmissionIssue[];
  error?: string;
  rateLimit?: RateLimitCheckResult;
}

export function resolveLocation(params: {
  origin?: string | null;
  referer?: string | null;
  isHostedRoute?: boolean;
  restrictLocations: boolean;
  allowedLocations: WebformLocation[];
  appOrigin?: string | null;
}): { location: string; allowed: boolean; isAllowedOrigin: boolean } {
  let isHosted = Boolean(params.isHostedRoute);

  let effectiveAppOrigin: string | null = null;
  if (params.appOrigin) {
    try {
      effectiveAppOrigin = new URL(params.appOrigin).origin;
    } catch {
      effectiveAppOrigin = null;
    }
  } else if (process.env.APP_URL) {
    try {
      effectiveAppOrigin = new URL(process.env.APP_URL).origin;
    } catch {
      effectiveAppOrigin = null;
    }
  }

  // Origin header takes precedence: if Origin is present, it must match appOrigin to be considered hosted.
  if (isHosted && params.origin) {
    if (!effectiveAppOrigin || !isSameOrigin(params.origin, effectiveAppOrigin)) {
      isHosted = false;
    }
  }

  // If referer is present, its origin must also match appOrigin to be considered hosted.
  if (isHosted && params.referer) {
    if (!effectiveAppOrigin || !isSameOrigin(params.referer, effectiveAppOrigin)) {
      isHosted = false;
    }
  }

  if (isHosted) {
    return { location: "hosted", allowed: true, isAllowedOrigin: true };
  }

  let rawOrigin = params.origin;
  if (!rawOrigin && params.referer) {
    try {
      rawOrigin = new URL(params.referer).origin;
    } catch {
      rawOrigin = null;
    }
  }

  if (!rawOrigin) {
    if (params.restrictLocations) {
      return { location: "undefined", allowed: false, isAllowedOrigin: false };
    }
    return { location: "undefined", allowed: true, isAllowedOrigin: false };
  }

  let normalized: string;
  try {
    normalized = normalizeOrigin(rawOrigin);
  } catch {
    normalized = rawOrigin;
  }

  const isAllowedOrigin = params.allowedLocations.some(
    (l) => l.origin.toLowerCase() === normalized.toLowerCase(),
  );

  if (params.restrictLocations) {
    if (!isAllowedOrigin) {
      return { location: normalized, allowed: false, isAllowedOrigin: false };
    }
    return { location: normalized, allowed: true, isAllowedOrigin: true };
  }

  return {
    location: isAllowedOrigin ? normalized : "undefined",
    allowed: true,
    isAllowedOrigin,
  };
}

/** Visitors write numbers the way the organization does; the page does not reinterpret them. */
const VISITOR_FORMAT = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);

function submittedNumber(value: unknown, maximumFractionDigits?: number): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const parsed = parseNumberInput(value, VISITOR_FORMAT, { maximumFractionDigits });
  return parsed.kind === "number" ? parsed.value : null;
}

/** An exact UTC instant, or the clock of a date-time input read in the organization's zone. */
function submittedInstant(value: string, timeZone: string): string | null {
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value))
    return isRecordInstant(value) ? value : null;
  const clock = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(?::\d\d)?$/.exec(value);
  if (!clock) return null;
  if (!isRecordDay(clock[1])) return null;
  return zonedDateTimeToInstant(clock[1] ?? "", clock[2] ?? "", timeZone)?.toISOString() ?? null;
}

/** The stored wording of a wrong value; the visitor's page words the code itself. */
const PROBLEM_TEXTS = {
  picklist: "için geçerli bir seçenek seçin.",
  integer: "geçerli bir tam sayı olmalı.",
  number: "geçerli bir sayı olmalı.",
  date: "geçerli bir tarih olmalı.",
  datetime: "geçerli bir tarih ve saat olmalı.",
  email: "geçerli bir e-posta olmalı.",
  boolean: "geçerli bir mantıksal değer olmalı.",
  tooLong: "değeri çok uzun.",
} satisfies Partial<Record<SubmissionIssueCode, string>>;

/** What a visitor sent for one field as the value its type stores, or what is wrong with it. */
export function submittedValue(
  field: FieldDefinition | undefined,
  sent: unknown,
  timeZone: string,
): { value: FieldValue } | { problem: keyof typeof PROBLEM_TEXTS } {
  const text = typeof sent === "string" ? sent.trim() : String(sent);
  if (field?.picklist) {
    const stored = (value: string) =>
      field.picklist?.find(
        (option) => option.storedValue === value || option.displayValue === value,
      )?.storedValue ?? (isOpenPicklist(field) ? value : undefined);
    const several = field.dataType === "multiselectpicklist";
    // A multi-select sends one value per chosen option.
    const values = (several && Array.isArray(sent) ? sent.map(String) : [text]).map(stored);
    if (values.some((value) => value === undefined)) return { problem: "picklist" };
    return { value: several ? (values as string[]) : (values[0] as string) };
  }
  switch (field?.dataType) {
    case "integer": {
      const number = submittedNumber(sent, 0);
      return number !== null && Number.isSafeInteger(number)
        ? { value: number }
        : { problem: "integer" };
    }
    case "bigint":
      // Long integers stay digits; a number would round the last ones away.
      return /^-?\d{1,18}$/.test(text) ? { value: text } : { problem: "integer" };
    case "double":
    case "currency": {
      const number = submittedNumber(sent);
      return number !== null ? { value: number } : { problem: "number" };
    }
    case "date":
      return isValidDateOnly(text) ? { value: text } : { problem: "date" };
    case "datetime": {
      const instant = submittedInstant(text, timeZone);
      return instant ? { value: instant } : { problem: "datetime" };
    }
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? { value: text } : { problem: "email" };
    case "boolean":
      if (sent === true || ["true", "on", "1"].includes(text)) return { value: true };
      if (sent === false || ["false", "0", ""].includes(text)) return { value: false };
      return { problem: "boolean" };
    default:
      return field?.maxLength && text.length > field.maxLength
        ? { problem: "tooLong" }
        : { value: text };
  }
}

export async function submitWebform(input: SubmissionInput): Promise<SubmissionResult> {
  const seen: { orgId?: string; ab?: RenderTokenPayload["ab"] } = {};
  const result = await withDeferredAutomation((defer) => ingest(input, defer, seen));
  if (seen.orgId && seen.ab && SENT.has(result.outcome))
    // The submission is stored already; a number that is off by one does not undo it.
    await countAbVisitor(seen.orgId, seen.ab, { step: "sent", data: input.data }, input.now).catch(
      (error) => console.error("A/B test did not count a submission", error),
    );
  return result;
}

/** Outcomes that count as a conversion in an A/B test. */
const SENT: ReadonlySet<SubmissionOutcome> = new Set([
  "accepted",
  "pending_approval",
  "pending_double_opt_in",
  "duplicate_pending_approval",
]);

async function ingest(
  input: SubmissionInput,
  defer: (work: () => Promise<void>) => void,
  seen: { orgId?: string; ab?: RenderTokenPayload["ab"] },
): Promise<SubmissionResult> {
  const now = input.now ?? new Date();
  const clientHash = computeClientHash(input.ip);

  // 1. Tenant resolution (hash lookup in crm_auth boundary)
  const resolved = await resolvePublicForm(input.publicKey);
  if (!resolved) {
    return { outcome: "unavailable" };
  }

  const { orgId, form, version: publishedVersion, locations } = resolved;
  const timeZone = await getOrganizationTimeZone(orgId);
  const day = zonedDay(now, timeZone);
  const ctx: OrgContext = {
    orgId,
    orgSlug: "public-submission",
    orgName: "Public Submission",
    userId: "00000000-0000-0000-0000-000000000000",
    role: "member",
    timeZone,
  };

  return withOrg(ctx, async (tx) => {
    // Helper to increment daily stats
    const incrementStats = async (
      column: keyof typeof dbSchema.webformDailyStats.$inferSelect,
      loc: string,
    ) => {
      await tx
        .insert(dbSchema.webformDailyStats)
        .values({
          organizationId: orgId,
          formId: form.id,
          day,
          location: loc,
          [column]: 1,
        })
        .onConflictDoUpdate({
          target: [
            dbSchema.webformDailyStats.organizationId,
            dbSchema.webformDailyStats.formId,
            dbSchema.webformDailyStats.day,
            dbSchema.webformDailyStats.location,
          ],
          set: { [column]: sql`${dbSchema.webformDailyStats[column]} + 1` },
        });
    };

    // 2. Rate limit check (fixed window in public_rate_limits per ADR 0019 §3.5)
    const rateLimitCheck = await checkRateLimit(tx, {
      orgId,
      formId: form.id,
      clientHash,
      isRender: false,
      now,
    });

    if (!rateLimitCheck.allowed) {
      const loc = input.isHostedRoute ? "hosted" : "undefined";
      await incrementStats("rateLimited", loc);
      await tx.insert(dbSchema.webformSubmissions).values({
        organizationId: orgId,
        formId: form.id,
        versionId: publishedVersion.id,
        location: loc,
        outcome: "rate_limited",
        clientHash,
        payload: null,
      });
      return { outcome: "rate_limited", rateLimit: rateLimitCheck };
    }

    // 3. Location check (§3.6)
    const locResult = resolveLocation({
      origin: input.origin,
      referer: input.referer,
      isHostedRoute: input.isHostedRoute,
      restrictLocations: publishedVersion.settings.restrictLocations,
      allowedLocations: locations,
      appOrigin: input.appOrigin,
    });

    if (!locResult.allowed) {
      await incrementStats("rejectedLocation", locResult.location);
      await tx.insert(dbSchema.webformSubmissions).values({
        organizationId: orgId,
        formId: form.id,
        versionId: publishedVersion.id,
        location: locResult.location,
        outcome: "rejected_location",
        clientHash,
        payload: null,
      });
      return { outcome: "rejected_location" };
    }

    const submissionLocation = locResult.location;

    // 4. Token & Spam check (§3.4, §3.5)
    const rawToken = input.data._token;
    if (typeof rawToken !== "string" || !rawToken) {
      await incrementStats("invalid", submissionLocation);
      await tx.insert(dbSchema.webformSubmissions).values({
        organizationId: orgId,
        formId: form.id,
        versionId: publishedVersion.id,
        location: submissionLocation,
        outcome: "invalid",
        clientHash,
        payload: null,
      });
      return { outcome: "invalid", error: "Missing or invalid form token" };
    }

    const tokenRes = verifyRenderToken(rawToken);
    if (!tokenRes.ok || tokenRes.payload.orgId !== orgId || tokenRes.payload.formId !== form.id) {
      await incrementStats("invalid", submissionLocation);
      await tx.insert(dbSchema.webformSubmissions).values({
        organizationId: orgId,
        formId: form.id,
        versionId: publishedVersion.id,
        location: submissionLocation,
        outcome: "invalid",
        clientHash,
        payload: null,
      });
      return { outcome: "invalid", error: "Invalid form token" };
    }

    Object.assign(seen, { orgId, ab: tokenRes.payload.ab });

    // Version in token check (§3.2):
    // Accepted if version is published, was superseded < 2 h ago or belongs to an A/B test
    let activeVersion = publishedVersion;
    if (tokenRes.payload.versionId !== publishedVersion.id) {
      const [vRow] = await tx
        .select()
        .from(dbSchema.webformVersions)
        .where(
          and(
            eq(dbSchema.webformVersions.organizationId, orgId),
            eq(dbSchema.webformVersions.id, tokenRes.payload.versionId),
          ),
        );

      if (vRow?.state !== "superseded" && vRow?.state !== "variant") {
        await incrementStats("invalid", submissionLocation);
        return { outcome: "invalid", error: "Version expired or not found" };
      }

      // Check if superseded < 2 h ago (token lifetime)
      const supersededAge = now.getTime() - tokenRes.payload.issuedAt;
      if (supersededAge > 2 * 60 * 60 * 1000) {
        await incrementStats("invalid", submissionLocation);
        return { outcome: "invalid", error: "Superseded version token expired" };
      }

      activeVersion = mapVersion(vRow);
    }

    // Spam evaluation (§3.5):
    // Spam = honeypot filled, token older than 2 h or younger than 2 s, wrong challenge answer
    let isSpam = false;

    // Honeypot check
    const honeypotVal = input.data._hp;
    if (honeypotVal !== undefined && honeypotVal !== null && String(honeypotVal).trim() !== "") {
      isSpam = true;
    }

    // Token age check: 2 s – 2 h validity
    const tokenAgeMs = now.getTime() - tokenRes.payload.issuedAt;
    if (tokenAgeMs < 2000 || tokenAgeMs > 2 * 60 * 60 * 1000) {
      isSpam = true;
    }

    // Challenge check
    if (activeVersion.settings.challenge) {
      const challengeAnswer =
        typeof input.data._challenge === "string" ? input.data._challenge : "";
      if (!verifyChallenge(challengeAnswer, tokenRes.payload.challengeHash)) {
        isSpam = true;
      }
    }

    if (isSpam) {
      await incrementStats("spam", submissionLocation);
      await tx.insert(dbSchema.webformSubmissions).values({
        organizationId: orgId,
        formId: form.id,
        versionId: activeVersion.id,
        location: submissionLocation,
        outcome: "spam",
        clientHash,
        payload: null,
      });
      // Normal success response (no oracle)
      return { outcome: "spam", acknowledgement: activeVersion.settings.acknowledgement };
    }

    // 5. Input allowlist, hidden-field defaults and validation (§3.4)
    if (!(await availableWebformModule(ctx, form.module))) return { outcome: "unavailable" };
    const records = createFixtureRecordService(ctx);
    const metadata = await records.getModule(form.module).catch((error) => {
      if (error instanceof NotFoundError) return null;
      throw error;
    });
    if (!metadata) return { outcome: "unavailable" };
    const { fields: fieldDefs, fieldDependencies = [] } = metadata;
    const fieldDefMap = new Map(fieldDefs.filter(isFieldEligible).map((f) => [f.apiName, f]));
    // A field removed or made ineligible after publish can no longer be stored.
    const formFields = activeVersion.fields.filter((f) => fieldDefMap.has(f.fieldApiName));
    const visibleFields = formFields.filter((f) => !f.hidden);
    const hiddenFields = formFields.filter((f) => f.hidden);

    const allowedKeys = new Set<string>([
      ...activeVersion.fields.map((f) => f.fieldApiName),
      "_token",
      "_challenge",
      "_hp",
    ]);

    const fieldErrors: Record<string, string[]> = {};
    const issues: SubmissionIssue[] = [];
    const fail = (key: string, message: string, issue: Omit<SubmissionIssue, "field">) => {
      fieldErrors[key] = [message];
      issues.push({ field: key, ...issue });
    };

    for (const k of ATTRIBUTION_KEYS) {
      allowedKeys.add(k);
    }

    if (activeVersion.settings.captureAttribution) {
      for (const k of ATTRIBUTION_KEYS) {
        const val = input.data[k];
        if (typeof val === "string" && val.length > 255) {
          fail(k, `${k} değeri çok uzun.`, { code: "tooLong", label: k });
        }
      }
    }

    // Check for unexpected extra keys
    for (const key of Object.keys(input.data)) {
      if (!allowedKeys.has(key)) {
        await incrementStats("invalid", submissionLocation);
        await tx.insert(dbSchema.webformSubmissions).values({
          organizationId: orgId,
          formId: form.id,
          versionId: activeVersion.id,
          location: submissionLocation,
          outcome: "invalid",
          clientHash,
          payload: null,
        });
        return {
          outcome: "invalid",
          errors: { [key]: [`'${key}' beklenmeyen bir alan.`] },
          issues: [{ code: "unexpected", field: key }],
        };
      }
    }

    // Prepare submitted values
    const sanitizedRecordInput: Record<string, unknown> = {};

    // 1) Visible fields
    for (const field of visibleFields) {
      const fieldDef = fieldDefMap.get(field.fieldApiName);
      const isEnglishStock =
        field.label === field.fieldApiName || (fieldDef && field.label === fieldDef.label);
      const fieldLabel = isEnglishStock
        ? (STOCK_FIELD_TR_LABELS[field.fieldApiName] ?? field.label)
        : field.label;

      const issue = (code: SubmissionIssueCode) => ({
        code,
        label: field.label,
        ...(fieldDef ? { stockLabel: fieldDef.label } : {}),
      });

      const val = input.data[field.fieldApiName];
      const stringVal = typeof val === "string" ? val.trim() : val;
      const isEmpty = stringVal === undefined || stringVal === null || stringVal === "";

      if (field.required && isEmpty) {
        fail(field.fieldApiName, `${fieldLabel} zorunludur.`, issue("required"));
      } else if (!isEmpty) {
        const read = submittedValue(fieldDef, val, timeZone);
        if ("problem" in read)
          fail(
            field.fieldApiName,
            `${fieldLabel} ${PROBLEM_TEXTS[read.problem]}`,
            issue(read.problem),
          );
        else sanitizedRecordInput[field.fieldApiName] = read.value;
      }
    }

    // 2) Hidden fields: take server defaults, client values ignored
    for (const field of hiddenFields) {
      const { defaultValue } = field;
      if (defaultValue === undefined || defaultValue === null || defaultValue === "") continue;
      // The builder keeps a default as the text of its input; a number there has a decimal point.
      const fieldDef = fieldDefMap.get(field.fieldApiName);
      const numeric = ["integer", "double", "currency"].includes(fieldDef?.dataType ?? "");
      const read = submittedValue(
        fieldDef,
        numeric && typeof defaultValue === "string" ? Number(defaultValue) : defaultValue,
        timeZone,
      );
      sanitizedRecordInput[field.fieldApiName] = "value" in read ? read.value : defaultValue;
    }

    // 3) Lists that follow another list. The record would refuse the pair too, but only after an
    // approval or a confirmed address, when the visitor can no longer correct it.
    const chosen = sanitizedRecordInput as Record<string, FieldValue>;
    const { misfits } = settleDependencies(
      fieldDependencies,
      {
        ...Object.fromEntries(
          fieldDefs.flatMap(({ apiName, defaultValue }) =>
            defaultValue === undefined ? [] : [[apiName, defaultValue]],
          ),
        ),
        ...chosen,
      },
      undefined,
      chosen,
    );
    for (const { child } of misfits) {
      const field = visibleFields.find(({ fieldApiName }) => fieldApiName === child);
      // The form's own default gives way to what the visitor chose.
      if (!field) delete sanitizedRecordInput[child];
      else {
        const stockLabel = fieldDefMap.get(child)?.label;
        fail(child, `${field.label} ${PROBLEM_TEXTS.picklist}`, {
          code: "picklist",
          label: field.label,
          ...(stockLabel === undefined ? {} : { stockLabel }),
        });
      }
    }

    // Return 422 if required fields missing or typed validations failed
    if (Object.keys(fieldErrors).length > 0) {
      await incrementStats("invalid", submissionLocation);
      await tx.insert(dbSchema.webformSubmissions).values({
        organizationId: orgId,
        formId: form.id,
        versionId: activeVersion.id,
        location: submissionLocation,
        outcome: "invalid",
        clientHash,
        payload: null,
      });
      return { outcome: "invalid", errors: fieldErrors, issues };
    }

    // A solved challenge token is single-use. It is consumed only once the input is valid, so a
    // visitor who fixes a validation error can resubmit with the same token; a replay is spam.
    if (
      activeVersion.settings.challenge &&
      tokenRes.payload.challengeHash &&
      !(await consumeRenderToken(tx, orgId, rawToken, tokenRes.payload.issuedAt))
    ) {
      await incrementStats("spam", submissionLocation);
      await tx.insert(dbSchema.webformSubmissions).values({
        organizationId: orgId,
        formId: form.id,
        versionId: activeVersion.id,
        location: submissionLocation,
        outcome: "spam",
        clientHash,
        payload: null,
      });
      return { outcome: "spam", acknowledgement: activeVersion.settings.acknowledgement };
    }

    // Kept with a pending submission, so approving it later loses nothing.
    const attribution = submittedAttribution(activeVersion.settings, input.data);

    // 6. Duplicate check (§3.7)
    // Run unique-field check before create
    const duplicates = duplicateCriteria(form.module, fieldDefs, sanitizedRecordInput);
    const duplicateCount = duplicates
      ? await records
          .count(form.module, {
            viewId: defaultModuleView(form.module),
            filters: duplicates,
          })
          .catch((error) => {
            if (error instanceof NotFoundError) return null;
            throw error;
          })
      : 0;
    if (duplicateCount === null) return { outcome: "unavailable" };

    if (duplicateCount > 0) {
      await incrementStats("duplicatePendingApproval", submissionLocation);
      await tx.insert(dbSchema.webformSubmissions).values({
        organizationId: orgId,
        formId: form.id,
        versionId: activeVersion.id,
        location: submissionLocation,
        outcome: "duplicate_pending_approval",
        clientHash,
        payload: sanitizedRecordInput,
        attribution,
      });
      // Duplicate receives the same acknowledgement
      return {
        outcome: "duplicate_pending_approval",
        acknowledgement: activeVersion.settings.acknowledgement,
      };
    }

    // 7. Approval & Double Opt-In Gate (§3.7)
    if (activeVersion.settings.approval === "all") {
      await incrementStats("pendingApproval", submissionLocation);
      await tx.insert(dbSchema.webformSubmissions).values({
        organizationId: orgId,
        formId: form.id,
        versionId: activeVersion.id,
        location: submissionLocation,
        outcome: "pending_approval",
        clientHash,
        payload: sanitizedRecordInput,
        attribution,
      });
      return {
        outcome: "pending_approval",
        acknowledgement: activeVersion.settings.acknowledgement,
      };
    }

    const email = submittedEmail(fieldDefMap.values(), sanitizedRecordInput);
    if (activeVersion.settings.doubleOptIn) {
      await incrementStats("pendingDoubleOptIn", submissionLocation);
      await tx.insert(dbSchema.webformSubmissions).values({
        organizationId: orgId,
        formId: form.id,
        versionId: activeVersion.id,
        location: submissionLocation,
        outcome: "pending_double_opt_in",
        clientHash,
        payload: sanitizedRecordInput,
        attribution,
      });
      return {
        outcome: "pending_double_opt_in",
        acknowledgement: activeVersion.settings.acknowledgement,
      };
    }

    // 8. Create record via Bounded Principal ActorRef (§3.1, §3.8)
    const { ownerId, assignment, release } = await assignSubmissionOwner(
      tx,
      form,
      activeVersion.settings,
      sanitizedRecordInput as RecordData["fields"],
      input.automation,
    );

    const allVersionFields = new Set<string>([...formFields.map((f) => f.fieldApiName), "Owner"]);

    const actor: ActorRef = {
      kind: "webform",
      createdBy: form.createdBy,
      formId: form.id,
      versionId: activeVersion.id,
      module: form.module,
      allowedFields: allVersionFields,
      formName: form.name,
    };

    const recordService = createFixtureRecordService(ctx, {
      actor,
      ...(input.automation
        ? { writeObserver: input.automation.observer(ctx, form.createdBy, defer) }
        : {}),
      listMemberIds: async () => {
        const rows = await tx
          .select({ userId: dbSchema.memberships.userId })
          .from(dbSchema.memberships)
          .where(eq(dbSchema.memberships.organizationId, orgId));
        return rows.map((r) => r.userId);
      },
    });
    const createPayload = { ...sanitizedRecordInput, Owner: ownerId };

    let createdRecord: RecordData;
    try {
      createdRecord = await recordService.create(
        form.module,
        createPayload,
        assignment && { assignment },
      );
    } catch (err) {
      await release();
      if (err instanceof NotFoundError && !(await availableWebformModule(ctx, form.module)))
        return { outcome: "unavailable" };
      if (err instanceof ConflictError) {
        await incrementStats("duplicatePendingApproval", submissionLocation);
        await tx.insert(dbSchema.webformSubmissions).values({
          organizationId: orgId,
          formId: form.id,
          versionId: activeVersion.id,
          location: submissionLocation,
          outcome: "duplicate_pending_approval",
          clientHash,
          payload: sanitizedRecordInput,
          attribution,
        });
        return {
          outcome: "duplicate_pending_approval",
          acknowledgement: activeVersion.settings.acknowledgement,
        };
      }
      if (
        err instanceof ValidationError ||
        (typeof err === "object" && err !== null && "fieldErrors" in err)
      ) {
        await incrementStats("invalid", submissionLocation);
        await tx.insert(dbSchema.webformSubmissions).values({
          organizationId: orgId,
          formId: form.id,
          versionId: activeVersion.id,
          location: submissionLocation,
          outcome: "invalid",
          clientHash,
          payload: null,
        });
        const { fieldErrors, message, reason } = concealed(err, (name) =>
          allVersionFields.has(name),
        ) as ValidationError;
        if (fieldErrors && Object.keys(fieldErrors).length)
          return { outcome: "invalid", errors: fieldErrors };
        return {
          outcome: "invalid",
          errors: { form: [message || "Doğrulama başarısız."] },
          // A validation rule has words of its own.
          ...(reason === "rule" ? {} : { issues: [{ code: "unseen", field: "form" }] }),
        };
      }
      if (
        err instanceof Error &&
        (err.name === "ValidationError" || err.message.toLowerCase().includes("validation"))
      ) {
        await incrementStats("invalid", submissionLocation);
        await tx.insert(dbSchema.webformSubmissions).values({
          organizationId: orgId,
          formId: form.id,
          versionId: activeVersion.id,
          location: submissionLocation,
          outcome: "invalid",
          clientHash,
          payload: null,
        });
        return {
          outcome: "invalid",
          errors: { form: [err.message] },
        };
      }
      throw err;
    }

    // Write webform_submissions + webform_daily_stats
    await incrementStats("accepted", submissionLocation);
    const [submissionRow] = await tx
      .insert(dbSchema.webformSubmissions)
      .values({
        organizationId: orgId,
        formId: form.id,
        versionId: activeVersion.id,
        location: submissionLocation,
        outcome: "accepted",
        recordModule: form.module,
        recordId: createdRecord.id,
        payload: null,
        clientHash,
        notificationState: "none",
      })
      .returning();

    if (!submissionRow) {
      throw new Error("Failed to insert submission record");
    }

    await finishAcceptedSubmission(tx, {
      form,
      settings: activeVersion.settings,
      submissionId: submissionRow.id,
      ownerId: recordOwner(createdRecord) ?? ownerId,
      record: createdRecord,
      email,
      attribution,
      now,
      queue: input.queue,
      automation: input.automation,
    });

    return {
      outcome: "accepted",
      recordId: createdRecord.id,
      acknowledgement: activeVersion.settings.acknowledgement,
    };
  });
}
