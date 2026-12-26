import { randomBytes } from "node:crypto";
import { schema } from "@crm/db";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { ConflictError, errorText, isAppError, NotFoundError, ValidationError } from "../errors";
import { isRecordDay, startOfZonedDay, zonedDay } from "../format";
import { getNotificationService } from "../notifications";
import { assertNotSandbox, getOrganizationTimeZone, isSandbox, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  AB_GRACE_MS,
  type AbCounts,
  type AbDesign,
  type AbEnding,
  type AbStatus,
  type AbTestSummary,
  type AbTestView,
  type AbVariantView,
  abChanges,
  abEnd,
  abFixedField,
  abLeader,
  abRates,
  type SaveAbTest,
} from "./ab-model";
import { visitorMark } from "./ab-visitors";
import { assertAvailableWebformModule, assertWebformSetup, canSetUpWebforms } from "./modules";
import { getEligibleFieldsForModule } from "./service";
import type { RenderTokenPayload } from "./tokens";
import type { WebformField, WebformSettings, WebformStyle } from "./types";
import { validateForPublish } from "./validation";

const tests = schema.webformAbTests;
const variants = schema.webformAbVariants;
const visitors = schema.webformAbVisitors;
const forms = schema.webforms;
const versions = schema.webformVersions;
type TestRow = typeof tests.$inferSelect;
type VariantRow = typeof variants.$inferSelect;
type FormRow = typeof forms.$inferSelect;
type VersionRow = typeof versions.$inferSelect;

const OPEN: AbStatus[] = ["scheduled", "running", "paused"];
const publicContext = (orgId: string): OrgContext => ({
  orgId,
  orgSlug: "public",
  orgName: "Public",
  userId: "00000000-0000-0000-0000-000000000000",
  role: "member",
});

const refuse = (key: string, text: string, values?: Record<string, string | number>): never => {
  throw new ConflictError(errorText(key, text, values));
};
const invalid = (key: string, text: string, values?: Record<string, string | number>): never => {
  const message = errorText(key, text, values);
  throw new ValidationError({ test: [message] }, message);
};

const settingsOf = (row: VersionRow) => row.settings as WebformSettings;
const designOf = (row: VersionRow): AbDesign => ({
  fields: row.fields as WebformField[],
  buttonLabel: settingsOf(row).buttonLabel,
  style: settingsOf(row).style ?? {},
});
const variantDesign = (row: VariantRow): AbDesign => ({
  fields: row.fields as WebformField[],
  buttonLabel: row.buttonLabel,
  style: row.style as WebformStyle,
});

const testKey = (orgId: string, id: string) =>
  and(eq(tests.organizationId, orgId), eq(tests.id, id));

/** Every change locks the form before the test, so two of them never wait for each other. */
async function lock(
  tx: Transaction,
  orgId: string,
  id: string,
): Promise<{ form: FormRow; test: TestRow }> {
  const [found] = await tx.select({ formId: tests.formId }).from(tests).where(testKey(orgId, id));
  if (!found) throw new NotFoundError();
  const [form] = await tx
    .select()
    .from(forms)
    .where(and(eq(forms.organizationId, orgId), eq(forms.id, found.formId)))
    .for("update");
  const [test] = await tx.select().from(tests).where(testKey(orgId, id)).for("update");
  if (!form || !test) throw new NotFoundError();
  return { form, test };
}

async function change(
  tx: Transaction,
  test: TestRow,
  set: Partial<typeof tests.$inferInsert>,
): Promise<TestRow> {
  const [row] = await tx
    .update(tests)
    .set(set)
    .where(testKey(test.organizationId, test.id))
    .returning();
  if (!row) throw new NotFoundError();
  return row;
}

const variantsOf = (tx: Transaction, test: Pick<TestRow, "organizationId" | "id">) =>
  tx
    .select()
    .from(variants)
    .where(and(eq(variants.organizationId, test.organizationId), eq(variants.testId, test.id)))
    .orderBy(asc(variants.position));

async function publishedVersion(tx: Transaction, form: FormRow): Promise<VersionRow | undefined> {
  if (!form.publishedVersionId) return undefined;
  const [row] = await tx
    .select()
    .from(versions)
    .where(
      and(
        eq(versions.organizationId, form.organizationId),
        eq(versions.id, form.publishedVersionId),
      ),
    );
  return row;
}

async function addVersion(
  tx: Transaction,
  form: FormRow,
  input: Pick<typeof versions.$inferInsert, "state" | "fields" | "publishedAt" | "publishedBy"> & {
    settings: WebformSettings;
  },
): Promise<string> {
  const [row] = await tx
    .insert(versions)
    .values({
      organizationId: form.organizationId,
      formId: form.id,
      number: await nextVersionNumber(tx, form.organizationId, form.id),
      ...input,
    })
    .returning({ id: versions.id });
  if (!row) throw new Error("The version was not stored");
  return row.id;
}

