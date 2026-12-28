import { closeDb, createDb, type Database, schema } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cloneProfile,
  getAccessSnapshot,
  listProfiles,
  profileChoices,
  putFieldPermissions,
} from "../access";
import { addTestFields, fieldBase } from "../customization/test-fields";
import { getDb } from "../database";
import { ConflictError, NotFoundError } from "../errors";
import { saveMaskingSettings } from "../masking";
import { NO_MASKING } from "../masking/model";
import { createFixtureRecordService } from "../records/fixture";
import { MadeModuleService, madeStepsInDatabase } from "../records/fixture/made";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { setOrganizationTimeZone } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization, installTestApps } from "../testing";
import { createRenderToken, submitWebform } from "./index";
import { createWebformService } from "./service";
import { createSubmissionReviewService } from "./submission-review";
import type { WebformSettings } from "./types";

let db: Database;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
  const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
    }),
  );
});
afterAll(async () => {
  installRecordPersistence(undefined);
  forgetRecordStoresForTests();
  await closeDb(db);
});

const records = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, { access: () => getAccessSnapshot(ctx), source: "webform" });
const review = createSubmissionReviewService({ access: getAccessSnapshot, records });
const forms = createWebformService();

let client = 0;
async function publishedForm(ctx: OrgContext, settings: Partial<WebformSettings> = {}) {
  const form = await forms.createForm(ctx, { name: "Contact us", module: "Leads" });
  await forms.updateDraft(ctx, form.id, {
    fields: ["Last_Name", "Company", "Email", "Phone"].map((fieldApiName) => ({
      fieldApiName,
      label: fieldApiName,
      required: fieldApiName === "Last_Name" || fieldApiName === "Company",
      hidden: false,
    })),
    settings: {
      buttonLabel: "Send",
      ownerKind: "user",
      ownerRef: "",
      notifyOwner: false,
      challenge: false,
      restrictLocations: false,
      captureAttribution: true,
      approval: "none",
      doubleOptIn: false,
      acknowledgement: { kind: "message", text: "Thanks" },
      ...settings,
    },
  });
  const published = await forms.publish(ctx, form.id);
  const { publicKey } = await forms.regeneratePublicKey(ctx, form.id);
  const send = (data: Record<string, string>, now = new Date()) =>
    submitWebform({
      publicKey,
      data: {
        _token: createRenderToken({
          orgId: ctx.orgId,
          formId: form.id,
          versionId: published.publishedVersion?.id ?? "",
          issuedAt: now.getTime() - 5000,
        }),
        ...data,
      },
      ip: `10.1.0.${++client}`,
      now,
    });
  return { id: form.id, send };
}
const ayse = { Last_Name: "Yılmaz", Company: "Isı AŞ", Email: "ayse@example.com" };

