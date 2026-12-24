import { schema } from "@crm/db";
import { and, eq, type SQL, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type OrgContext, withOrg } from "../tenancy";
import { createTestOrganization } from "../testing";
import { AB_GRACE_MS, type AbTestView, type SaveAbTest } from "./ab-model";
import { abToken, countAbVisitor, createAbTestService, runningAbTest } from "./ab-tests";
import { submitWebform } from "./ingestion";
import { createWebformService } from "./service";
import { createRenderToken } from "./tokens";
import type { WebformField } from "./types";

const forms = createWebformService();
const tests = createAbTestService();
const DAY = 86_400_000;
const field = (fieldApiName: string, extra: Partial<WebformField> = {}): WebformField => ({
  fieldApiName,
  label: fieldApiName,
  required: false,
  hidden: false,
  helpText: "",
  ...extra,
});
const FIELDS = [
  field("Last_Name", { required: true }),
  field("Company", { required: true }),
  field("Email"),
  field("Lead_Source", { hidden: true, defaultValue: "Advertisement" }),
];

let ctx: OrgContext;
let number = 0;
beforeAll(async () => {
  ({ ctx } = await createTestOrganization());
});

type Form = { id: string; publicKey: string };
let form: Form;
beforeEach(async () => {
  number += 1;
  const created = await forms.createForm(ctx, { name: `Form ${number}`, module: "Leads" });
  await forms.updateDraft(ctx, created.id, { fields: FIELDS });
  await forms.publish(ctx, created.id);
  const { publicKey } = await forms.regeneratePublicKey(ctx, created.id);
  form = { id: created.id, publicKey };
});

const input = (view: AbTestView, changes: Partial<SaveAbTest> = {}): SaveAbTest => ({
  name: view.name,
  samplePercent: 100,
  originalShare: 50,
  startOn: null,
  ending: { kind: "duration", count: 1, unit: "week" },
  autoLaunch: false,
  minConversion: null,
  notify: true,
  variants: [{ name: "Short", share: 50, fields: FIELDS, buttonLabel: "Get in touch", style: {} }],
  ...changes,
});
const draft = async (changes: Partial<SaveAbTest> = {}, of = form) => {
  const view = await tests.create(ctx, {
    name: `Test ${number} ${of.id}`,
    formId: of.id,
    originalName: "Original",
    variantName: "Variant 1",
  });
  return tests.save(ctx, view.id, input(view, changes));
};
const started = async (changes: Partial<SaveAbTest> = {}) =>
  tests.start(ctx, (await draft(changes)).id);

const visit = async (id: string, position: number, visitor: string) => {
  const running = await runningAbTest(ctx.orgId, form.id);
  if (running?.id !== id) throw new Error("The test does not run");
  const variant = running.variants[position];
  if (!variant) throw new Error("No such variant");
  return { ab: abToken(running, variant.id, visitor), versionId: variant.version.id };
};
type Visit = Awaited<ReturnType<typeof visit>>;
const send = ({ ab, versionId }: Visit, data: Record<string, unknown> = {}, now = Date.now()) =>
  submitWebform({
    publicKey: form.publicKey,
    ip: `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.7`,
    now: new Date(now),
    data: {
      Last_Name: "Yılmaz",
      Company: "Deneme",
      _token: createRenderToken({
        orgId: ctx.orgId,
        formId: form.id,
        versionId,
        issuedAt: now - 5_000,
        ab,
      }),
      ...data,
    },
  });
const rows = async (id: string) =>
  withOrg(ctx, (tx) =>
    tx.select().from(schema.webformAbVisitors).where(eq(schema.webformAbVisitors.testId, id)),
  );
const query = <T extends Record<string, unknown>>(text: SQL) =>
  withOrg(ctx, (tx) => tx.execute<T>(text));
const code = (key: string) => expect.objectContaining({ message: expect.stringContaining(key) });