/** Drafts, published forms and variants of tests share one row of numbers. */
export async function nextVersionNumber(
  tx: Transaction,
  orgId: string,
  formId: string,
): Promise<number> {
  const [row] = await tx
    .select({ last: sql<number>`coalesce(max(${versions.number}), 0)`.mapWith(Number) })
    .from(versions)
    .where(and(eq(versions.organizationId, orgId), eq(versions.formId, formId)));
  return (row?.last ?? 0) + 1;
}

/** Only the look and the questions are the variant's; every other setting is that of the form. */
const withDesign = (settings: WebformSettings, design: AbDesign): WebformSettings => ({
  ...settings,
  buttonLabel: design.buttonLabel,
  style: design.style,
});

/** Throws what stands in the way of showing these variants instead of the published form. */
async function checkDesigns(
  tx: Transaction,
  form: FormRow,
  published: VersionRow,
  designs: readonly (AbDesign & { name: string })[],
): Promise<void> {
  const eligible = await getEligibleFieldsForModule(
    publicContext(form.organizationId),
    form.module,
    true,
  );
  const known = new Map(eligible.map((field) => [field.apiName, field]));
  const locations = await tx
    .select()
    .from(schema.webformLocations)
    .where(
      and(
        eq(schema.webformLocations.organizationId, form.organizationId),
        eq(schema.webformLocations.formId, form.id),
      ),
    );
  const original = designOf(published);
  // A field that was deleted is not asked for any more, in the form or in a variant.
  const fixed = original.fields.filter(
    (field) =>
      known.has(field.fieldApiName) && abFixedField(field, known.get(field.fieldApiName)?.dataType),
  );
  for (const { name, ...design } of designs) {
    const names = design.fields.map((field) => field.fieldApiName);
    const unknown = design.fields.find(
      (field) =>
        !known.has(field.fieldApiName) &&
        !original.fields.some((one) => one.fieldApiName === field.fieldApiName),
    );
    if (unknown || new Set(names).size !== names.length)
      invalid("abVariantField", `“${name}” has a field that this form cannot have.`, { name });
    for (const field of fixed) {
      const kept = design.fields.find((one) => one.fieldApiName === field.fieldApiName);
      if (
        !kept ||
        kept.required !== field.required ||
        kept.hidden !== field.hidden ||
        String(kept.defaultValue ?? "") !== String(field.defaultValue ?? "") ||
        // What a visitor agrees to is worded the same in every version.
        (!field.hidden &&
          (kept.label !== field.label || (kept.helpText ?? "") !== (field.helpText ?? "")))
      )
        invalid(
          "abVariantFixed",
          `“${name}” has to keep the hidden fields and the consent boxes of the form.`,
          { name },
        );
    }
    const hidden = design.fields.filter((field) => field.hidden);
    if (hidden.some((field) => !fixed.some((one) => one.fieldApiName === field.fieldApiName)))
      invalid(
        "abVariantFixed",
        `“${name}” has to keep the hidden fields and the consent boxes of the form.`,
        { name },
      );
    try {
      validateForPublish({
        fields: design.fields,
        settings: withDesign(settingsOf(published), design),
        locations,
        eligibleFields: eligible,
      });
    } catch (error) {
      if (!isAppError(error)) throw error;
      invalid(
        "abVariantIncomplete",
        `“${name}” lacks a mandatory field of the module, or the form itself cannot be published as it is.`,
        { name },
      );
    }
  }
}

/** Everything that has to be right before visitors see the variants. */
async function readyVersion(
  tx: Transaction,
  form: FormRow,
  rows: readonly VariantRow[],
): Promise<VersionRow> {
  const published = await publishedVersion(tx, form);
  if (!published || form.status !== "active")
    return refuse("abFormInactive", "The form has to be published and active.");
  const own = rows.filter((row) => row.position > 0);
  if (!own.length) invalid("abNoVariant", "Add at least one variant.");
  if (rows.reduce((sum, row) => sum + row.share, 0) !== 100 || rows.some((row) => row.share < 1))
    invalid("abShares", "Every version needs a share of the visitors, together 100%.");
  const original = designOf(published);
  const same = own.find((row) => !abChanges(original, variantDesign(row)).length);
  if (same)
    invalid("abVariantSame", `“${same.name}” is the same as the original.`, { name: same.name });
  await checkDesigns(
    tx,
    form,
    published,
    own.map((row) => ({ ...variantDesign(row), name: row.name })),
  );
  return published;
}

function checkedEnd(test: Pick<TestRow, "ending">, start: Date, timeZone: string): Date {
  const { at, problem } = abEnd(test.ending as AbEnding, start, timeZone);
  if (problem === "past") invalid("abEndPast", "The test would end before it starts.");
  if (problem === "tooLong") invalid("abTooLong", "A test runs for three months at most.");
  return at;
}