describe("submissions waiting for a decision", () => {
  it("returns an empty list notice when a made module is hidden while the list is open", async () => {
    const { ctx } = await createTestOrganization();
    const made = new MadeModuleService(ctx, {
      steps: madeStepsInDatabase,
      builtInNames: new Map(),
    });
    const { apiName: module } = await made.create({
      singular: "Machine",
      plural: "Machines",
      profileIds: [],
    });
    await expect(review.list(ctx, { module, notice: true })).resolves.toMatchObject({ total: 0 });
    await made.arrange([{ apiName: module, visible: false }]);
    await expect(review.list(ctx, { module, notice: true })).resolves.toMatchObject({
      submissions: [],
      total: 0,
    });
    await expect(review.list(ctx, { module })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("keeps a duplicate through a restart and merges the chosen fields into the record", async () => {
    const { ctx } = await createTestOrganization();
    const form = await publishedForm(ctx);
    const first = await form.send(ayse);
    expect(first.outcome).toBe("accepted");
    expect(
      (await form.send({ ...ayse, Company: "Yeni AŞ", Phone: "0212 000 00 00" })).outcome,
    ).toBe("duplicate_pending_approval");

    forgetRecordStoresForTests();
    const { submissions, total } = await review.list(ctx, { module: "Leads" });
    expect(total).toBe(1);
    expect(submissions[0]).toMatchObject({
      formName: "Contact us",
      name: "Yılmaz",
      email: "ayse@example.com",
      reason: "duplicate_pending_approval",
    });
    // DAVRANISLAR §13: the review page filters unique and duplicate entries and by owner.
    expect((await review.list(ctx, { kind: "duplicate" })).total).toBe(1);
    expect((await review.list(ctx, { kind: "unique" })).total).toBe(0);
    expect((await review.list(ctx, { ownerId: "someone-else" })).total).toBe(0);
    const id = submissions[0]?.id ?? "";
    const detail = await review.get(ctx, id);
    expect(detail.matches).toMatchObject([
      { id: first.recordId, fields: { Company: "Isı AŞ", Phone: null } },
    ]);
    expect(await review.count(ctx, { formId: form.id })).toBe(1);
    await expect(forms.deleteForm(ctx, form.id)).rejects.toBeInstanceOf(ConflictError);

    await review.decide(ctx, id, {
      action: "merge",
      recordId: first.recordId ?? "",
      fields: ["Phone"],
    });
    const lead = await records(ctx).get("Leads", first.recordId ?? "");
    expect(lead.fields).toMatchObject({ Company: "Isı AŞ", Phone: "0212 000 00 00" });
    const [entry] = (await records(ctx).history.list("Leads", first.recordId ?? "", { perPage: 5 }))
      .events;
    expect(entry).toMatchObject({
      kind: "records_merged",
      source: "webform",
      payload: { webform: "Contact us" },
      actor: { id: ctx.userId },
    });
    expect(entry?.changes.map((change) => change.apiName)).toEqual(["Phone"]);
    expect(await review.count(ctx)).toBe(0);
    expect((await review.list(ctx, { state: "decided" })).submissions[0]).toMatchObject({
      decision: "merged",
      recordId: first.recordId,
    });
    expect((await forms.getFormAnalytics(ctx, form.id)).outcomes).toMatchObject({
      accepted: 2,
      duplicatePendingApproval: 0,
    });
  });

  it("compares with masked values of a record without telling them", async () => {
    const { ctx } = await createTestOrganization();
    const form = await publishedForm(ctx);
    await form.send({ ...ayse, Phone: "0212 111 11 11" });
    await form.send({ ...ayse, Phone: "0212 222 22 22" });
    const { revision, ...none } = NO_MASKING;
    const profiles = (await profileChoices(ctx)).map(({ id }) => id);
    const rule = { style: "full" as const, count: null, profiles };
    const fields = { Leads: { Phone: rule }, Contacts: { Phone: rule }, Accounts: { Phone: rule } };
    await saveMaskingSettings(ctx, { ...none, enabled: true, fields }, revision);
    // The next request reads the version of the rights that the change left behind.
    await installTestApps(ctx);
    const { submissions } = await review.list(ctx, { module: "Leads" });
    const { matches } = await review.get(ctx, submissions[0]?.id ?? "");
    expect(matches).toMatchObject([{ fields: { Company: "Isı AŞ", Phone: "********" } }]);
  });

  it("creates the record on approval, with its advertising source, and tells the timeline", async () => {
    const { ctx } = await createTestOrganization();
    const form = await publishedForm(ctx, { approval: "all" });
    expect((await form.send({ ...ayse, utm_source: "search" })).outcome).toBe("pending_approval");
    const id = (await review.list(ctx)).submissions[0]?.id ?? "";
    const { recordId } = await review.decide(ctx, id, { action: "approve" });
    const service = records(ctx);
    expect((await service.get("Leads", recordId ?? "")).fields.Company).toBe("Isı AŞ");
    expect(
      (await service.history.list("Leads", recordId ?? "", { perPage: 5 })).events,
    ).toMatchObject([{ kind: "record_created", payload: { webform: "Contact us" } }]);
    const attributions = await getDb()
      .select()
      .from(schema.recordAttributions)
      .where(
        and(
          eq(schema.recordAttributions.organizationId, ctx.orgId),
          eq(schema.recordAttributions.recordId, recordId ?? ""),
        ),
      );
    expect(attributions).toMatchObject([{ utmSource: "search" }]);
    expect(await forms.getRecordWebformUsage(ctx, "Leads", recordId ?? "")).toMatchObject([
      { outcome: "approved" },
    ]);
  });

  it("names no hidden field to the member whose approval is refused", async () => {
    const { ctx } = await createTestOrganization();
    const form = await publishedForm(ctx, { approval: "all" });
    await form.send(ayse);
    await addTestFields(ctx, "Leads", [
      {
        ...{ ...fieldBase, massUpdate: false, required: true, maxLength: 20 },
        ...{ apiName: "Secret_Grade", label: "Secret", dataType: "text" },
      },
    ]);
    const admin = (await listProfiles(ctx)).find(({ kind }) => kind === "administrator");
    const profile = await cloneProfile(ctx, { sourceProfileId: admin?.id ?? "", name: "Forms" });
    await putFieldPermissions(ctx, {
      ...{ profileId: profile.id, module: "Leads" },
      fields: [{ field: "Secret_Grade", access: "hidden" }],
    });
    const { ctx: member } = await addAccessTestMember(ctx, { profile: profile.id });
    const id = (await review.list(ctx)).submissions[0]?.id ?? "";
    const refusal = (who: OrgContext) =>
      review.decide(who, id, { action: "approve" }).then(
        () => ({}),
        ({ fieldErrors, messageKey }) => ({ names: Object.keys(fieldErrors), messageKey }),
      );
    expect(await refusal(member)).toEqual({ names: [], messageKey: "unseenFieldMissing" });
    expect(await refusal(ctx)).toEqual({ names: ["Secret_Grade"], messageKey: "checkFields" });
  });

  it("gives two members deciding at once a single result", async () => {
    const { ctx } = await createTestOrganization();
    const form = await publishedForm(ctx, { doubleOptIn: true });
    await form.send(ayse);
    const id = (await review.list(ctx)).submissions[0]?.id ?? "";
    const results = await Promise.allSettled([
      review.decide(ctx, id, { action: "approve" }),
      review.decide(ctx, id, { action: "approve" }),
      review.decide(ctx, id, { action: "reject" }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    for (const result of results)
      if (result.status === "rejected") expect(result.reason).toBeInstanceOf(ConflictError);
    const [won] = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    expect(await records(ctx).count("Leads", { viewId: "all-leads" })).toBe(
      won?.decision === "approved" ? 1 : 0,
    );
  });

  it("shows a submission only to members who could open the record it would become", async () => {
    const { ctx } = await createTestOrganization();
    const form = await publishedForm(ctx, { approval: "all" });
    await form.send(ayse);
    const id = (await review.list(ctx)).submissions[0]?.id ?? "";
    const { ctx: member } = await addAccessTestMember(ctx);
    expect(await review.count(member)).toBe(0);
    await expect(review.get(member, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(review.decide(member, id, { action: "reject" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await review.decide(ctx, id, { action: "reject" });
    expect(await records(ctx).count("Leads", { viewId: "all-leads" })).toBe(0);
    const [row] = await getDb()
      .select()
      .from(schema.webformSubmissions)
      .where(eq(schema.webformSubmissions.id, id));
    expect(row).toMatchObject({ decision: "rejected", decidedBy: ctx.userId, payload: null });
  });

  it("moves the figures of the day the organization saw the submission on", async () => {
    const { ctx } = await createTestOrganization();
    await setOrganizationTimeZone(ctx, { timeZone: "America/New_York" });
    const form = await publishedForm(ctx, { approval: "all" });
    // Still 1 June in New York.
    const createdAt = new Date("2026-06-02T03:30:00Z");
    await form.send(ayse, createdAt);
    await getDb()
      .update(schema.webformSubmissions)
      .set({ createdAt })
      .where(eq(schema.webformSubmissions.formId, form.id));
    const [waiting] = (await review.list(ctx, { formId: form.id })).submissions;
    await review.decide(ctx, waiting?.id ?? "", { action: "approve" });
    const days = await getDb()
      .select()
      .from(schema.webformDailyStats)
      .where(eq(schema.webformDailyStats.formId, form.id));
    expect(days).toMatchObject([{ day: "2026-06-01", pendingApproval: 0, accepted: 1 }]);
  });
});