describe("before the start", () => {
  it("begins with the original and a copy of it, which cannot start", async () => {
    const view = await tests.create(ctx, {
      name: `Copy ${number}`,
      formId: form.id,
      originalName: "Original",
      variantName: "Variant 1",
    });
    expect(view).toMatchObject({ status: "draft", variantCount: 1, leaderId: null });
    expect(view.variants.map(({ name, share }) => [name, share])).toEqual([
      ["Original", 50],
      ["Variant 1", 50],
    ]);
    expect(view.variants[1]?.fields).toEqual(view.variants[0]?.fields);
    await expect(tests.start(ctx, view.id)).rejects.toEqual(code("same as the original"));
  });

  it.each([
    ["Every version needs a share", { originalShare: 60 }],
    ["Every version needs a share", { originalShare: 0 }],
    ["at least one variant", { variants: [], originalShare: 100 }],
    [
      "keep the hidden fields",
      {
        variants: [
          { name: "B", share: 50, fields: FIELDS.slice(0, 3), buttonLabel: "Go", style: {} },
        ],
      },
    ],
    [
      "mandatory field",
      {
        variants: [
          {
            name: "B",
            share: 50,
            fields: FIELDS.filter((one) => one.fieldApiName !== "Last_Name"),
            buttonLabel: "Go",
            style: {},
          },
        ],
      },
    ],
    [
      "cannot have",
      {
        variants: [
          {
            name: "B",
            share: 50,
            fields: [...FIELDS, field("No_Such_Field")],
            buttonLabel: "Go",
            style: {},
          },
        ],
      },
    ],
  ])("refuses to start: %s", async (message, changes) => {
    const view = await draft(changes as Partial<SaveAbTest>);
    await expect(tests.start(ctx, view.id)).rejects.toEqual(code(message));
    expect((await tests.get(ctx, view.id)).status).toBe("draft");
  });

  it("refuses more than three months and a day in the past", async () => {
    await expect(draft({ ending: { kind: "duration", count: 4, unit: "month" } })).rejects.toEqual(
      code("three months"),
    );
    const other = await tests.list(ctx);
    const view = other.find((one) => one.formId === form.id);
    if (!view) throw new Error("No draft");
    const full = await tests.get(ctx, view.id);
    await expect(tests.save(ctx, view.id, input(full, { startOn: "2020-01-01" }))).rejects.toEqual(
      code("in the past"),
    );
  });

  it("runs one test for each form, also when two start at once", async () => {
    const all = [];
    for (const name of ["one", "two", "three"]) {
      const view = await tests.create(ctx, {
        name: `${name} ${number}`,
        formId: form.id,
        originalName: "Original",
        variantName: "B",
      });
      all.push(await tests.save(ctx, view.id, input(view)));
    }
    const done = await Promise.allSettled(all.map((one) => tests.start(ctx, one.id)));
    expect(done.filter((one) => one.status === "fulfilled")).toHaveLength(1);
  });

  it("cannot be changed once it has started", async () => {
    const view = await started();
    expect(view).toMatchObject({ status: "running" });
    await expect(tests.save(ctx, view.id, input(view))).rejects.toEqual(code("cannot be changed"));
    await expect(tests.remove(ctx, view.id)).rejects.toEqual(code("Stop the test"));
  });
});

