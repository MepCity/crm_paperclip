import { describe, expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../../access";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import type { RecordInput } from "../contract";
import type { RecordWriteEvent } from "../write-observer";
import { createFixtureRecordService } from "./index";
import { loadedStore } from "./open-store";
import { ScoringService } from "./scoring-service";

let next = 0;
const context = (role: OrgContext["role"] = "admin"): OrgContext => ({
  orgId: `scoring-org-${++next}`,
  orgSlug: "scoring",
  orgName: "Scoring",
  userId: "user-1",
  role,
});
const when = (field: string, comparator: string, value: unknown) => ({
  rows: [{ field, comparator, value }],
  pattern: "1",
});
const rule = (fields: Record<string, unknown> = {}) => ({
  name: "Fit",
  description: "",
  module: "Leads",
  active: true,
  fieldRules: [
    { id: "a", criteria: when("Company", "contains", "Steel"), points: 20 },
    { id: "b", criteria: when("Email", "is_empty", null), points: -5 },
  ],
  signalRules: [],
  ...fields,
});
const lead = (fields: RecordInput = {}) => ({ Last_Name: "Kaya", Company: "Steel Co", ...fields });

function setup() {
  const ctx = context();
  const records = createFixtureRecordService(ctx, { system: true });
  return { ctx, records, scoring: new ScoringService(ctx) };
}
/** Somebody whose profile hides one field of leads. */
const readerWithout = (ctx: OrgContext, field: string) =>
  createFixtureRecordService(ctx, {
    access: async () =>
      buildAccessSnapshot({
        orgId: ctx.orgId,
        userId: ctx.userId,
        version: 1,
        profile: { id: "p", kind: "standard", permissions: standardPermissions() },
        fieldRows: [{ module: "Leads", field, access: "hidden" }],
        roles: [{ id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false }],
        members: [{ userId: ctx.userId, roleId: "r", profileId: "p" }],
        groupMembers: [],
        defaults: [{ module: "Leads", level: "public_read" }],
        rules: [],
      }),
  });
const settled = async (scoring: ScoringService, id: string) => {
  for (;;) {
    const { run } = await scoring.get(id);
    if (run?.finishedAt) return run;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe("scoring rules", () => {
  it("add their fields without arranging the layout", async () => {
    const { records, scoring } = setup();
    await scoring.save(rule());
    const { layout, layoutArranged } = await records.getModule("Leads");
    expect(layout.flatMap(({ columns }) => columns.flat())).toContain("Score");
    expect(layoutArranged).toBeUndefined();
  });

  it("scores a record when it is written and never lets anybody type a score", async () => {
    const { records, scoring } = setup();
    await scoring.save(rule());
    const created = await records.create("Leads", lead());
    expect(created.fields).toMatchObject({ Score: 15, Positive_Score: 20, Negative_Score: -5 });
    const updated = await records.update("Leads", created.id, { Email: "a@example.com" });
    expect(updated.fields).toMatchObject({ Score: 20, Negative_Score: 0, Touch_Point_Score: 0 });
    await records.massUpdate("Leads", [created.id], { Company: "Wood Co" });
    expect((await records.get("Leads", created.id)).fields.Score).toBe(0);

    for (const name of ["Score", "Positive_Score", "Negative_Score", "Touch_Point_Score"]) {
      await expect(records.create("Leads", lead({ [name]: 90 }))).rejects.toThrow(ValidationError);
      await expect(records.update("Leads", created.id, { [name]: 90 })).rejects.toThrow(
        ValidationError,
      );
      await expect(records.massUpdate("Leads", [created.id], { [name]: 90 })).rejects.toThrow(
        ValidationError,
      );
    }
    const { fields } = await records.getModule("Leads");
    expect(fields.find((field) => field.apiName === "Score")).toMatchObject({
      dataType: "integer",
      readOnly: true,
    });
    expect(fields.some((field) => field.apiName === "Score" && field.custom)).toBe(false);
  });

  it("puts the scores in the section with the owner, spread over its columns", async () => {
    const { records, scoring } = setup();
    for (const module of ["Leads", "Contacts", "Accounts", "Deals"]) {
      const criteria = when("Description", "is_not_empty", null);
      const gap = ({ layout }: Awaited<ReturnType<typeof records.getModule>>) => {
        const home = layout.find(({ columns }) => columns.some((names) => names.includes("Owner")));
        const lengths = home?.columns.map((names) => names.length) ?? [];
        return Math.max(...lengths) - Math.min(...lengths);
      };
      const before = gap(await records.getModule(module));
      await scoring.save(
        rule({ name: module, module, fieldRules: [{ id: "a", criteria, points: 5 }] }),
      );
      const after = await records.getModule(module);
      const home = after.layout.find(({ columns }) =>
        columns.some((column) => column.includes("Owner")),
      );
      expect(home?.columns.flat()).toEqual(
        expect.arrayContaining(["Score", "Positive_Score", "Negative_Score"]),
      );
      expect(gap(after)).toBeLessThanOrEqual(Math.max(before, 1));
    }
  });

  it("filters, sorts, counts and sums by the score and shows no server mark", async () => {
    const { records, scoring } = setup();
    await scoring.save(rule());
    const high = await records.create("Leads", lead({ Email: "a@example.com" }));
    const low = await records.create("Leads", lead({ Company: "Wood" }));
    const page = await records.list("Leads", {
      viewId: "all-leads",
      filters: { field: "Score", comparator: "is_not_empty", value: null },
      sort: { field: "Score", order: "desc" },
      page: 1,
      perPage: 10,
    });
    expect(page.records.map((record) => record.id)).toEqual([high.id, low.id]);
    const all = await records.readAll("Leads", {
      fields: ["Score"],
      filters: { field: "Score", comparator: "greater_than", value: 10 },
    });
    expect(all.map((record) => record.id)).toEqual([high.id]);
    for (const record of [...page.records, ...all, high, await records.get("Leads", low.id)])
      expect(Object.keys(record.fields).filter((name) => name.startsWith("$"))).toEqual([]);
  });

  it("leaves older records alone until the rule is run", async () => {
    const { records, scoring } = setup();
    const old = await records.create("Leads", lead({ Company: "Steel Works" }));
    const saved = await scoring.save(rule());
    const before = await records.get("Leads", old.id);
    expect(before.fields.Score).toBeNull();
    await scoring.run(saved.id);
    const run = await settled(scoring, saved.id);
    expect(run.done).toBe(run.total);
    const after = await records.get("Leads", old.id);
    expect(after.fields.Score).toBe(15);
    expect(after.fields.Modified_Time).toBe(before.fields.Modified_Time);
  });

  it("keeps the points of a rule that is off and drops those of a deleted one", async () => {
    const { records, scoring } = setup();
    const first = await scoring.save(rule());
    const second = await scoring.save(
      rule({
        name: "City",
        fieldRules: [{ id: "a", criteria: when("City", "equal", "Van"), points: 7 }],
      }),
    );
    const { id } = await records.create("Leads", lead({ City: "Van" }));
    const score = async () => (await records.get("Leads", id)).fields.Score;
    expect(await score()).toBe(22);
    expect(await records.ruleScores("Leads", id)).toMatchObject([
      { ruleName: "Fit", positive: 20, negative: -5 },
      { ruleName: "City", positive: 7, negative: 0 },
    ]);
    await scoring.setActive(first.id, false);
    await records.update("Leads", id, { Company: "Wood", City: "Muş" });
    expect(await score()).toBe(15);
    await expect(scoring.run(first.id)).rejects.toThrow(ConflictError);
    await scoring.remove(first.id);
    expect(await score()).toBe(0);
    await scoring.remove(second.id);
    expect(await score()).toBeNull();
  });

  it("counts calls, meetings, tasks and campaigns, also after they change or go", async () => {
    const { records, scoring } = setup();
    await scoring.save(
      rule({
        fieldRules: [],
        signalRules: [
          { id: "a", signal: "call_received", points: 10 },
          { id: "b", signal: "call_missed", points: -3 },
          { id: "c", signal: "task_completed", points: 4 },
          { id: "d", signal: "meeting_added", points: 6 },
          { id: "e", signal: "campaign_responded", points: 8 },
        ],
      }),
    );
    const person = await records.create("Leads", lead());
    const other = await records.create("Leads", lead());
    const who = { module: "Leads", id: person.id };
    const scores = async (id = person.id) => {
      const { fields } = await records.get("Leads", id);
      return [fields.Score, fields.Touch_Point_Positive_Score, fields.Touch_Point_Negative_Score];
    };
    const call = (Call_Type: string) =>
      records.create("Calls", {
        Subject: "Call",
        Call_Type,
        Call_Start_Time: "2026-01-05T09:00:00Z",
        Call_Duration: "02:00",
        Who_Id: who,
      });
    const received = await call("Inbound");
    await call("Missed");
    expect(await scores()).toEqual([7, 10, -3]);
    const task = await records.create("Tasks", { Subject: "Offer", Who_Id: who });
    expect(await scores()).toEqual([7, 10, -3]);
    await records.update("Tasks", task.id, { Status: "Completed" });
    expect(await scores()).toEqual([11, 14, -3]);
    await records.update("Tasks", task.id, { Who_Id: { module: "Leads", id: other.id } });
    expect(await scores()).toEqual([7, 10, -3]);
    expect(await scores(other.id)).toEqual([4, 4, 0]);
    await records.create("Events", {
      Event_Title: "Visit",
      Meeting_Venue__s: "In-office",
      Start_DateTime: "2026-01-06T09:00:00Z",
      End_DateTime: "2026-01-06T10:00:00Z",
      Participants: [{ type: "lead", id: other.id, name: "Kaya", email: null }],
    });
    expect(await scores(other.id)).toEqual([10, 10, 0]);
    await records.delete("Calls", [received.id]);
    expect(await scores()).toEqual([-3, 0, -3]);
    const [binned] = (await records.recycleBin.list()).entries;
    await records.recycleBin.restore([String(binned?.id)]);
    expect(await scores()).toEqual([7, 10, -3]);
  });

  it("counts a web form submission that made the person or was merged into them", async () => {
    const { ctx, records, scoring } = setup();
    await scoring.save(
      rule({ fieldRules: [], signalRules: [{ id: "a", signal: "webform_submitted", points: 12 }] }),
    );
    const form = createFixtureRecordService(ctx, {
      actor: {
        kind: "webform",
        createdBy: ctx.userId,
        formId: "form-1",
        versionId: "v1",
        formName: "Contact us",
        module: "Leads",
      },
    });
    const { id } = await form.create("Leads", lead({ Owner: ctx.userId }));
    expect((await records.get("Leads", id)).fields.Score).toBe(12);
    await records.update("Leads", id, { City: "Van" }, { webformSubmission: { formName: "F" } });
    expect((await records.get("Leads", id)).fields.Score).toBe(24);
  });

  it("is right after a delete and restore, a merge, a copy and a conversion", async () => {
    const { records, scoring } = setup();
    await scoring.save(rule());
    await scoring.save(
      rule({
        name: "People",
        module: "Contacts",
        fieldRules: [{ id: "a", criteria: when("Email", "is_not_empty", null), points: 9 }],
        signalRules: [{ id: "b", signal: "call_received", points: 2 }],
      }),
    );
    const master = await records.create("Leads", lead());
    const duplicate = await records.create("Leads", lead({ Email: "b@example.com" }));
    const merged = await records.merge("Leads", {
      masterId: master.id,
      duplicateIds: [duplicate.id],
      values: { Email: "b@example.com" },
    });
    expect(merged.fields.Score).toBe(20);
    const copied = await records.create("Leads", lead({ Company: "Wood" }), {
      cloneFrom: master.id,
    });
    expect(copied.fields.Score).toBe(-5);
    await records.create("Calls", {
      Subject: "Call",
      Call_Type: "Inbound",
      Call_Start_Time: "2026-01-05T09:00:00Z",
      Call_Duration: "02:00",
      Who_Id: { module: "Leads", id: master.id },
    });
    const { contactId } = await records.convertLead(master.id, {
      contact: { create: { Last_Name: "Kaya" } },
    });
    expect((await records.get("Contacts", String(contactId))).fields.Score).toBe(11);
  });

  it("hides the score, and what it is made of, from who may not see the field", async () => {
    const { ctx, records, scoring } = setup();
    await scoring.save(rule());
    const { id } = await records.create("Leads", lead());
    const reader = readerWithout(ctx, "Score");
    expect((await reader.get("Leads", id)).fields).not.toHaveProperty("Score");
    expect(await reader.ruleScores("Leads", id)).toEqual([]);
    await expect(
      reader.count("Leads", {
        viewId: "all-leads",
        filters: { field: "Score", comparator: "greater_than", value: 1 },
      }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("shows the whole score to who may not see a field that gives points", async () => {
    const { ctx, records, scoring } = setup();
    await scoring.save(rule());
    const { id } = await records.create("Leads", lead());
    const { fields } = await readerWithout(ctx, "Email").get("Leads", id);
    expect(fields).not.toHaveProperty("Email");
    expect(fields).toMatchObject({ Score: 15, Negative_Score: -5 });
  });

  it("tells the write observer the new and the old score", async () => {
    const ctx = context();
    const heard: RecordWriteEvent[] = [];
    const records = createFixtureRecordService(ctx, {
      system: true,
      writeObserver: {
        assertEditable: async () => {},
        afterWrite: async (event) => void heard.push(event),
      },
    });
    const { id } = await records.create("Leads", lead());
    await new ScoringService(ctx).save(rule());
    await records.update("Leads", id, { City: "Van" });
    await records.massUpdate("Leads", [id], { Company: "Wood" });
    expect(heard.map((event) => event.record.fields.Score)).toEqual([undefined, 15, -5]);
    expect(heard.map((event) => event.previous?.fields.Score)).toEqual([undefined, null, 15]);
    expect(JSON.stringify(heard)).not.toContain("$scores");
  });

  it("refuses a rule that could not work", async () => {
    const { scoring, records } = setup();
    const refused = async (input: unknown, field: string) =>
      expect(scoring.save(input)).rejects.toMatchObject({
        fieldErrors: { [field]: [expect.any(String)] },
      });
    const [first] = rule().fieldRules;
    await refused(rule({ name: "" }), "name");
    await refused(rule({ name: "x".repeat(26) }), "name");
    await refused(rule({ fieldRules: [] }), "rules");
    for (const points of [0, 101, -101, 1.5])
      await refused(rule({ fieldRules: [{ ...first, points }] }), "fieldRules.0.points");
    await refused(rule({ fieldRules: [first, { ...first, id: "z" }] }), "fieldRules.1.criteria");
    await refused(
      rule({ fieldRules: [{ ...first, criteria: when("Nothing", "equal", "x") }] }),
      "fieldRules.0.criteria",
    );
    await refused(
      rule({
        module: "Deals",
        fieldRules: [],
        signalRules: [{ id: "a", signal: "call_made", points: 5 }],
      }),
      "signalRules",
    );
    const saved = await scoring.save(rule());
    await refused(rule({ name: "FIT" }), "name");
    await refused(
      rule({
        name: "Self",
        fieldRules: [{ ...first, criteria: when("Score", "greater_than", 1) }],
      }),
      "fieldRules.0.criteria",
    );
    await expect(scoring.save(rule({ name: "A" }), { id: saved.id, revision: 9 })).rejects.toThrow(
      ConflictError,
    );
    expect((await scoring.clone(saved.id)).name).toBe("Fit 2");
    expect((await records.create("Leads", lead())).fields.Score).toBe(15);
    await expect(scoring.get("gone")).rejects.toThrow(NotFoundError);
  });

  it("belongs to administrators and to one organization", async () => {
    const { ctx, scoring } = setup();
    const saved = await scoring.save(rule());
    const member = new ScoringService({ ...ctx, role: "member" });
    for (const attempt of [
      () => member.list(),
      () => member.save(rule({ name: "B" })),
      () => member.setActive(saved.id, false),
      () => member.clone(saved.id),
      () => member.run(saved.id),
      () => member.remove(saved.id),
    ])
      await expect(attempt()).rejects.toThrow(ForbiddenError);
    const elsewhere = setup();
    expect(await elsewhere.scoring.list()).toEqual([]);
    expect((await elsewhere.records.create("Leads", lead())).fields).not.toHaveProperty("Score");
  });

  it("scores 50,000 records in the background while others go on working", async () => {
    const { ctx, records, scoring } = setup();
    await records.count("Leads", { viewId: "all-leads" });
    const store = loadedStore(ctx.orgId);
    const leads = store?.modules.get("Leads");
    const [sample] = leads?.records.values() ?? [];
    if (!store || !leads || !sample) throw new Error("No records.");
    const many = new Map(leads.records);
    for (let index = 0; index < 50_000; index++) {
      const id = String(900_000_000_000 + index);
      many.set(id, { id, fields: { ...sample.fields, id, Company: `Steel ${index}` } });
    }
    store.modules = new Map(store.modules).set("Leads", { ...leads, records: many });
    const saved = await scoring.save(
      rule({ signalRules: [{ id: "s", signal: "call_received", points: 1 }] }),
    );
    await scoring.run(saved.id);
    let longest = 0;
    let last = performance.now();
    const beat = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 5);
    const between = await records.create("Leads", lead({ Company: "Steel now" }));
    const run = await settled(scoring, saved.id);
    clearInterval(beat);
    expect(between.fields.Positive_Score).toBe(20);
    expect(run.done).toBeGreaterThanOrEqual(50_000);
    expect((await records.get("Leads", "900000049999")).fields.Positive_Score).toBe(20);
    expect(longest).toBeLessThan(1_500);
  }, 60_000);
});
