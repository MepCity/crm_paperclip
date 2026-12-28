import { schema as dbSchema } from "@crm/db";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { AccessSnapshot } from "../access";
import { keptRecords } from "../access/context";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { zonedDay } from "../format";
import type { JobQueue } from "../jobs/types";
import { coveringMasks, withMasks } from "../masking/access";
import { createRecordAccessChecker, type RecordAccessChecker } from "../records/access-policy";
import type { FieldValue, RecordInput, RecordService } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { bundleOf } from "../records/fixture/made/store";
import { concealed } from "../records/fixture/unseen-errors";
import { getOrganizationTimeZone, userNameMap, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  assignSubmissionOwner,
  finishAcceptedSubmission,
  recordOwner,
  resolveSubmissionOwner,
  type SubmissionAttribution,
  submittedEmail,
  withDeferredAutomation,
} from "./accept-submission";
import { defaultModuleView, duplicateCriteria } from "./duplicate-match";
import { mapForm, mapVersion, type WebformAutomation } from "./ingestion";
import { assertAvailableWebformModule, availableWebformModule } from "./modules";
import type { Webform, WebformModule, WebformVersion } from "./types";

const table = dbSchema.webformSubmissions;

/** Outcomes that keep the submission until a member decides (ADR 0019 §3.7). */
export const WAITING_OUTCOMES = [
  "duplicate_pending_approval",
  "pending_approval",
  "pending_double_opt_in",
] as const;
export type SubmissionReason = (typeof WAITING_OUTCOMES)[number];
export type SubmissionDecision = "approved" | "merged" | "rejected";

export const waitingSubmission = and(isNull(table.decision), isNotNull(table.payload));

const COUNTER = {
  duplicate_pending_approval: "duplicatePendingApproval",
  pending_approval: "pendingApproval",
  pending_double_opt_in: "pendingDoubleOptIn",
} as const satisfies Record<SubmissionReason, string>;

export interface SubmissionSummary {
  id: string;
  formId: string;
  formName: string;
  module: WebformModule;
  /** What the submission would be called as a record; empty when that field is hidden. */
  name: string;
  email: string | null;
  reason: SubmissionReason;
  createdAt: string;
  canDecide: boolean;
  decision: SubmissionDecision | null;
  decidedBy: string | null;
  decidedAt: string | null;
  recordId: string | null;
}
export interface SubmissionField {
  apiName: string;
  label: string;
  value: FieldValue;
  /** False when the member may see the field but not change it on an existing record. */
  editable: boolean;
}
export interface SubmissionMatch {
  id: string;
  name: string;
  /** Current values of the submitted fields. */
  fields: Readonly<Record<string, FieldValue>>;
}
export interface SubmissionReview extends SubmissionSummary {
  fields: readonly SubmissionField[];
  /** Submitted fields the member's profile hides; approving still stores them. */
  hiddenFieldCount: number;
  matches: readonly SubmissionMatch[];
  canCreate: boolean;
}
export interface SubmissionQuery {
  module?: string;
  formId?: string;
  state?: "waiting" | "decided";
  /** Unique submissions, or those held as a duplicate of an existing record (DAVRANISLAR §13). */
  kind?: "unique" | "duplicate";
  /** Only submissions whose record would belong to this user. */
  ownerId?: string;
  page?: number;
  perPage?: number;
  /** A list notice may outlive a module being hidden or deleted. */
  notice?: boolean;
}
export interface SubmissionPage {
  submissions: readonly SubmissionSummary[];
  total: number;
  page: number;
  perPage: number;
}
export type SubmissionDecisionInput =
  | { action: "approve" }
  | { action: "merge"; recordId: string; fields: readonly string[] }
  | { action: "reject" };

export interface SubmissionReviewDependencies {
  access: (ctx: OrgContext) => Promise<AccessSnapshot>;
  /** Records as the deciding member sees and changes them. */
  records: (ctx: OrgContext) => RecordService;
  queue?: JobQueue;
  /** Owner assignment and rules for approved records, as when a submission is accepted at once. */
  automation?: WebformAutomation;
}