describe("counting", () => {
  it("counts a visitor once, whatever arrives and however often", async () => {
    const view = await started();
    const one = await visit(view.id, 1, "one");
    await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        countAbVisitor(ctx.orgId, one.ab, { step: index % 2 ? "started" : "seen" }),
      ),
    );
    expect(await send(one, { Email: "a@example.com" })).toMatchObject({ outcome: "accepted" });
    expect(await send(one, { Last_Name: "Second" })).toMatchObject({ outcome: "accepted" });
    const [, variant] = (await tests.get(ctx, view.id)).variants;
    expect(variant).toMatchObject({
      visitors: 1,
      started: 1,
      submissions: 1,
      complete: 1,
      filled: { Last_Name: 1, Company: 1, Email: 1 },
    });
  });

  it("does not count spam and refused submissions, and stores nothing about the person", async () => {
    const view = await started();
    const one = await visit(view.id, 0, "Secret Person 10.1.2.3");
    await countAbVisitor(ctx.orgId, one.ab, { step: "seen" });
    expect((await send(one, { _hp: "bot" })).outcome).toBe("spam");
    expect((await send(one, { Last_Name: "" })).outcome).toBe("invalid");
    expect((await tests.get(ctx, view.id)).variants[0]).toMatchObject({
      visitors: 1,
      started: 0,
      submissions: 0,
    });
    await send(one, { Email: "person@example.com" });
    const stored = JSON.stringify(await rows(view.id));
    expect(stored).toContain("Last_Name");
    for (const text of ["Yılmaz", "Deneme", "person@", "10.1.2.3", "Secret"])
      expect(stored).not.toContain(text);
  });

  it("ends exactly at the number of visitors when many come at once", async () => {
    const view = await started({ ending: { kind: "visitors", count: 7 } });
    const all = await Promise.all(
      Array.from({ length: 25 }, (_, index) => visit(view.id, index % 2, `visitor ${index}`)),
    );
    await Promise.all(all.map((one) => countAbVisitor(ctx.orgId, one.ab, { step: "seen" })));
    const after = await tests.get(ctx, view.id);
    expect(after).toMatchObject({ status: "completed", endReason: "visitors" });
    expect(after.variants.reduce((sum, one) => sum + one.visitors, 0)).toBe(7);
    expect(await runningAbTest(ctx.orgId, form.id)).toBeNull();
  });

  it("agrees with a count made straight from the submissions", async () => {
    const view = await started({
      originalShare: 40,
      variants: [
        { name: "B", share: 30, fields: FIELDS, buttonLabel: "B", style: {} },
        { name: "C", share: 30, fields: FIELDS, buttonLabel: "C", style: {} },
      ],
    });
    for (let index = 0; index < 30; index += 1) {
      const one = await visit(view.id, index % 3, `visitor ${index}`);
      await countAbVisitor(ctx.orgId, one.ab, { step: "seen" });
      if (index % 2) await countAbVisitor(ctx.orgId, one.ab, { step: "started" });
      if (index % (3 + (index % 3)) === 0)
        await send(one, index % 4 ? {} : { Email: `v${index}@example.com` });
    }
    // The submissions the ordinary way stores them; the test's own tables are not asked.
    const { rows: sent } = await query<{ version_id: string; sent: string }>(sql`
      SELECT version_id, count(*) AS sent FROM webform_submissions
      WHERE form_id = ${form.id} AND outcome = 'accepted' GROUP BY version_id`);
    const { rows: seen } = await query<{
      version_id: string;
      visitors: string;
      started: string;
    }>(sql`
      SELECT x.version_id, count(*) AS visitors,
        sum(CASE WHEN v.started THEN 1 ELSE 0 END) AS started
      FROM webform_ab_visitors v JOIN webform_ab_variants x ON x.id = v.variant_id
      WHERE v.test_id = ${view.id} GROUP BY x.version_id`);
    const ids = await visitVersions();
    const result = await tests.get(ctx, view.id);
    result.variants.forEach((one, position) => {
      const own = ids[position];
      const submissions = Number(sent.find((row) => row.version_id === own)?.sent ?? 0);
      const counted = seen.find((row) => row.version_id === own);
      expect(one).toMatchObject({ visitors: 10, submissions, started: Number(counted?.started) });
      expect(Number(counted?.visitors)).toBe(10);
      expect(one.rates.conversion).toBeCloseTo(submissions / 10);
    });
    expect(result.variants.reduce((sum, one) => sum + one.submissions, 0)).toBeGreaterThan(5);

    // The frozen numbers are the same ones.
    await tests.stop(ctx, view.id);
    const final = await tests.get(ctx, view.id, new Date(Date.now() + AB_GRACE_MS + 1000));
    expect(final.decidedAt).not.toBeNull();
    expect(final.variants).toEqual(result.variants);
    expect(await rows(view.id)).toEqual([]);
  });
  const visitVersions = async () =>
    (await runningAbTest(ctx.orgId, form.id))?.variants.map((one) => one.version.id) ?? [];
});