async function begin(
  tx: Transaction,
  form: FormRow,
  test: TestRow,
  now: Date,
  timeZone: string,
): Promise<TestRow> {
  const endAt = checkedEnd(test, now, timeZone);
  const rows = await variantsOf(tx, test);
  const published = await readyVersion(tx, form, rows);
  for (const row of rows) {
    const design = variantDesign(row);
    const versionId =
      row.position === 0
        ? published.id
        : await addVersion(tx, form, {
            state: "variant",
            fields: design.fields,
            settings: withDesign(settingsOf(published), design),
          });
    await tx
      .update(variants)
      .set({ versionId, ...(row.position === 0 ? { ...designOf(published) } : {}) })
      .where(and(eq(variants.organizationId, test.organizationId), eq(variants.id, row.id)));
  }
  return change(tx, test, { status: "running", startedAt: now, endAt, problem: null });
}

const NO_COUNTS: AbCounts = { visitors: 0, started: 0, submissions: 0, complete: 0, filled: {} };

/** The numbers of a test whose visitors are still marked. */
async function liveCounts(
  tx: Transaction,
  orgId: string,
  ids: readonly string[],
): Promise<Map<string, AbCounts>> {
  if (!ids.length) return new Map();
  const count = (what: ReturnType<typeof sql>) =>
    sql<number>`count(*) filter (where ${what})`.mapWith(Number);
  const scope = and(eq(visitors.organizationId, orgId), inArray(visitors.testId, [...ids]));
  const rows = await tx
    .select({
      variantId: visitors.variantId,
      visitors: sql<number>`count(*)`.mapWith(Number),
      started: count(sql`${visitors.started}`),
      submissions: count(sql`${visitors.submitted}`),
      complete: count(sql`${visitors.complete}`),
    })
    .from(visitors)
    .where(scope)
    .groupBy(visitors.variantId);
  const fields = await tx.execute<{ variant_id: string; field: string; count: string }>(sql`
    SELECT v.variant_id, f.field, count(*) AS count
    FROM webform_ab_visitors v, jsonb_array_elements_text(v.filled) f(field)
    WHERE v.organization_id = ${orgId} AND v.test_id IN ${[...ids]} GROUP BY 1, 2`);
  return new Map(
    rows.map(({ variantId, ...counts }) => [
      variantId,
      {
        ...counts,
        filled: Object.fromEntries(
          fields.rows
            .filter((row) => row.variant_id === variantId)
            .map((row) => [row.field, Number(row.count)]),
        ),
      },
    ]),
  );
}

const isMember = async (tx: Transaction, orgId: string, userId: string | null) =>
  Boolean(
    userId &&
      (
        await tx
          .select({ id: schema.memberships.userId })
          .from(schema.memberships)
          .where(
            and(
              eq(schema.memberships.organizationId, orgId),
              eq(schema.memberships.userId, userId),
            ),
          )
      ).length,
  );

/** Puts one version of a finished test on the form. */
async function launch(
  tx: Transaction,
  form: FormRow,
  test: TestRow,
  variant: VariantRow,
  userId: string | null,
  now: Date,
): Promise<TestRow> {
  await assertAvailableWebformModule(publicContext(form.organizationId), form.module);
  // Another test may have begun since this one ended.
  await assertNoAbTestRuns(tx, form.organizationId, form.id);
  const published = await publishedVersion(tx, form);
  if (!published) return refuse("abFormInactive", "The form has to be published and active.");
  // The original is what the form shows already, unless it was published again since.
  if (published.id !== variant.versionId) {
    const design = variantDesign(variant);
    await checkDesigns(tx, form, published, [{ ...design, name: variant.name }]);
    await tx
      .update(versions)
      .set({ state: "superseded" })
      .where(and(eq(versions.organizationId, form.organizationId), eq(versions.id, published.id)));
    const by = (await isMember(tx, form.organizationId, userId)) ? userId : null;
    const versionId = await addVersion(tx, form, {
      state: "published",
      fields: design.fields,
      // The settings of today: a limit that was tightened since the test stays.
      settings: withDesign(settingsOf(published), design),
      publishedAt: now,
      publishedBy: by,
    });
    await tx
      .update(forms)
      .set({ publishedVersionId: versionId, updatedAt: now, ...(by ? { updatedBy: by } : {}) })
      .where(and(eq(forms.organizationId, form.organizationId), eq(forms.id, form.id)));
  }
  return change(tx, test, {
    status: "launched",
    launchedId: variant.id,
    launchedAt: now,
    problem: null,
  });
}