interface Row {
  submission: typeof table.$inferSelect;
  form: Webform;
  version: WebformVersion;
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const payloadOf = (row: Row) => (row.submission.payload ?? {}) as Record<string, FieldValue>;
/** Every field of the module with those the organization added; the caller hides the unreadable. */
const fieldsOf = async (ctx: OrgContext, module: WebformModule) =>
  (await createFixtureRecordService(ctx).getModule(module)).fields;
const text = (value: FieldValue | undefined) => (typeof value === "string" ? value : "");

export function createSubmissionReviewService(deps: SubmissionReviewDependencies) {
  const load = async (tx: Transaction, ctx: OrgContext, where: Parameters<typeof and>[0]) => {
    const rows = await tx
      .select({
        submission: table,
        form: dbSchema.webforms,
        version: dbSchema.webformVersions,
      })
      .from(table)
      .innerJoin(
        dbSchema.webforms,
        and(
          eq(dbSchema.webforms.organizationId, table.organizationId),
          eq(dbSchema.webforms.id, table.formId),
        ),
      )
      .innerJoin(
        dbSchema.webformVersions,
        and(
          eq(dbSchema.webformVersions.organizationId, table.organizationId),
          eq(dbSchema.webformVersions.id, table.versionId),
        ),
      )
      .where(and(eq(table.organizationId, ctx.orgId), where))
      .orderBy(desc(table.createdAt), desc(table.id));
    return rows.map(
      ({ submission, form, version }): Row => ({
        submission,
        form: mapForm(form),
        version: mapVersion(version),
      }),
    );
  };
  const checkerOf = async (ctx: OrgContext) => createRecordAccessChecker(await deps.access(ctx));

  /**
   * A submission is not a record yet, so it is judged as the record it would become: its owner
   * decides who sees it. Members who manage web forms see the submissions of modules they can view.
   */
  const rights = async (
    tx: Transaction,
    access: RecordAccessChecker,
    { form, version }: Row,
    owners: Map<string, string>,
  ) => {
    const { module } = form;
    if (!access.canView(module)) return { visible: false, canDecide: false, owner: "" };
    const owner =
      owners.get(version.id) ?? (await resolveSubmissionOwner(tx, form, version.settings));
    owners.set(version.id, owner);
    const level = access.level(module, { Owner: owner });
    const manager = access.admin("manageWebforms");
    return {
      owner,
      visible: manager || level !== "none",
      canDecide:
        (manager || level === "read_write" || level === "read_write_delete") &&
        (access.can(module, "create") || access.can(module, "edit")),
    };
  };

  const summary = (row: Row, access: RecordAccessChecker, canDecide: boolean, names: Names) => {
    const { submission, form } = row;
    const hidden = access.hiddenFields(form.module);
    const values = Object.fromEntries(
      Object.entries(payloadOf(row)).filter(([name]) => !hidden.has(name)),
    );
    const title = bundleOf(form.module)?.displayNameField ?? "";
    return {
      id: submission.id,
      formId: form.id,
      formName: form.name,
      module: form.module,
      name:
        title === "Full_Name"
          ? [text(values.First_Name), text(values.Last_Name)].filter(Boolean).join(" ")
          : text(values[title]),
      email: text(values.Email) || null,
      reason: submission.outcome as SubmissionReason,
      createdAt: submission.createdAt.toISOString(),
      canDecide: canDecide && !submission.decision,
      decision: submission.decision,
      decidedBy: submission.decidedBy
        ? (names.get(submission.decidedBy) ?? submission.decidedBy)
        : null,
      decidedAt: submission.decidedAt?.toISOString() ?? null,
      recordId: submission.recordId,
    } satisfies SubmissionSummary;
  };

  const visibleRows = async (ctx: OrgContext, query: SubmissionQuery) => {
    const access = await checkerOf(ctx);
    const kept = new Set((await keptRecords(ctx)).map(({ id }) => id));
    const { module, formId, state = "waiting" } = query;
    if (module !== undefined) {
      if (!query.notice) await assertAvailableWebformModule(ctx, module);
      else if (!(await availableWebformModule(ctx, module))) return { access, rows: [] };
    }
    if (formId !== undefined && !UUID.test(formId)) throw new NotFoundError("Webform not found.");
    return withOrg(ctx, async (tx) => {
      const rows = await load(
        tx,
        ctx,
        and(
          state === "waiting" ? waitingSubmission : isNotNull(table.decision),
          module ? eq(dbSchema.webforms.module, module) : undefined,
          formId ? eq(table.formId, formId) : undefined,
        ),
      );
      const owners = new Map<string, string>();
      const result: { row: Row; canDecide: boolean }[] = [];
      for (const row of rows) {
        const { visible, canDecide, owner } = await rights(tx, access, row, owners);
        if (!visible || kept.has(row.submission.recordId ?? "")) continue;
        if (query.ownerId !== undefined && owner !== query.ownerId) continue;
        const duplicate = row.submission.outcome === "duplicate_pending_approval";
        if (query.kind !== undefined && duplicate !== (query.kind === "duplicate")) continue;
        result.push({ row, canDecide });
      }
      return { access, rows: result };
    });
  };

  const matchesOf = async (ctx: OrgContext, access: RecordAccessChecker, row: Row) => {
    const { module } = row.form;
    const payload = payloadOf(row);
    const filters = duplicateCriteria(
      module,
      await fieldsOf(ctx, module),
      payload,
      access.hiddenFields(module),
    );
    if (!filters) return [];
    const { records } = await deps.records(ctx).list(module, {
      viewId: defaultModuleView(module),
      page: 1,
      perPage: 20,
      filters,
    });
    const title = bundleOf(module)?.displayNameField ?? "id";
    const masks = coveringMasks(await deps.access(ctx), module, true);
    const shown = records.map((record) => ({ ...record, fields: withMasks(record.fields, masks) }));
    return shown.map(
      (record): SubmissionMatch => ({
        id: record.id,
        name: text(record.fields[title]) || record.id,
        fields: Object.fromEntries(
          Object.keys(payload)
            .filter((name) => Object.hasOwn(record.fields, name))
            .map((name) => [name, record.fields[name] ?? null]),
        ),
      }),
    );
  };

  return {
    async list(ctx: OrgContext, query: SubmissionQuery = {}): Promise<SubmissionPage> {
      const { page = 1, perPage = 20 } = query;
      if (
        !Number.isSafeInteger(page) ||
        page < 1 ||
        !Number.isSafeInteger(perPage) ||
        perPage < 1 ||
        perPage > 100
      )
        throw new ValidationError({ page: ["Choose positive integer paging values."] });
      const { access, rows } = await visibleRows(ctx, query);
      if (query.state === "decided")
        rows.sort(
          (a, b) =>
            (b.row.submission.decidedAt?.getTime() ?? 0) -
            (a.row.submission.decidedAt?.getTime() ?? 0),
        );
      const names = query.state === "decided" ? await userNameMap(ctx) : new Map<string, string>();
      return {
        submissions: rows
          .slice((page - 1) * perPage, page * perPage)
          .map(({ row, canDecide }) => summary(row, access, canDecide, names)),
        total: rows.length,
        page,
        perPage,
      };
    },

    /** How many submissions the member can see waiting. */
    async count(ctx: OrgContext, query: Pick<SubmissionQuery, "module" | "formId"> = {}) {
      return (await visibleRows(ctx, query)).rows.length;
    },

    async get(ctx: OrgContext, id: string): Promise<SubmissionReview> {
      const access = await checkerOf(ctx);
      const kept = await keptRecords(ctx);
      const names = await userNameMap(ctx);
      const found = await withOrg(ctx, async (tx) => {
        const row = UUID.test(id) ? (await load(tx, ctx, eq(table.id, id)))[0] : undefined;
        if (!row || !WAITING_OUTCOMES.includes(row.submission.outcome as SubmissionReason))
          return undefined;
        if (kept.some((record) => record.id === row.submission.recordId)) return undefined;
        return { row, ...(await rights(tx, access, row, new Map())) };
      });
      if (!found?.visible) throw new NotFoundError("Submission not found.");
      const { row, canDecide } = found;
      const { module } = row.form;
      const hidden = access.hiddenFields(module);
      const readOnly = access.readOnlyFields(module);
      const available = await availableWebformModule(ctx, module);
      const definitions = new Map(
        (available ? await fieldsOf(ctx, module) : []).map((field) => [field.apiName, field]),
      );
      // Stored JSON has no field order; the form does.
      const order = row.version.fields.map((field) => field.fieldApiName);
      const submitted = Object.entries(payloadOf(row)).sort(
        ([a], [b]) => order.indexOf(a) - order.indexOf(b),
      );
      const waiting = !row.submission.decision;
      return {
        ...summary(row, access, canDecide, names),
        fields: submitted
          .filter(([name]) => !hidden.has(name))
          .map(([apiName, value]) => ({
            apiName,
            label: definitions.get(apiName)?.label ?? apiName,
            value,
            editable: !readOnly.has(apiName) && definitions.get(apiName)?.readOnly !== true,
          })),
        hiddenFieldCount: submitted.filter(([name]) => hidden.has(name)).length,
        matches: waiting && available ? await matchesOf(ctx, access, row) : [],
        canCreate: canDecide && waiting && available && access.can(module, "create"),
      };
    },

    /**
     * Decides a waiting submission once. The row stays locked while the record is written, so of
     * two members deciding together the second one is told that it is done. The payload leaves
     * only with a stored decision: a failure or a crash in between keeps the submission waiting,
     * and repeating it finds the record it already created.
     */
    async decide(
      ctx: OrgContext,
      id: string,
      input: SubmissionDecisionInput,
    ): Promise<{ decision: SubmissionDecision; module: WebformModule; recordId: string | null }> {
      const access = await checkerOf(ctx);
      const names = await userNameMap(ctx);
      const timeZone = await getOrganizationTimeZone(ctx.orgId);
      return withDeferredAutomation((defer) =>
        withOrg(ctx, async (tx) => {
          if (!UUID.test(id)) throw new NotFoundError("Submission not found.");
          await tx.execute(
            sql`select 1 from webform_submissions where organization_id = ${ctx.orgId} and id = ${id} for update`,
          );
          const [row] = await load(tx, ctx, eq(table.id, id));
          const right = row && (await rights(tx, access, row, new Map()));
          if (!row || !right?.visible) throw new NotFoundError("Submission not found.");
          const { submission, form, version } = row;
          const reason = submission.outcome as SubmissionReason;
          if (submission.decision)
            throw new ConflictError(
              `${names.get(submission.decidedBy ?? "") ?? "Another user"} has already ${submission.decision} this submission.`,
            );
          if (!submission.payload || !WAITING_OUTCOMES.includes(reason))
            throw new NotFoundError("Submission not found.");
          if (!right.canDecide) throw new ForbiddenError(undefined, "permission_denied");

          const now = new Date();
          const payload = payloadOf(row);
          const webformSubmission = { formName: form.name };
          let decision: SubmissionDecision = "rejected";
          let recordId: string | null = null;
          if (input.action !== "reject") await assertAvailableWebformModule(ctx, form.module);
          if (input.action === "approve") {
            if (!access.can(form.module, "create"))
              throw new ForbiddenError(undefined, "permission_denied");
            // The member approves what the visitor sent, including fields hidden from the member.
            const { ownerId, assignment, release } = await assignSubmissionOwner(
              tx,
              form,
              version.settings,
              payload,
              deps.automation,
            );
            const record = await createFixtureRecordService(ctx, {
              system: true,
              source: "webform",
              ...(deps.automation
                ? { writeObserver: deps.automation.observer(ctx, form.createdBy, defer) }
                : {}),
              listMemberIds: async () =>
                (
                  await tx
                    .select({ userId: dbSchema.memberships.userId })
                    .from(dbSchema.memberships)
                    .where(eq(dbSchema.memberships.organizationId, ctx.orgId))
                ).map((member) => member.userId),
            })
              .create(
                form.module,
                { ...payload, Owner: ownerId },
                {
                  idempotencyKey: `webform-submission:${id}`,
                  webformSubmission,
                  ...(assignment ? { assignment } : {}),
                },
              )
              .catch(async (error) => {
                await release();
                const hidden = access.absentFields(form.module);
                throw concealed(error, (name) => !hidden.has(name));
              });
            await finishAcceptedSubmission(tx, {
              form,
              settings: version.settings,
              submissionId: id,
              ownerId: recordOwner(record) ?? ownerId,
              record,
              email: submittedEmail(await fieldsOf(ctx, form.module), payload),
              attribution: submission.attribution as SubmissionAttribution | null,
              now,
              queue: deps.queue,
              automation: deps.automation,
            });
            decision = "approved";
            recordId = record.id;
          } else if (input.action === "merge") {
            const unknown = input.fields.filter(
              (name) => !Object.hasOwn(payload, name) || access.hiddenFields(form.module).has(name),
            );
            if (unknown.length)
              throw new ValidationError({ fields: ["Choose fields of this submission."] });
            const values: RecordInput = Object.fromEntries(
              input.fields.map((name) => [name, payload[name] ?? null]),
            );
            await deps
              .records(ctx)
              .update(form.module, input.recordId, values, { webformSubmission });
            decision = "merged";
            recordId = input.recordId;
          }

          await tx
            .update(table)
            .set({
              decision,
              decidedBy: ctx.userId,
              decidedAt: now,
              payload: null,
              attribution: null,
              ...(recordId ? { recordModule: form.module, recordId } : {}),
            })
            .where(and(eq(table.organizationId, ctx.orgId), eq(table.id, id)));
          // The form's figures follow the decision: it no longer waits.
          const waited = COUNTER[reason];
          const became = recordId ? "accepted" : "invalid";
          await tx
            .update(dbSchema.webformDailyStats)
            .set({
              [waited]: sql`greatest(${dbSchema.webformDailyStats[waited]} - 1, 0)`,
              [became]: sql`${dbSchema.webformDailyStats[became]} + 1`,
            })
            .where(
              and(
                eq(dbSchema.webformDailyStats.organizationId, ctx.orgId),
                eq(dbSchema.webformDailyStats.formId, form.id),
                eq(dbSchema.webformDailyStats.day, zonedDay(submission.createdAt, timeZone)),
                eq(dbSchema.webformDailyStats.location, submission.location),
              ),
            );
          return { decision, module: form.module, recordId };
        }),
      );
    },
  };
}
type Names = ReadonlyMap<string, string>;
export type SubmissionReviewService = ReturnType<typeof createSubmissionReviewService>;