describe("the end", () => {
  const notices = (id: string) =>
    withOrg(ctx, (tx) =>
      tx
        .select()
        .from(schema.notifications)
        .where(
          and(
            eq(schema.notifications.kind, "webform_ab_test"),
            sql`${schema.notifications.subject}->>'testId' = ${id}`,
          ),
        ),
    );
  const published = async () => (await forms.getForm(ctx, form.id)).publishedVersion;

  it("comes at the planned time although no server ran, once for two servers", async () => {
    const view = await started({ autoLaunch: true });
    const one = await visit(view.id, 1, "one");
    await countAbVisitor(ctx.orgId, one.ab, { step: "seen" });
    await send(one);
    const late = new Date(Date.now() + 9 * DAY);
    const other = createAbTestService();
    await Promise.all([
      tests.recover(ctx.orgId, late),
      other.recover(ctx.orgId, late),
      other.get(ctx, view.id, late),
    ]);
    const after = await tests.get(ctx, view.id, late);
    expect(after).toMatchObject({
      status: "launched",
      endReason: "time",
      endedAt: view.endAt,
      winnerId: view.variants[1]?.id,
      launchedId: view.variants[1]?.id,
      problem: null,
    });
    expect((await published())?.settings.buttonLabel).toBe("Get in touch");
    expect((await forms.getForm(ctx, form.id)).draftVersion).toBeNull();
    expect(await notices(view.id)).toHaveLength(1);
  });

  it("waits ten minutes for people who have the form open", async () => {
    const view = await started();
    const one = await visit(view.id, 1, "one");
    const late = await visit(view.id, 1, "never seen");
    await countAbVisitor(ctx.orgId, one.ab, { step: "seen" });
    await tests.stop(ctx, view.id);
    await send(one);
    await send(late);
    const now = await tests.get(ctx, view.id);
    expect(now).toMatchObject({ status: "completed", decidedAt: null, winnerId: null });
    expect(now.variants[1]).toMatchObject({ visitors: 1, submissions: 1 });
    await expect(tests.launch(ctx, view.id, now.variants[1]?.id ?? "")).rejects.toEqual(
      code("moved on"),
    );
  });

  it("publishes any version by hand", async () => {
    const view = await started();
    await tests.stop(ctx, view.id);
    const later = new Date(Date.now() + AB_GRACE_MS + 1000);
    const before = await published();
    const done = await tests.launch(ctx, view.id, view.variants[1]?.id ?? "", later);
    expect(done).toMatchObject({
      status: "launched",
      winnerId: null,
      result: { position: 1, name: "Short" },
    });
    expect((await published())?.number).toBeGreaterThan(before?.number ?? 0);
    expect((await published())?.settings).toMatchObject({
      ...before?.settings,
      buttonLabel: "Get in touch",
    });
    // Nobody won, so nobody is told.
    expect(await notices(view.id)).toEqual([]);
  });

  it("does not publish a winner below the wanted conversion", async () => {
    const view = await started({ autoLaunch: true, minConversion: 60 });
    const one = await visit(view.id, 1, "one");
    for (const visitor of ["two", "three"])
      await countAbVisitor(ctx.orgId, (await visit(view.id, 1, visitor)).ab, { step: "seen" });
    await send(one);
    await tests.stop(ctx, view.id);
    const after = await tests.get(ctx, view.id, new Date(Date.now() + AB_GRACE_MS + 1000));
    expect(after).toMatchObject({ status: "completed", problem: "below_minimum" });
    expect(after.winnerId).toBe(view.variants[1]?.id);
    expect((await published())?.settings.buttonLabel).not.toBe("Get in touch");
  });
});

describe("a form that changed after the end of its test", () => {
  const published = async () => (await forms.getForm(ctx, form.id)).publishedVersion;
  const decidedAt = () => new Date(Date.now() + AB_GRACE_MS + 1000);
  const won = async (changes: Partial<SaveAbTest> = {}) => {
    const view = await started({ autoLaunch: true, ...changes });
    await send(await visit(view.id, 1, "one"));
    return tests.stop(ctx, view.id);
  };
  const publishPhone = async () => {
    await forms.updateDraft(ctx, form.id, { fields: [...FIELDS, field("Phone")] });
    await forms.publish(ctx, form.id);
  };

  it("keeps what somebody published before the winner was named", async () => {
    const view = await won();
    await publishPhone();
    expect(await tests.get(ctx, view.id, decidedAt())).toMatchObject({
      status: "completed",
      problem: "launch",
      winnerId: view.variants[1]?.id,
    });
    expect((await published())?.fields).toHaveLength(5);
  });

  it("is not published by an old test while the next one runs", async () => {
    const view = await won();
    const next = await tests.create(ctx, {
      name: `Next ${number}`,
      formId: form.id,
      originalName: "Original",
      variantName: "B",
    });
    await tests.save(ctx, next.id, input(next));
    await tests.start(ctx, next.id);
    const before = (await published())?.id;
    expect(await tests.get(ctx, view.id, decidedAt())).toMatchObject({
      status: "completed",
      problem: "launch",
    });
    await expect(
      tests.launch(ctx, view.id, view.variants[1]?.id ?? "", decidedAt()),
    ).rejects.toEqual(code("Stop it before"));
    expect((await published())?.id).toBe(before);
  });

  it("gets the original of the test back when that is published", async () => {
    const view = await won({ autoLaunch: false });
    await publishPhone();
    const original = view.variants[0]?.id ?? "";
    expect(await tests.launch(ctx, view.id, original, decidedAt())).toMatchObject({
      status: "launched",
      launchedId: original,
    });
    expect((await published())?.fields).toHaveLength(4);
  });
});