/** Freezes the numbers, forgets the visitors, names the winner and publishes it when asked to. */
async function decide(tx: Transaction, form: FormRow, test: TestRow, now: Date): Promise<TestRow> {
  const orgId = test.organizationId;
  const counts = await liveCounts(tx, orgId, [test.id]);
  const rows: VariantRow[] = [];
  for (const row of await variantsOf(tx, test)) {
    const final = counts.get(row.id) ?? NO_COUNTS;
    await tx
      .update(variants)
      .set(final)
      .where(and(eq(variants.organizationId, orgId), eq(variants.id, row.id)));
    rows.push({ ...row, ...final });
  }
  await tx
    .delete(visitors)
    .where(and(eq(visitors.organizationId, orgId), eq(visitors.testId, test.id)));
  const winner = abLeader(rows as (VariantRow & AbCounts)[]);
  let decided = await change(tx, test, { decidedAt: now, winnerId: winner?.id ?? null });
  if (!winner) return decided;
  if (test.autoLaunch) {
    if (winner.submissions * 100 < (test.minConversion ?? 0) * winner.visitors)
      decided = await change(tx, decided, { problem: "below_minimum" });
    // Somebody published the form after the end; only a person may replace that.
    else if (form.publishedVersionId !== rows.find((row) => row.position === 0)?.versionId)
      decided = await change(tx, decided, { problem: "launch" });
    else
      try {
        decided = await tx.transaction((nested) =>
          launch(nested, form, decided, winner, test.startedBy, now),
        );
      } catch (error) {
        if (!isAppError(error)) throw error;
        decided = await change(tx, decided, { problem: "launch" });
      }
  }
  if (test.notify && test.startedBy)
    await getNotificationService().notify(tx, orgId, {
      recipients: [test.startedBy],
      kind: "webform_ab_test",
      subject: { testId: test.id, title: test.name },
      actorUserId: null,
    });
  return decided;
}

/**
 * Takes the steps whose time has come. The clock is read here and nowhere else, under the lock of
 * the form, so a server that was down at the end or a second one changes nothing twice.
 */
async function settle(
  tx: Transaction,
  form: FormRow,
  test: TestRow,
  now: Date,
  timeZone: string,
): Promise<TestRow> {
  let current = test;
  if (current.status === "scheduled" && current.startAt && current.startAt <= now) {
    const ending = current.ending as AbEnding;
    const draft = { status: "draft", startAt: null, startedBy: null };
    if (abEnd(ending, now, timeZone).problem === "past")
      return change(tx, current, { ...draft, problem: "missed" });
    // A form that is switched off for now: the test waits for it.
    if (form.status !== "active") return current;
    const waiting = current;
    try {
      current = await tx.transaction((nested) => begin(nested, form, waiting, now, timeZone));
    } catch (error) {
      if (!isAppError(error)) throw error;
      return change(tx, current, { ...draft, problem: "start" });
    }
  }
  if (
    (current.status === "running" || current.status === "paused") &&
    current.endAt &&
    current.endAt <= now
  )
    current = await change(tx, current, {
      status: "completed",
      endedAt: current.endAt,
      endReason: "time",
    });
  if (
    current.status === "completed" &&
    !current.decidedAt &&
    current.endedAt &&
    current.endedAt.getTime() + AB_GRACE_MS <= now.getTime()
  )
    current = await decide(tx, form, current, now);
  return current;
}

const isDue = (test: TestRow, now: Date) =>
  (test.status === "scheduled" && test.startAt !== null && test.startAt <= now) ||
  ((test.status === "running" || test.status === "paused") &&
    test.endAt !== null &&
    test.endAt <= now) ||
  (test.status === "completed" &&
    !test.decidedAt &&
    test.endedAt !== null &&
    test.endedAt.getTime() + AB_GRACE_MS <= now.getTime());

const unfinished = or(
  inArray(tests.status, OPEN),
  and(eq(tests.status, "completed"), isNull(tests.decidedAt)),
);

async function settleDue(orgId: string, now: Date, formId?: string): Promise<void> {
  const ctx = publicContext(orgId);
  const due = await withOrg(ctx, async (tx) =>
    (
      await tx
        .select()
        .from(tests)
        .where(
          and(
            eq(tests.organizationId, orgId),
            unfinished,
            formId ? eq(tests.formId, formId) : undefined,
          ),
        )
        .orderBy(asc(tests.createdAt))
    ).filter((test) => isDue(test, now)),
  );
  if (!due.length) return;
  const timeZone = await getOrganizationTimeZone(orgId);
  for (const { id } of due)
    await withOrg(ctx, async (tx) => {
      const { form, test } = await lock(tx, orgId, id);
      await settle(tx, form, test, now, timeZone);
    }).catch((error) => {
      // Deleted in the meantime.
      if (!(isAppError(error) && error.code === "not_found")) throw error;
    });
}

export interface RunningAbTest {
  id: string;
  secret: string;
  samplePercent: number;
  endAt: Date;
  variants: { id: string; share: number; version: VersionRow }[];
}

/** The test visitors of this form take part in right now. */
export async function runningAbTest(
  orgId: string,
  formId: string,
  now = new Date(),
): Promise<RunningAbTest | null> {
  await settleDue(orgId, now, formId);
  return withOrg(publicContext(orgId), async (tx) => {
    const [test] = await tx
      .select()
      .from(tests)
      .where(
        and(eq(tests.organizationId, orgId), eq(tests.formId, formId), eq(tests.status, "running")),
      );
    if (!test?.endAt) return null;
    const rows = await tx
      .select({ id: variants.id, share: variants.share, version: versions })
      .from(variants)
      .innerJoin(
        versions,
        and(
          eq(versions.organizationId, variants.organizationId),
          eq(versions.id, variants.versionId),
        ),
      )
      .where(and(eq(variants.organizationId, orgId), eq(variants.testId, test.id)))
      .orderBy(asc(variants.position));
    const { id, secret, samplePercent, endAt } = test;
    return { id, secret, samplePercent, endAt, variants: rows };
  });
}

/** The part of a page's token that lets its visitor be counted once. */
export const abToken = (
  test: RunningAbTest,
  variantId: string,
  visitor: string,
): NonNullable<RenderTokenPayload["ab"]> => ({
  test: test.id,
  variant: variantId,
  mark: visitorMark(test.secret, visitor),
});

/**
 * Counts what a visitor did: saw the form, began to fill it in, or sent it. The row of the visitor
 * makes each of them count once. New visitors only join a running test; those who are counted may
 * finish while it is paused and for a short time after its end.
 */
export async function countAbVisitor(
  orgId: string,
  ab: NonNullable<RenderTokenPayload["ab"]>,
  what:
    | { step: "seen" }
    | { step: "started" }
    | { step: "sent"; data: Readonly<Record<string, unknown>> },
  now = new Date(),
): Promise<void> {
  await withOrg(publicContext(orgId), async (tx) => {
    const [plan] = await tx
      .select({ ending: tests.ending })
      .from(tests)
      .where(testKey(orgId, ab.test));
    if (!plan) return;
    const ending = plan.ending as AbEnding;
    // Whoever counts up to a number goes one by one; the end of a test waits for all others.
    const [test] = await tx
      .select()
      .from(tests)
      .where(testKey(orgId, ab.test))
      .for(ending.kind === "visitors" ? "update" : "share");
    if (!test) return;
    const open = test.status === "running" && test.endAt !== null && test.endAt > now;
    if (open) {
      const { rowCount } = await tx
        .insert(visitors)
        .select(
          tx
            .select({
              organizationId: variants.organizationId,
              testId: variants.testId,
              mark: sql<string>`${ab.mark}::text`.as("mark"),
              variantId: sql<string>`${variants.id}`.as("variant_id"),
              started: sql<boolean>`false`.as("started"),
              submitted: sql<boolean>`false`.as("submitted"),
              complete: sql<boolean>`false`.as("complete"),
              filled: sql`'[]'::jsonb`.as("filled"),
            })
            .from(variants)
            .where(
              and(
                eq(variants.organizationId, orgId),
                eq(variants.testId, ab.test),
                eq(variants.id, ab.variant),
              ),
            ),
        )
        .onConflictDoNothing();
      if (rowCount && ending.kind === "visitors") {
        const [all] = await tx
          .select({ count: sql<number>`count(*)`.mapWith(Number) })
          .from(visitors)
          .where(and(eq(visitors.organizationId, orgId), eq(visitors.testId, ab.test)));
        if (all && all.count >= ending.count)
          await change(tx, test, { status: "completed", endedAt: now, endReason: "visitors" });
      }
    }
    if (what.step === "seen" || test.decidedAt) return;
    const late =
      test.endAt !== null && (test.endedAt ?? test.endAt).getTime() + AB_GRACE_MS <= now.getTime();
    if (late) return;
    const mine = and(
      eq(visitors.organizationId, orgId),
      eq(visitors.testId, ab.test),
      eq(visitors.mark, ab.mark),
    );
    if (what.step === "started") {
      await tx
        .update(visitors)
        .set({ started: true })
        .where(and(mine, eq(visitors.started, false)));
      return;
    }
    const [shown] = await tx
      .select({ fields: versions.fields })
      .from(variants)
      .innerJoin(
        versions,
        and(
          eq(versions.organizationId, variants.organizationId),
          eq(versions.id, variants.versionId),
        ),
      )
      .where(and(eq(variants.organizationId, orgId), eq(variants.id, ab.variant)));
    const asked = ((shown?.fields ?? []) as WebformField[]).filter((field) => !field.hidden);
    const filled = asked
      .map((field) => field.fieldApiName)
      .filter((name) => String(what.data[name] ?? "").trim() !== "");
    await tx
      .update(visitors)
      .set({
        started: true,
        submitted: true,
        complete: filled.length === asked.length,
        filled,
      })
      .where(and(mine, eq(visitors.submitted, false)));
  });
}