it("keeps the wording and the empty tick of a consent box", async () => {
  const consent = field("Email_Opt_Out", { required: true, label: "I agree" });
  await forms.updateDraft(ctx, form.id, { fields: [...FIELDS, consent] });
  await forms.publish(ctx, form.id);
  for (const change of [{ label: "Go on" }, { defaultValue: "true" }, { helpText: "Not needed" }]) {
    const view = await tests.create(ctx, {
      name: `Consent ${number} ${Object.keys(change)}`,
      formId: form.id,
      originalName: "Original",
      variantName: "B",
    });
    const fields = [...FIELDS, { ...consent, ...change }];
    await tests.save(
      ctx,
      view.id,
      input(view, { variants: [{ name: "B", share: 50, fields, buttonLabel: "B", style: {} }] }),
    );
    await expect(tests.start(ctx, view.id)).rejects.toEqual(code("consent boxes"));
  }
});

describe("the form during a test", () => {
  it("cannot be published, but its draft may be edited", async () => {
    const view = await started();
    await forms.updateDraft(ctx, form.id, { fields: [...FIELDS, field("Phone")] });
    await expect(forms.publish(ctx, form.id)).rejects.toEqual(code("Stop it before"));
    await tests.stop(ctx, view.id);
    const after = await forms.publish(ctx, form.id);
    expect(after.publishedVersion?.fields).toHaveLength(5);
  });

  it("takes the test along when it is switched off and on", async () => {
    const view = await started();
    await forms.deactivate(ctx, form.id);
    expect(await tests.get(ctx, view.id)).toMatchObject({ status: "paused", pausedByForm: true });
    await expect(tests.resume(ctx, view.id)).rejects.toEqual(code("published and active"));
    await forms.activate(ctx, form.id);
    expect(await tests.get(ctx, view.id)).toMatchObject({ status: "running", pausedByForm: false });
    // One that somebody paused stays paused.
    await tests.pause(ctx, view.id);
    await forms.deactivate(ctx, form.id);
    await forms.activate(ctx, form.id);
    expect((await tests.get(ctx, view.id)).status).toBe("paused");
    expect(await runningAbTest(ctx.orgId, form.id)).toBeNull();
    expect((await tests.resume(ctx, view.id)).status).toBe("running");
  });

  it("takes everything along when it is deleted", async () => {
    const view = await started();
    const one = await visit(view.id, 1, "one");
    await countAbVisitor(ctx.orgId, one.ab, { step: "seen" });
    await forms.deleteForm(ctx, form.id);
    await expect(tests.get(ctx, view.id)).rejects.toMatchObject({ code: "not_found" });
    expect(await rows(view.id)).toEqual([]);
    await countAbVisitor(ctx.orgId, one.ab, { step: "seen" });
  });
});

describe("a test planned for later", () => {
  const plan = async (changes: Partial<SaveAbTest> = {}) => {
    const on = new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10);
    return started({ startOn: on, ...changes });
  };
  const then = (days: number) => new Date(Date.now() + days * DAY);

  it("starts by itself and can be taken back before", async () => {
    const view = await plan();
    expect(view).toMatchObject({ status: "scheduled", startedAt: null });
    expect(await runningAbTest(ctx.orgId, form.id)).toBeNull();
    expect(await tests.stop(ctx, view.id)).toMatchObject({ status: "draft", startAt: null });
    await tests.start(ctx, view.id);
    await tests.recover(ctx.orgId, then(4));
    expect((await tests.get(ctx, view.id)).status).toBe("running");
  });

  it("waits for a form that is off and says when its time has passed", async () => {
    const view = await plan({
      ending: { kind: "date", on: then(6).toISOString().slice(0, 10) },
    });
    await forms.deactivate(ctx, form.id);
    expect((await tests.get(ctx, view.id, then(4))).status).toBe("scheduled");
    expect(await tests.get(ctx, view.id, then(9))).toMatchObject({
      status: "draft",
      problem: "missed",
    });
  });
});

it("belongs to its organization", async () => {
  const view = await started();
  const { ctx: other } = await createTestOrganization();
  expect(await tests.list(other)).toEqual([]);
  await expect(tests.get(other, view.id)).rejects.toMatchObject({ code: "not_found" });
  await expect(tests.stop(other, view.id)).rejects.toMatchObject({ code: "not_found" });
});