/** A form that goes off takes its running test along, and brings it back. */
export async function followFormStatus(
  tx: Transaction,
  orgId: string,
  formId: string,
  active: boolean,
): Promise<void> {
  await tx
    .update(tests)
    .set(
      active
        ? { status: "running", pausedByForm: false }
        : { status: "paused", pausedByForm: true },
    )
    .where(
      and(
        eq(tests.organizationId, orgId),
        eq(tests.formId, formId),
        active
          ? and(eq(tests.status, "paused"), eq(tests.pausedByForm, true))
          : eq(tests.status, "running"),
      ),
    );
}

/** While a test compares the form with its variants, the form itself stays as it is. */
export async function assertNoAbTestRuns(
  tx: Transaction,
  orgId: string,
  formId: string,
): Promise<void> {
  const [test] = await tx
    .select({ name: tests.name })
    .from(tests)
    .where(
      and(
        eq(tests.organizationId, orgId),
        eq(tests.formId, formId),
        inArray(tests.status, ["running", "paused"]),
      ),
    );
  if (test)
    refuse(
      "abTestRuns",
      `The A/B test “${test.name}” of this form is still running. Stop it before you publish changes.`,
      { name: test.name },
    );
}

const iso = (value: Date | null) => value?.toISOString() ?? null;

function summary(
  test: TestRow,
  form: FormRow,
  rows: readonly VariantRow[],
  startedBy: string | null,
): AbTestSummary {
  const result = rows.find((row) => row.id === (test.launchedId ?? test.winnerId));
  return {
    id: test.id,
    name: test.name,
    formId: form.id,
    formName: form.name,
    formActive: form.status === "active",
    status: test.status as AbStatus,
    samplePercent: test.samplePercent,
    startOn: test.startOn,
    ending: test.ending as AbEnding,
    autoLaunch: test.autoLaunch,
    minConversion: test.minConversion,
    notify: test.notify,
    startAt: iso(test.startAt),
    startedAt: iso(test.startedAt),
    startedBy,
    endAt: iso(test.endAt),
    endedAt: iso(test.endedAt),
    endReason: test.endReason as AbTestSummary["endReason"],
    pausedByForm: test.pausedByForm,
    decidedAt: iso(test.decidedAt),
    winnerId: test.winnerId,
    launchedId: test.launchedId,
    launchedAt: iso(test.launchedAt),
    problem: test.problem as AbTestSummary["problem"],
    createdAt: test.createdAt.toISOString(),
    variantCount: rows.filter((row) => row.position > 0).length,
    result: result ? { position: result.position, name: result.name } : null,
  };
}

async function assertNameFree(tx: Transaction, orgId: string, name: string, own?: string) {
  const [taken] = await tx
    .select({ id: tests.id })
    .from(tests)
    .where(and(eq(tests.organizationId, orgId), sql`lower(${tests.name}) = lower(${name})`));
  if (taken && taken.id !== own)
    refuse("abNameTaken", "There is already an A/B test with this name.");
}

/** A/B tests of web forms (ADR 0060). `now` is a parameter for tests of the clock only. */
export function createAbTestService() {
  const read = async (ctx: OrgContext, id?: string) => {
    const rows = await withOrg(ctx, (tx) =>
      tx
        .select({ test: tests, form: forms, startedBy: schema.users.name })
        .from(tests)
        .innerJoin(
          forms,
          and(eq(forms.organizationId, tests.organizationId), eq(forms.id, tests.formId)),
        )
        .leftJoin(schema.users, eq(schema.users.id, tests.startedBy))
        .where(and(eq(tests.organizationId, ctx.orgId), id ? eq(tests.id, id) : undefined))
        .orderBy(sql`${tests.createdAt} desc`),
    );
    const allowed = await canSetUpWebforms(ctx);
    return rows.filter(({ form }) => allowed(form.module));
  };

  const get = async (ctx: OrgContext, id: string, now = new Date()): Promise<AbTestView> => {
    const [known] = await read(ctx, id);
    if (!known) throw new NotFoundError();
    await settleDue(ctx.orgId, now, known.form.id);
    return withOrg(ctx, async (tx) => {
      const [found] = await read(ctx, id);
      if (!found) throw new NotFoundError();
      const { test, form, startedBy } = found;
      const rows = await variantsOf(tx, test);
      const published = await publishedVersion(tx, form);
      const live = test.decidedAt ? null : await liveCounts(tx, ctx.orgId, [test.id]);
      const counted = rows.map((row) => {
        // Before the start the original is whatever the form shows today.
        const design =
          row.position === 0 && !test.startedAt && published
            ? designOf(published)
            : variantDesign(row);
        const { visitors: seen, started, submissions, complete, filled } = row;
        const counts: AbCounts = live
          ? (live.get(row.id) ?? NO_COUNTS)
          : {
              visitors: seen,
              started,
              submissions,
              complete,
              filled: filled as AbCounts["filled"],
            };
        const { id: variantId, position, name, share } = row;
        return { ...design, ...counts, id: variantId, position, name, share };
      });
      const original = counted.find((row) => row.position === 0);
      return {
        ...summary(test, form, rows, startedBy),
        formModule: form.module,
        variants: counted.map((row): AbVariantView => ({ ...row, rates: abRates(row, original) })),
        leaderId: abLeader(counted)?.id ?? null,
      };
    });
  };

  /** Runs one step under the locks, after the steps the clock has already taken. */
  const step = async (
    ctx: OrgContext,
    id: string,
    now: Date,
    work: (tx: Transaction, form: FormRow, test: TestRow, timeZone: string) => Promise<unknown>,
  ): Promise<AbTestView> => {
    const [known] = await read(ctx, id);
    if (!known) throw new NotFoundError();
    // Kept even when the step itself is refused.
    await settleDue(ctx.orgId, now, known.form.id);
    const timeZone = await getOrganizationTimeZone(ctx.orgId);
    await withOrg(ctx, async (tx) => {
      const { form, test } = await lock(tx, ctx.orgId, id);
      await assertWebformSetup(ctx, form.module);
      await work(tx, form, test, timeZone);
    });
    return get(ctx, id, now);
  };
  const wrongState = () =>
    refuse("abWrongState", "The test has moved on in the meantime. Look at it again.");
  const touched = (ctx: OrgContext, now: Date) => ({ updatedBy: ctx.userId, updatedAt: now });

  return {
    get,

    async list(ctx: OrgContext, now = new Date()): Promise<AbTestSummary[]> {
      await settleDue(ctx.orgId, now);
      const rows = await read(ctx);
      const all = await withOrg(ctx, (tx) =>
        tx.select().from(variants).where(eq(variants.organizationId, ctx.orgId)),
      );
      return rows.map(({ test, form, startedBy }) =>
        summary(
          test,
          form,
          all.filter((row) => row.testId === test.id),
          startedBy,
        ),
      );
    },

    /** A test starts as a draft with the original and one copy of it. */
    async create(
      ctx: OrgContext,
      input: { name: string; formId: string; originalName: string; variantName: string },
    ): Promise<AbTestView> {
      const id = await withOrg(ctx, async (tx) => {
        const [form] = await tx
          .select()
          .from(forms)
          .where(and(eq(forms.organizationId, ctx.orgId), eq(forms.id, input.formId)));
        if (!form) throw new NotFoundError();
        await assertWebformSetup(ctx, form.module);
        await assertAvailableWebformModule(ctx, form.module);
        const published = await publishedVersion(tx, form);
        if (!published)
          return refuse("abFormUnpublished", "Publish the form before you test variants of it.");
        await assertNameFree(tx, ctx.orgId, input.name);
        const [test] = await tx
          .insert(tests)
          .values({
            organizationId: ctx.orgId,
            formId: form.id,
            name: input.name,
            ending: { kind: "duration", count: 1, unit: "month" } satisfies AbEnding,
            secret: randomBytes(32).toString("base64url"),
            createdBy: ctx.userId,
            updatedBy: ctx.userId,
          })
          .returning();
        if (!test) throw new Error("The test was not stored");
        await tx.insert(variants).values([
          {
            organizationId: ctx.orgId,
            testId: test.id,
            position: 0,
            name: input.originalName,
            share: 50,
          },
          {
            organizationId: ctx.orgId,
            testId: test.id,
            position: 1,
            name: input.variantName,
            share: 50,
            ...designOf(published),
          },
        ]);
        return test.id;
      });
      return get(ctx, id);
    },

    /** Replaces the whole draft. Once a test is planned or started, nothing of it changes. */
    save: (ctx: OrgContext, id: string, input: SaveAbTest, now = new Date()) =>
      step(ctx, id, now, async (tx, _form, test, timeZone) => {
        if (test.status !== "draft")
          refuse("abNotEditable", "A test cannot be changed once it has started.");
        await assertNameFree(tx, ctx.orgId, input.name, id);
        const today = zonedDay(now, timeZone);
        if (input.startOn && input.startOn < today)
          invalid("abStartPast", "The first day cannot be in the past.");
        checkedEnd(
          input,
          input.startOn && input.startOn > today
            ? new Date(startOfZonedDay(input.startOn, timeZone))
            : now,
          timeZone,
        );
        const { originalShare, variants: own, minConversion, ...settings } = input;
        await change(tx, test, {
          ...settings,
          minConversion: input.autoLaunch ? minConversion : null,
          problem: null,
          ...touched(ctx, now),
        });
        const scope = and(eq(variants.organizationId, ctx.orgId), eq(variants.testId, id));
        await tx
          .update(variants)
          .set({ share: originalShare })
          .where(and(scope, eq(variants.position, 0)));
        await tx.delete(variants).where(and(scope, sql`${variants.position} > 0`));
        if (own.length)
          await tx.insert(variants).values(
            own.map((variant, index) => ({
              organizationId: ctx.orgId,
              testId: id,
              position: index + 1,
              ...variant,
            })),
          );
      }),

    async start(ctx: OrgContext, id: string, now = new Date()): Promise<AbTestView> {
      await assertNotSandbox(ctx.orgId);
      return step(ctx, id, now, async (tx, form, test, timeZone) => {
        if (test.status !== "draft") wrongState();
        const [other] = await tx
          .select({ name: tests.name })
          .from(tests)
          .where(
            and(
              eq(tests.organizationId, ctx.orgId),
              eq(tests.formId, form.id),
              inArray(tests.status, OPEN),
            ),
          );
        if (other)
          refuse("abOneTest", `“${other.name}” is already testing this form.`, {
            name: other.name,
          });
        await change(tx, test, { startedBy: ctx.userId, ...touched(ctx, now) });
        const today = zonedDay(now, timeZone);
        if (test.startOn && isRecordDay(test.startOn) && test.startOn > today) {
          const startAt = new Date(startOfZonedDay(test.startOn, timeZone));
          checkedEnd(test, startAt, timeZone);
          await readyVersion(tx, form, await variantsOf(tx, test));
          await change(tx, test, { status: "scheduled", startAt, problem: null });
          return;
        }
        if (test.startOn && test.startOn < today)
          invalid("abStartPast", "The first day cannot be in the past.");
        await begin(tx, form, test, now, timeZone);
      });
    },

    pause: (ctx: OrgContext, id: string, now = new Date()) =>
      step(ctx, id, now, async (tx, _form, test) => {
        if (test.status !== "running") wrongState();
        await change(tx, test, { status: "paused", ...touched(ctx, now) });
      }),

    async resume(ctx: OrgContext, id: string, now = new Date()): Promise<AbTestView> {
      await assertNotSandbox(ctx.orgId);
      return step(ctx, id, now, async (tx, form, test) => {
        if (test.status !== "paused") wrongState();
        await assertAvailableWebformModule(ctx, form.module);
        if (form.status !== "active")
          refuse("abFormInactive", "The form has to be published and active.");
        await change(tx, test, { status: "running", pausedByForm: false, ...touched(ctx, now) });
      });
    },

    /** Ends a running test early; a planned one becomes a draft again. */
    stop: (ctx: OrgContext, id: string, now = new Date()) =>
      step(ctx, id, now, async (tx, _form, test) => {
        if (test.status === "scheduled")
          await change(tx, test, {
            status: "draft",
            startAt: null,
            startedBy: null,
            ...touched(ctx, now),
          });
        else if (test.status === "running" || test.status === "paused")
          await change(tx, test, {
            status: "completed",
            endedAt: now,
            endReason: "stopped",
            ...touched(ctx, now),
          });
        else wrongState();
      }),

    async launch(
      ctx: OrgContext,
      id: string,
      variantId: string,
      now = new Date(),
    ): Promise<AbTestView> {
      await assertNotSandbox(ctx.orgId);
      return step(ctx, id, now, async (tx, form, test) => {
        if (test.status !== "completed" || !test.decidedAt) wrongState();
        const variant = (await variantsOf(tx, test)).find((row) => row.id === variantId);
        if (!variant) throw new NotFoundError();
        await launch(tx, form, test, variant, ctx.userId, now);
        await change(tx, test, touched(ctx, now));
      });
    },

    async remove(ctx: OrgContext, id: string): Promise<void> {
      await withOrg(ctx, async (tx) => {
        const { form, test } = await lock(tx, ctx.orgId, id);
        await assertWebformSetup(ctx, form.module);
        if (test.status === "running" || test.status === "paused")
          refuse("abStopFirst", "Stop the test before you delete it.");
        await tx.delete(tests).where(testKey(ctx.orgId, id));
      });
    },

    /** What is due by the clock, also when nobody opens a form or a page. */
    async recover(orgId: string, now = new Date()): Promise<void> {
      if (!(await isSandbox(orgId))) await settleDue(orgId, now);
    },
  };
}
export type AbTestService = ReturnType<typeof createAbTestService>;
