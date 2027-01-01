import { sql } from "drizzle-orm";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { ApprovalService } from "../approvals";
import { removeApp } from "../apps";
import {
  complianceSettings,
  saveComplianceSettings,
  saveHealthSettings,
  setStopped,
} from "../compliance";
import { NO_HEALTH } from "../compliance/model";
import { addTestFields, fieldBase } from "../customization/test-fields";
import { EmailTemplateStore } from "../mail/templates";
import { getNotificationService } from "../notifications";
import type { RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { PARTNER_COMPANIES } from "../records/partners";
import { combineWriteObservers } from "../records/write-observer";
import {
  listMembers,
  saveBusinessHours,
  saveHoliday,
  saveHolidayList,
  setOrganizationTimeZone,
  withOrg,
} from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import {
  addAccessTestMember,
  addTestMember,
  createTestOrganization,
  installTestApps,
  setTestMailSending,
} from "../testing";
import { allView } from "../transfer/import";
import { pickOwner } from "./assignment";
import { automationTx, thresholdCalendar } from "./database";
import { AutomationEngine, MAX_CHAIN } from "./engine";
import {
  type AssignmentRuleInput,
  AUTOMATION_MODULES,
  type RuleAction,
  type WorkflowRuleInput,
} from "./model";
import type { RuleRecordsFactory } from "./records";
import { AutomationRules } from "./rules";
import { runDueRules } from "./testing";
import type { WebhookSender } from "./webhook";

const NOBODY = "00000000-0000-0000-0000-000000000000";
const IST = "Europe/Istanbul";

async function setup() {
  const { ctx } = await createTestOrganization();
  let clock = new Date("2026-12-22T09:00:00.000Z");
  const webhook = vi.fn<WebhookSender>(async () => ({ status: 200 }));
  const listMemberIds = async () => (await listMembers(ctx)).map((member) => member.userId);
  const approvals: ApprovalService = new ApprovalService({
    systemRecords: (at) => createFixtureRecordService(at, { system: true, listMemberIds }),
  });
  const ruleRecords: RuleRecordsFactory = (at, rule) => {
    const lock = (input: {
      module: string;
      ids: readonly string[];
      operation: "update" | "delete";
    }) =>
      approvals.assertEditable(
        { ...at, userId: NOBODY, role: "member" },
        input.module,
        input.ids,
        input.operation,
      );
    const service = createFixtureRecordService(at, {
      system: true,
      source: "automation",
      ...(rule ? { actorName: rule.name } : {}),
      listMemberIds,
      ...(rule
        ? {
            writeObserver: combineWriteObservers(
              { assertEditable: lock, afterWrite: async () => {} },
              rule.observer,
            ),
          }
        : {}),
    });
    return Object.assign(service, {
      assertUnlocked: (module: string, id: string) =>
        lock({ module, ids: [id], operation: "update" }),
    });
  };
  /** A new engine is what a restarted server has: everything else is in the database. */
  const start = (ownZone = false) => {
    const engine = new AutomationEngine({
      records: ruleRecords,
      webhook,
      taskNoticeSubject: () => "Task assigned",
      now: () => clock,
      ...(ownZone ? {} : { timeZone: async () => IST }),
    });
    return {
      engine,
      rules: new AutomationRules({
        engine,
        fields: async (at, module) => (await ruleRecords(at, null).getModule(module)).fields,
      }),
    };
  };
  const first = start();
  const records = (at: OrgContext = ctx, engine = first.engine, background = false) =>
    createFixtureRecordService(at, {
      system: true,
      listMemberIds,
      writeObserver: combineWriteObservers(
        approvals.writeObserver(at),
        engine.observer(at, { background }),
      ),
    });
  return {
    ctx,
    ...first,
    approvals,
    records,
    start,
    webhook,
    /** The worker's round at the current time, with a restarted server's engine if one is given. */
    due: (engine = first.engine) => runDueRules(engine, ctx.orgId, clock),
    at: (iso: string) => {
      clock = new Date(iso);
    },
    lead: (fields: RecordInput = {}, service = records()) =>
      service.create("Leads", {
        Last_Name: "Yılmaz",
        Company: "Mep",
        Owner: ctx.userId,
        ...fields,
      }),
  };
}

const rule = (values: Partial<WorkflowRuleInput> = {}): WorkflowRuleInput => ({
  module: "Leads",
  name: "Rule",
  description: "",
  active: true,
  trigger: { kind: "record", on: "create", repeat: true },
  branches: [{ criteria: null, actions: [set("Description", "set by rule")], scheduled: [] }],
  ...values,
});
const set = (
  field: string,
  value: Extract<RuleAction, { kind: "field_update" }>["value"],
): RuleAction => ({
  kind: "field_update",
  field,
  value,
});
const only = (...actions: RuleAction[]) => [{ criteria: null, actions, scheduled: [] }];
const equals = (field: string, value: string) => ({
  rows: [{ field, comparator: "equal" as const, value }],
  pattern: "1",
});
const edited = { kind: "record", on: "edit", repeat: true } as const;

describe("workflow rules", () => {
  it("updates the created record as the system and names the rule in its timeline", async () => {
    const { ctx, rules, records, lead } = await setup();
    const saved = await rules.saveWorkflow(ctx, rule({ name: "Welcome" }));
    const created = await lead();
    expect((await records().get("Leads", created.id)).fields.Description).toBe("set by rule");
    const history = await records().history.list("Leads", created.id, { perPage: 10 });
    expect(history.events[0]).toMatchObject({
      kind: "fields_updated",
      source: "automation",
      actor: { id: "system", name: "Welcome" },
    });
    expect(await rules.runs(ctx, saved.id)).toMatchObject([
      { trigger: "create", status: "done", recordId: created.id, actions: [{ state: "done" }] },
    ]);
  });

  it("tests and sets the fields an organization added, of every kind", async () => {
    const { ctx, rules, records, lead } = await setup();
    await addTestFields(ctx, "Leads");
    const product = await records().create("Products", { Product_Name: "Boiler" });
    const values = {
      Note: "N-1",
      Memo: "Long",
      Count: 4,
      Ratio: 2.5,
      Share: 12.5,
      Cost: 1250.75,
      Serial: "9007199254740993",
      Checked: false,
      Day: "2026-03-01",
      Moment: "2026-03-01T10:00:00.000Z",
      Choice: "b",
      Choices: ["x", "z"],
      Product: { module: "Products", id: product.id },
      Engineer: ctx.userId,
    };
    for (const wrong of [set("Choices", ["nope"]), set("Serial", "1,5"), set("Number", "K-1")])
      await expect(rules.saveWorkflow(ctx, rule({ branches: only(wrong) }))).rejects.toThrow();
    await rules.saveWorkflow(
      ctx,
      rule({
        branches: [
          {
            criteria: {
              rows: [
                { field: "Choice", comparator: "equal", value: "a" },
                { field: "Ratio", comparator: "greater_than", value: 1 },
                { field: "Choices", comparator: "equal", value: ["y"] },
              ],
              pattern: "1 and 2 and 3",
            },
            actions: [
              {
                kind: "create_task",
                subject: `Ask \${Engineer} about \${Choices} (\${Choice})`,
                dueInDays: null,
                priority: null,
                status: null,
                ownerId: null,
                description: "",
              },
              ...Object.entries(values).map(([field, value]) => set(field, value)),
            ],
            scheduled: [],
          },
        ],
      }),
    );
    const other = await lead({ Choice: "a", Ratio: 2 });
    expect((await records().get("Leads", other.id)).fields.Memo).toBeNull();
    const { id } = await lead({ Choice: "a", Ratio: 2, Choices: ["y"], Engineer: ctx.userId });
    expect((await records().get("Leads", id)).fields).toMatchObject(values);
    const tasks = await records().list("Tasks", { viewId: "all-tasks", page: 1, perPage: 10 });
    const [me] = await listMembers(ctx);
    expect(tasks.records.map((task) => task.fields.Subject)).toContain(
      `Ask ${me?.name} about y label (a label)`,
    );
  });

  it("runs the first condition that matches, with an OR pattern", async () => {
    const { ctx, rules, records, lead } = await setup();
    await rules.saveWorkflow(
      ctx,
      rule({
        branches: [
          {
            criteria: {
              rows: [
                { field: "Company", comparator: "contains", value: "mep" },
                { field: "Last_Name", comparator: "equal", value: "Kaya" },
                { field: "City", comparator: "equal", value: "İzmir" },
              ],
              pattern: "(1 and 2) or 3",
            },
            actions: [set("Description", "first")],
            scheduled: [],
          },
          { criteria: null, actions: [set("Description", "rest")], scheduled: [] },
        ],
      }),
    );
    const of = async (fields: RecordInput) =>
      (await records().get("Leads", (await lead(fields)).id)).fields.Description;
    expect(await of({ Last_Name: "Kaya" })).toBe("first");
    expect(await of({ City: "İzmir" })).toBe("first");
    expect(await of({ City: "Ankara" })).toBe("rest");
  });

  it("starts on real edits only and can be limited to the first one", async () => {
    const { ctx, rules, records, lead } = await setup();
    const every = await rules.saveWorkflow(
      ctx,
      rule({ name: "Every", trigger: edited, branches: only(set("City", "Bursa")) }),
    );
    const once = await rules.saveWorkflow(
      ctx,
      rule({
        name: "Once",
        trigger: { ...edited, repeat: false },
        branches: only({ kind: "add_tags", tags: ["Seen"] }),
      }),
    );
    const { id } = await lead();
    await records().update("Leads", id, { Company: "Mep" });
    expect(await rules.runs(ctx, every.id)).toHaveLength(0);
    await records().update("Leads", id, { Company: "A" });
    await records().update("Leads", id, { Company: "B" });
    expect(await rules.runs(ctx, every.id)).toHaveLength(2);
    expect(await rules.runs(ctx, once.id)).toHaveLength(1);
  });

  it("starts when chosen fields change to a value, also through mass update", async () => {
    const { ctx, rules, records, lead } = await setup();
    const { fields } = await records().getModule("Leads");
    const [from, to] = fields.find((field) => field.apiName === "Lead_Status")?.picklist ?? [];
    const saved = await rules.saveWorkflow(
      ctx,
      rule({
        trigger: {
          kind: "field",
          match: "any",
          fields: [{ field: "Lead_Status", to: to?.storedValue ?? "" }],
          repeat: true,
        },
      }),
    );
    const a = await lead();
    const b = await lead();
    await records().massUpdate("Leads", [a.id, b.id], { Lead_Status: from?.storedValue ?? "" });
    expect(await rules.runs(ctx, saved.id)).toHaveLength(0);
    await records().massUpdate("Leads", [a.id, b.id], { Lead_Status: to?.storedValue ?? "" });
    const runs = await rules.runs(ctx, saved.id);
    expect(runs.map((run) => run.recordId).sort()).toEqual([a.id, b.id].sort());
    expect(runs.every((run) => run.trigger === "field" && run.status === "done")).toBe(true);
  });

  it("starts for a formula only when its result changed, whenever the field was made", async () => {
    const { ctx, rules, records, lead } = await setup();
    const old = await lead({ Annual_Revenue: 100 });
    await addTestFields(ctx, "Leads", [
      {
        ...{ ...fieldBase, readOnly: true, massUpdate: false },
        ...{ apiName: "Double", label: "Double", dataType: "double" },
        formula: { expression: `\${Annual_Revenue} * 2`, blank: "zero" },
      },
    ]);
    const late = await lead({ Annual_Revenue: 100 });
    const note = (values: Partial<WorkflowRuleInput>) =>
      rules.saveWorkflow(ctx, rule({ ...values, branches: only(set("City", "Bursa")) }));
    const any = await note({ name: "Any", trigger: edited });
    const double = await note({
      name: "Double",
      trigger: { kind: "field", match: "any", fields: [{ field: "Double" }], repeat: true },
    });
    const counts = async () => [
      (await rules.runs(ctx, any.id)).length,
      (await rules.runs(ctx, double.id)).length,
    ];
    await records().update("Leads", old.id, { Company: "Mep" });
    await records().update("Leads", late.id, { Company: "Mep" });
    expect(await counts()).toEqual([0, 0]);
    await records().update("Leads", old.id, { Company: "Other" });
    await records().update("Leads", late.id, { Company: "Other" });
    expect(await counts()).toEqual([2, 0]);
    await records().update("Leads", old.id, { Annual_Revenue: 200 });
    await records().update("Leads", late.id, { Annual_Revenue: 200 });
    expect(await counts()).toEqual([4, 2]);
    await records().massUpdate("Leads", [old.id, late.id], { Annual_Revenue: 300 });
    expect(await counts()).toEqual([6, 4]);
  });

  it("starts once for a change inside the rows of a field, and for no other save", async () => {
    const { ctx, rules, records, engine, at, due } = await setup();
    const of = async (module: string, values: RecordInput) => ({
      module,
      id: (await records().create(module, values)).id,
    });
    const line = {
      Product_Name: await of("Products", { Product_Name: "Boiler", Unit_Price: 100 }),
      ...{ Quantity: 1, List_Price: 100, Description: "First" },
    };
    const order = {
      Subject: "Order",
      Account_Name: await of("Accounts", { Account_Name: "Acme" }),
      Ordered_Items: [line],
    };
    const { id } = await of("Sales_Orders", order);
    const save = (values: Partial<WorkflowRuleInput>) =>
      rules.saveWorkflow(ctx, rule({ module: "Sales_Orders", ...values }));
    const saved = [
      await save({ name: "Any", trigger: edited, branches: only(set("Carrier", "FedEX")) }),
      await save({
        name: "Lines",
        trigger: {
          ...{ kind: "field", match: "any", repeat: true },
          fields: [{ field: "Ordered_Items" }],
        },
      }),
      await save({
        name: "Later",
        trigger: edited,
        branches: [
          {
            ...{ criteria: null, actions: [] },
            scheduled: [
              {
                ...{ id: "later", amount: 2, unit: "hours", from: "trigger", direction: "after" },
                actions: [set("Description", "later")],
              },
            ],
          },
        ],
      }),
    ];
    const counts = async () =>
      Promise.all(saved.map(async (one) => (await rules.runs(ctx, one.id)).length));
    const write = (values: RecordInput) => records().update("Sales_Orders", id, values);

    await write({ Ordered_Items: [line] });
    await write(order);
    expect(await counts()).toEqual([0, 0, 0]);
    await write({ Ordered_Items: [{ ...line, Description: "Second" }] });
    // "Any" and "Lines" also change the record, which the others see once in the same chain.
    const after = await counts();
    expect(after[1]).toBe(1);
    expect((await records().get("Sales_Orders", id)).fields).toMatchObject({
      Carrier: "FedEX",
      Description: "set by rule",
    });
    // Now the actions find their own values in place, so each rule starts once per save.
    await write({ Ordered_Items: [{ ...line, Description: "Third" }] });
    const again = await counts();
    expect(again.map((count, index) => count - (after[index] ?? 0))).toEqual([1, 1, 1]);
    await write({ Ordered_Items: [{ ...line, Description: "Third" }] });
    expect(await counts()).toEqual(again);
    expect((await engine.upcoming(ctx.orgId, "Sales_Orders", id)).length).toBeGreaterThan(0);
    at("2026-12-22T11:00:00.000Z");
    await due();
    await due();
    expect(await engine.upcoming(ctx.orgId, "Sales_Orders", id)).toEqual([]);
    expect((await counts())[1]).toBe(again[1]);
  });

  it("alerts only the assignee of a checked workflow task, excluding the acting user", async () => {
    const { ctx, rules, lead } = await setup();
    vi.stubEnv("GMAIL_TEST_ORIGIN", "http://127.0.0.1:8810");
    onTestFinished(() => void vi.unstubAllEnvs());
    await setTestMailSending(ctx);
    const owner = await addTestMember(ctx, "member");
    const action = {
      kind: "create_task",
      subject: "Follow up",
      dueInDays: null,
      priority: null,
      status: null,
      ownerId: owner.user.id,
      description: "",
    } as const;
    await rules.saveWorkflow(
      ctx,
      rule({
        branches: only(
          action,
          { ...action, subject: "Opted out", notifyAssignee: false },
          { ...action, subject: "Opted in", notifyAssignee: true, ownerId: null },
          { ...action, subject: "Own task", ownerId: ctx.userId, notifyAssignee: true },
        ),
      }),
    );
    await lead({ Owner: owner.user.id });
    const notices = getNotificationService();
    const { items } = await notices.list(owner.ctx, { kind: "task_assigned" });
    expect(items).toMatchObject([
      { subject: { recordModule: "Tasks" }, actor: { id: ctx.userId } },
    ]);
    expect((await notices.list(ctx, { kind: "task_assigned" })).items).toEqual([]);
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`
      SELECT m.subject, m.to_list FROM mail_outbox o
      JOIN mail_messages m ON m.organization_id = o.organization_id AND m.id = o.message_id
      WHERE o.organization_id = ${ctx.orgId} AND o.status = 'queued'`),
    );
    expect(rows).toEqual([{ subject: "Task assigned", to_list: [{ address: owner.user.email }] }]);
  });

  it("creates the task, tags, owner and notification it promises", async () => {
    const { ctx, rules, records, lead } = await setup();
    const other = await addTestMember(ctx, "member");
    const saved = await rules.saveWorkflow(
      ctx,
      rule({
        branches: only(
          {
            kind: "create_task",
            subject: "Call ${Last_Name}",
            dueInDays: 2,
            priority: null,
            status: null,
            ownerId: null,
            description: "",
          },
          { kind: "add_tags", tags: ["Hot", "VIP"] },
          { kind: "assign_owner", to: { kind: "user", id: other.user.id } },
          {
            kind: "notification",
            recipients: [{ kind: "user", id: other.user.id }],
            message: "New lead ${Last_Name}",
          },
        ),
      }),
    );
    const { id } = await lead();
    const record = await records().get("Leads", id);
    expect(record.fields.Owner).toBe(other.user.id);
    expect((await records().tags.listRecordTags("Leads", id)).map((tag) => tag.name)).toEqual([
      "Hot",
      "VIP",
    ]);
    const view = (await records().listViews("Tasks")).find(({ criteria }) => !criteria);
    const tasks = await records().list("Tasks", {
      viewId: view?.id ?? "",
      page: 1,
      perPage: 10,
      filters: { field: "Subject", comparator: "equal", value: "Call Yılmaz" },
    });
    expect(tasks.records).toMatchObject([
      { fields: { Due_Date: "2026-12-24", Who_Id: { module: "Leads", id }, Owner: ctx.userId } },
    ]);
    const { items } = await getNotificationService().list(other.ctx);
    expect(items).toMatchObject([
      {
        kind: "workflow_rule",
        subject: { message: "New lead Yılmaz", recordModule: "Leads", recordId: id },
      },
    ]);
    expect((await rules.runs(ctx, saved.id))[0]?.actions.map((step) => step.state)).toEqual([
      "done",
      "done",
      "done",
      "done",
    ]);
  });

  it("counts the days of a task without the weekend when it says working days", async () => {
    const { rules, ctx, records, lead } = await setup();
    const task = { kind: "create_task", dueInDays: 4, priority: null, status: null } as const;
    await rules.saveWorkflow(
      ctx,
      rule({
        branches: only(
          { ...task, subject: "All days", ownerId: null, description: "" },
          {
            ...{ ...task, dueUnit: "business_days", subject: "Working days" },
            ...{ ownerId: null, description: "" },
          },
        ),
      }),
    );
    await lead();
    const view = (await records().listViews("Tasks")).find(({ criteria }) => !criteria);
    const tasks = await records().list("Tasks", { viewId: view?.id ?? "", page: 1, perPage: 10 });
    const due = Object.fromEntries(
      tasks.records.map(({ fields }) => [fields.Subject, fields.Due_Date]),
    );
    // Four days after Tuesday 22 December is a Saturday.
    expect(due).toMatchObject({ "All days": "2026-12-26", "Working days": "2026-12-28" });
  });

  it("keeps the record and does the other actions when one fails", async () => {
    const { ctx, rules, records, lead } = await setup();
    const leaving = await addTestMember(ctx, "member");
    const saved = await rules.saveWorkflow(
      ctx,
      rule({
        branches: only(
          set("City", "Bursa"),
          { kind: "assign_owner", to: { kind: "user", id: NOBODY } },
          set("Description", "after the failure"),
        ),
      }),
    );
    expect(leaving.user.id).not.toBe(NOBODY);
    const { id } = await lead();
    expect((await records().get("Leads", id)).fields).toMatchObject({
      City: "Bursa",
      Owner: ctx.userId,
      Description: "after the failure",
    });
    expect(await rules.runs(ctx, saved.id)).toMatchObject([
      {
        status: "failed",
        actions: [
          { state: "done" },
          { state: "failed", reason: "error", detail: expect.stringContaining("Owner") },
          { state: "done" },
        ],
      },
    ]);
  });

  it("lets an e-mail use a template the person may use, of the rule's module", async () => {
    const { ctx, rules, lead } = await setup();
    const store = new EmailTemplateStore(ctx);
    const make = (values: object) =>
      store.create({ module: "Leads", name: "Welcome", subject: "Hi", ...values });
    const welcome = await make({ bodyHtml: '<div data-block="page"></div>' });
    const using = (templateId?: string) =>
      rule({
        branches: only({
          kind: "email",
          recipients: [{ kind: "record_owner" }],
          subject: "",
          body: "",
          ...(templateId ? { templateId } : {}),
        }),
      });
    const saved = await rules.saveWorkflow(ctx, using(welcome.id));
    expect(saved.branches[0]?.actions[0]).toMatchObject({ templateId: welcome.id });
    expect((await store.get(welcome.id)).isAssociated).toBe(true);
    await lead();
    // Still honest: a template does not make the message sent.
    expect(await rules.runs(ctx, saved.id)).toMatchObject([
      { status: "not_sent", actions: [{ state: "not_sent", reason: "no_mail_account" }] },
    ]);

    const other = await addAccessTestMember(ctx, { profile: "administrator" });
    const wrong = [
      (await make({ module: "Deals" })).id,
      (await make({ status: "draft" })).id,
      crypto.randomUUID(),
      (await new EmailTemplateStore(other.ctx).create({ module: "Leads", name: "Private" })).id,
    ];
    for (const id of wrong)
      await expect(rules.saveWorkflow(ctx, { ...using(id), name: "Other" })).rejects.toMatchObject({
        fieldErrors: { "branches.0.actions": ["email_template"] },
      });
    await expect(rules.saveWorkflow(ctx, using())).rejects.toMatchObject({ code: "validation" });

    // Another administrator can change the rule without seeing its template.
    const renamed = await rules.saveWorkflow(
      other.ctx,
      { ...using(welcome.id), name: "Renamed" },
      saved,
    );
    expect(renamed.name).toBe("Renamed");
    await store.delete(welcome.id);
    await expect(rules.saveWorkflow(ctx, using(welcome.id), renamed)).rejects.toMatchObject({
      fieldErrors: { "branches.0.actions": ["email_template"] },
    });
  });

  it("never reports e-mail or a switched-off webhook as sent", async () => {
    const { ctx, rules, lead, webhook } = await setup();
    const saved = await rules.saveWorkflow(
      ctx,
      rule({
        branches: only(
          { kind: "email", recipients: [{ kind: "record_owner" }], subject: "Hi", body: "" },
          { kind: "webhook", method: "POST", url: "https://example.com/h", fields: ["Company"] },
        ),
      }),
    );
    await lead();
    expect(await rules.runs(ctx, saved.id)).toMatchObject([
      {
        status: "not_sent",
        actions: [
          { state: "not_sent", reason: "no_mail_account" },
          { state: "not_sent", reason: "delivery_off" },
        ],
      },
    ]);
    expect(webhook).not.toHaveBeenCalled();
    const member = await addAccessTestMember(ctx);
    await expect(rules.setWebhooksEnabled(member.ctx, true)).rejects.toMatchObject({
      code: "forbidden",
    });
    await rules.setWebhooksEnabled(ctx, true);
    const { id } = await lead();
    expect(webhook).toHaveBeenCalledExactlyOnceWith({
      method: "POST",
      url: "https://example.com/h",
      payload: { module: "Leads", id, Company: "Mep" },
    });
  });

  it("hands no health data and no locked record to a webhook", async () => {
    const { ctx, rules, records, lead, webhook } = await setup();
    await lead();
    await addTestFields(ctx, "Leads", [
      { ...fieldBase, apiName: "Pulse", label: "Pulse", dataType: "integer", health: true },
    ]);
    const saved = await rules.saveWorkflow(
      ctx,
      rule({
        trigger: { kind: "record", on: "edit", repeat: true },
        branches: only({
          ...{ kind: "webhook", method: "POST", url: "https://example.com/h" },
          fields: ["Company", "Pulse"],
        }),
      }),
    );
    await rules.setWebhooksEnabled(ctx, true);
    const { id } = await lead({ Pulse: 61 });
    await records().update("Leads", id, { City: "Bursa" });
    expect(webhook.mock.lastCall?.[0].payload).toEqual({
      ...{ module: "Leads", id, Company: "Mep", Pulse: 61 },
    });
    const { revision: _, ...off } = NO_HEALTH;
    await saveHealthSettings(ctx, { ...off, enabled: true, thirdParty: true }, 0);
    await records().update("Leads", id, { City: "İzmir" });
    expect(webhook.mock.lastCall?.[0].payload).toEqual({ module: "Leads", id, Company: "Mep" });

    const { revision, ...compliance } = await complianceSettings(ctx);
    await saveComplianceSettings(
      ctx,
      { ...compliance, enabled: true, modules: ["Leads"] },
      revision,
    );
    await setStopped(ctx, "Leads", id, true);
    await records().update("Leads", id, { City: "Van" });
    expect(webhook).toHaveBeenCalledTimes(2);
    expect((await rules.runs(ctx, saved.id))[0]).toMatchObject({
      actions: [{ state: "not_sent", reason: "processing_stopped" }],
    });
  });

  it("respects an open approval even when an administrator triggered the rule", async () => {
    const { ctx, rules, records, lead, approvals } = await setup();
    const approver = await addTestMember(ctx, "member");
    const process = await approvals.processes.create(ctx, "approval", {
      name: "All leads",
      module: "Leads",
      trigger: "create",
      steps: [
        { name: "Step", approvers: { kind: "users", refs: [approver.user.id] }, rule: "any" },
      ],
    });
    await approvals.processes.update(ctx, "approval", process.id, { active: true });
    const saved = await rules.saveWorkflow(ctx, rule());
    const { id } = await lead();
    expect((await records().get("Leads", id)).fields.Description ?? null).toBeNull();
    expect(await rules.runs(ctx, saved.id)).toMatchObject([
      { status: "failed", actions: [{ state: "failed", reason: "approval_lock" }] },
    ]);
  });

  it("reads days in conditions, dates and texts in the organization's zone", async () => {
    const { ctx, start, records, at, due } = await setup();
    await setOrganizationTimeZone(ctx, { timeZone: "America/New_York" });
    const { engine, rules } = start(true);
    // 02:00 UTC on the 23rd is still the evening of the 22nd in New York.
    at("2026-12-23T02:00:00.000Z");
    await rules.saveWorkflow(ctx, {
      ...rule({ name: "Today" }),
      module: "Deals",
      branches: [
        {
          criteria: {
            rows: [{ field: "Closing_Date", comparator: "equal", value: "2026-12-22" }],
            pattern: "1",
          },
          actions: [
            {
              kind: "create_task",
              subject: "${Amount} until ${Closing_Date}",
              dueInDays: 0,
              priority: null,
              status: null,
              ownerId: null,
              description: "",
            },
          ],
          scheduled: [],
        },
      ],
    });
    const reminder = await rules.saveWorkflow(ctx, {
      ...rule({ name: "Morning" }),
      module: "Deals",
      trigger: {
        kind: "date",
        field: "Closing_Date",
        amount: 0,
        unit: "days",
        direction: "on",
        time: "09:00",
        recurrence: "once",
      },
    });
    const service = records(ctx, engine);
    const view = await allView(service, "Tasks");
    const account = await service.create("Accounts", { Account_Name: "Zone", Owner: ctx.userId });
    const { fields } = await service.getModule("Deals");
    const deal = {
      Account_Name: { module: "Accounts", id: account.id },
      Stage: fields.find(({ apiName }) => apiName === "Stage")?.picklist?.[0]?.storedValue ?? null,
      Owner: ctx.userId,
    };
    await service.create("Deals", {
      ...deal,
      Deal_Name: "Zone",
      Amount: 2500.5,
      Closing_Date: "2026-12-22",
    });
    const later = await service.create("Deals", {
      ...deal,
      Deal_Name: "Later",
      Closing_Date: "2026-12-24",
    });
    const { records: tasks } = await service.list("Tasks", {
      viewId: view.id,
      page: 1,
      perPage: 100,
      filters: { field: "Subject", comparator: "starts_with", value: "2.500,5" },
    });
    expect(tasks.map(({ fields }) => [fields.Subject, fields.Due_Date])).toEqual([
      ["2.500,5 until 22.12.2026", "2026-12-22"],
    ]);

    // Moving the organization to Istanbul moves the morning, eight hours earlier in the winter.
    await setOrganizationTimeZone(ctx, { timeZone: IST });
    await engine.daysChanged(ctx.orgId);
    at("2026-12-24T05:59:00.000Z");
    await due();
    // The organization's sample deals have closing dates too.
    const ran = async () =>
      (await rules.runs(ctx, reminder.id)).filter(({ recordId }) => recordId === later.id).length;
    expect(await ran()).toBe(0);
    at("2026-12-24T06:00:30.000Z");
    await due();
    expect(await ran()).toBe(1);
  });

  it("counts business days with the organization's working week and holidays", async () => {
    // The clock of these tests starts on Tuesday, 22 December 2026, 09:00 UTC.
    const { ctx, rules, lead } = await setup();
    await saveBusinessHours(ctx, {
      weekStartsOn: 1,
      workDays: [1, 2, 3, 4],
      workStart: "09:00",
      workEnd: "17:00",
    });
    const listId = await saveHolidayList(ctx, { name: "Holidays" });
    await saveHoliday(ctx, { listId, date: "2026-12-24", name: "Holiday" });
    const saved = await rules.saveWorkflow(
      ctx,
      rule({
        branches: [
          {
            criteria: null,
            actions: [],
            scheduled: [
              {
                id: "later",
                amount: 3,
                unit: "business_days",
                from: "trigger",
                direction: "after",
                actions: [set("Description", "three business days later")],
              },
            ],
          },
        ],
      }),
    );
    await lead();
    // Wednesday, then not Thursday the 24th nor Friday to Sunday, but Monday and Tuesday.
    expect(await rules.runs(ctx, saved.id)).toMatchObject([
      { status: "scheduled", dueAt: "2026-12-29T09:00:00.000Z" },
    ]);
  });

  it("does not loop when rules trigger each other", async () => {
    const { ctx, rules, records, lead } = await setup();
    const a = await rules.saveWorkflow(
      ctx,
      rule({ name: "A", trigger: edited, branches: only(set("City", "A")) }),
    );
    const b = await rules.saveWorkflow(
      ctx,
      rule({ name: "B", trigger: edited, branches: only(set("City", "B")) }),
    );
    const { id } = await lead();
    await records().update("Leads", id, { Company: "changed" });
    const total = (await rules.runs(ctx, a.id)).length + (await rules.runs(ctx, b.id)).length;
    // A runs, its change starts B, whose change may not start A again. B then finds its own value
    // in place already.
    expect(total).toBe(3);
    expect((await records().get("Leads", id)).fields.City).toBe("B");
  });

  it("stops a chain of different rules at the limit and says so", async () => {
    const { ctx, rules, records, lead } = await setup();
    const saved = [];
    for (let index = 0; index <= MAX_CHAIN; index++)
      saved.push(
        await rules.saveWorkflow(
          ctx,
          rule({
            name: `Link ${index}`,
            trigger: {
              ...edited,
              kind: "field",
              match: "any",
              fields: [{ field: "City", to: `${index}` }],
            } as never,
            branches: only(set("City", `${index + 1}`)),
          }),
        ),
      );
    const { id } = await lead();
    await records().update("Leads", id, { City: "0" });
    expect((await records().get("Leads", id)).fields.City).toBe(String(MAX_CHAIN));
    expect(await rules.runs(ctx, saved.at(-1)?.id ?? "")).toMatchObject([
      { status: "skipped", reason: "loop_limit" },
    ]);
  });

  it("runs once when the same event is delivered twice", async () => {
    const { ctx, rules, engine, lead } = await setup();
    const { id, fields } = await lead();
    const saved = await rules.saveWorkflow(ctx, rule());
    const event = {
      eventId: crypto.randomUUID(),
      module: "Leads",
      kind: "create" as const,
      record: { id, fields },
      previous: undefined,
      label: "Yılmaz",
    };
    await Promise.all([
      engine.observer(ctx).afterWrite(event),
      engine.observer(ctx).afterWrite(event),
    ]);
    await engine.observer(ctx).afterWrite(event);
    expect(await rules.runs(ctx, saved.id)).toHaveLength(1);
  });

  it("runs for notes added to a record and for deleted records", async () => {
    const { ctx, rules, records, lead } = await setup();
    const noted = await rules.saveWorkflow(ctx, rule({ name: "Noted", trigger: { kind: "note" } }));
    const task: RuleAction = {
      kind: "create_task",
      subject: "Deleted ${Last_Name}",
      dueInDays: null,
      priority: null,
      status: null,
      ownerId: null,
      description: "",
    };
    const deleted = await rules.saveWorkflow(
      ctx,
      rule({
        name: "Deleted",
        trigger: { kind: "record", on: "delete", repeat: true },
        branches: [{ criteria: equals("City", "Bursa"), actions: [task], scheduled: [] }],
      }),
    );
    const { id } = await lead({ City: "Bursa" });
    await records().create("Notes", {
      Note_Content: "hello",
      Parent_Id: { module: "Leads", id },
    });
    expect(await rules.runs(ctx, noted.id)).toMatchObject([{ trigger: "note", status: "done" }]);
    const kept = await lead({ City: "Ankara" });
    await records().delete("Leads", [id, kept.id]);
    expect(await rules.runs(ctx, deleted.id)).toMatchObject([
      { trigger: "delete", status: "done", recordId: id, recordLabel: "Yılmaz" },
    ]);
    await expect(
      rules.saveWorkflow(ctx, rule({ trigger: { kind: "record", on: "delete", repeat: true } })),
    ).rejects.toMatchObject({ fieldErrors: { "branches.0.actions.0": ["deleted_record"] } });
  });

  it("does scheduled actions after a restart, unless the record no longer matches", async () => {
    const { ctx, rules, records, lead, start, at, due, engine: first } = await setup();
    const saved = await rules.saveWorkflow(
      ctx,
      rule({
        branches: [
          {
            criteria: equals("City", "Bursa"),
            actions: [],
            scheduled: [
              {
                id: "later",
                amount: 2,
                unit: "hours",
                from: "trigger",
                direction: "after",
                actions: [set("Description", "two hours later")],
              },
            ],
          },
        ],
      }),
    );
    const stays = await lead({ City: "Bursa" });
    const moves = await lead({ City: "Bursa" });
    const upcoming = (id: string) => first.upcoming(ctx.orgId, "Leads", id);
    const waiting = {
      ruleName: saved.name,
      dueAt: "2026-12-22T11:00:00.000Z",
      actions: ["field_update"],
    };
    expect(await upcoming(moves.id)).toMatchObject([waiting]);
    await records().update("Leads", moves.id, { City: "Ankara" });
    // It would find that the record no longer matches, so nothing is announced.
    expect(await upcoming(moves.id)).toEqual([]);
    const { engine } = start();
    at("2026-12-22T10:59:00.000Z");
    await due(engine);
    expect(await rules.runs(ctx, saved.id)).toMatchObject([
      { status: "scheduled", dueAt: "2026-12-22T11:00:00.000Z" },
      { status: "scheduled" },
    ]);
    at("2026-12-22T11:00:00.000Z");
    await due(engine);
    await due(engine);
    expect(await upcoming(stays.id)).toEqual([]);
    expect((await records().get("Leads", stays.id)).fields.Description).toBe("two hours later");
    expect((await records().get("Leads", moves.id)).fields.Description ?? null).toBeNull();
    const runs = await rules.runs(ctx, saved.id);
    expect(runs.find((run) => run.recordId === stays.id)?.status).toBe("done");
    expect(runs.find((run) => run.recordId === moves.id)).toMatchObject({
      status: "skipped",
      reason: "no_match",
    });
  });

  it("does nothing planned for a module whose app was removed meanwhile", async () => {
    const { ctx, rules, records, at, due } = await setup();
    await installTestApps(ctx, "prm");
    const saved = await rules.saveWorkflow(
      ctx,
      rule({
        module: PARTNER_COMPANIES,
        branches: [
          {
            criteria: null,
            actions: [],
            scheduled: [
              {
                id: "later",
                amount: 2,
                unit: "hours",
                from: "trigger",
                direction: "after",
                actions: [set("Description", "two hours later")],
              },
            ],
          },
        ],
      }),
    );
    const company = await records().create(PARTNER_COMPANIES, {
      Partner_Company_Name: "Reseller",
      Partner_Status: "Qualified",
      Email: "reseller@example.test",
      Owner: ctx.userId,
    });
    await removeApp(ctx, "prm");
    at("2026-12-22T11:00:00.000Z");
    await due();
    await installTestApps(ctx, "prm");
    expect(await rules.runs(ctx, saved.id)).toMatchObject([
      { status: "skipped", reason: "app_removed" },
    ]);
    const { fields } = await records().get(PARTNER_COMPANIES, company.id);
    expect(fields.Description ?? null).toBeNull();
  });

  it("follows a date field: moved dates move the run, and each date runs once", async () => {
    const { ctx, rules, records, at, due, engine } = await setup();
    const service = records();
    const deal = async (name: string, closing: string) => {
      const { fields } = await service.getModule("Deals");
      const stage = fields.find((field) => field.apiName === "Stage")?.picklist?.[0]?.storedValue;
      const account = await service.create("Accounts", { Account_Name: name, Owner: ctx.userId });
      return service.create("Deals", {
        Account_Name: { module: "Accounts", id: account.id },
        Deal_Name: name,
        Stage: stage ?? null,
        Closing_Date: closing,
        Owner: ctx.userId,
      });
    };
    const old = await deal("Before the rule", "2026-12-25");
    const saved = await rules.saveWorkflow(
      ctx,
      rule({
        module: "Deals",
        trigger: {
          kind: "date",
          field: "Closing_Date",
          amount: 1,
          unit: "days",
          direction: "before",
          time: "09:00",
          recurrence: "once",
        },
      }),
    );
    const moved = await deal("Moved", "2026-12-25");
    await service.update("Deals", moved.id, { Closing_Date: "2026-12-30" });
    // The organization's sample deals have closing dates too.
    const mine = async () =>
      (await rules.runs(ctx, saved.id, 200)).filter((run) =>
        [old.id, moved.id].includes(run.recordId),
      );
    expect(await engine.upcoming(ctx.orgId, "Deals", moved.id)).toMatchObject([
      { ruleName: saved.name, dueAt: "2026-12-29T06:00:00.000Z", actions: ["field_update"] },
    ]);
    at("2026-12-24T05:59:00.000Z");
    await due();
    expect(await mine()).toHaveLength(0);
    at("2026-12-24T06:00:00.000Z");
    await due();
    await due();
    expect(await mine()).toMatchObject([{ recordId: old.id, trigger: "date", status: "done" }]);
    at("2026-12-29T06:00:00.000Z");
    await due();
    expect((await mine())[0]).toMatchObject({ recordId: moved.id });
  });

  it("finishes a run that a stopped server left behind", async () => {
    const { ctx, rules, records, lead, start, at, due } = await setup();
    const saved = await rules.saveWorkflow(
      ctx,
      rule({
        branches: only(
          { kind: "webhook", method: "POST", url: "https://example.com/h", fields: [] },
          set("Description", "after restart"),
        ),
      }),
    );
    const { id } = await lead();
    await automationTx(ctx.orgId, (tx) =>
      tx.execute(sql`UPDATE automation_runs SET status = 'pending', finished_at = NULL,
        claimed_until = '2026-12-22T09:05:00Z',
        actions = jsonb_set(jsonb_set(actions, '{0,state}', '"started"'), '{1,state}', '"pending"')
        WHERE organization_id = ${ctx.orgId}`),
    );
    await createFixtureRecordService(ctx, { system: true }).update("Leads", id, {
      Description: null,
    });
    at("2026-12-22T09:06:00.000Z");
    await due(start().engine);
    expect((await records().get("Leads", id)).fields.Description).toBe("after restart");
    expect(await rules.runs(ctx, saved.id)).toMatchObject([
      { status: "failed", actions: [{ reason: "interrupted" }, { state: "done" }] },
    ]);
  });

  it("answers a bulk write before its actions are done, and does them all", async () => {
    const { ctx, rules, engine, records, lead } = await setup();
    const saved = await rules.saveWorkflow(ctx, rule());
    const bulk = records(ctx, engine, true);
    await bulk.atomically(async () => {
      for (let index = 0; index < 5; index++) await lead({ Last_Name: `Row ${index}` }, bulk);
    });
    await engine.idle();
    const runs = await rules.runs(ctx, saved.id);
    expect(runs).toHaveLength(5);
    expect(runs.every((run) => run.status === "done")).toBe(true);
  });

  it("starts the actions of a bulk write when it was told of all its records", async () => {
    const { ctx, rules, engine, records, lead } = await setup();
    const saved = await rules.saveWorkflow(ctx, rule());
    const bulk = records(ctx, engine, true);
    // The clock stands still: for the engine the write was heard of just now.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    try {
      await bulk.atomically(async () => {
        for (let index = 0; index < 5; index++) await lead({ Last_Name: `Row ${index}` }, bulk);
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect((await rules.runs(ctx, saved.id)).map((run) => run.status)).toEqual(
        Array(5).fill("pending"),
      );
    } finally {
      clock.mockRestore();
    }
    await engine.idle();
    expect((await rules.runs(ctx, saved.id)).map((run) => run.status)).toEqual(
      Array(5).fill("done"),
    );
  });
});

describe("rule setup", () => {
  it("can read all records of every module it offers", async () => {
    const { records } = await setup();
    for (const module of AUTOMATION_MODULES)
      expect((await allView(records(), module)).name, module).toMatch(/^All /);
  });

  it("clones, reorders, switches off and deletes", async () => {
    const { ctx, rules, records, lead } = await setup();
    const a = await rules.saveWorkflow(ctx, rule({ name: "A", branches: only(set("City", "A")) }));
    const b = await rules.saveWorkflow(ctx, rule({ name: "B", branches: only(set("City", "B")) }));
    await expect(rules.saveWorkflow(ctx, rule({ name: "a" }))).rejects.toMatchObject({
      code: "conflict",
    });
    const cityOf = async () => (await records().get("Leads", (await lead()).id)).fields.City;
    expect(await cityOf()).toBe("B");
    await rules.reorder(ctx, "Leads", [b.id, a.id]);
    expect(await cityOf()).toBe("A");
    const copy = await rules.getWorkflow(ctx, await rules.clone(ctx, "workflow", a.id, "Copy"));
    expect(copy).toMatchObject({ name: "Copy", active: false, branches: a.branches });
    expect(
      (await rules.getWorkflow(ctx, await rules.clone(ctx, "workflow", a.id, "Copy"))).name,
    ).toBe("Copy 2");
    await rules.setActive(ctx, "workflow", a.id, false);
    expect(await cityOf()).toBe("B");
    await expect(
      rules.saveWorkflow(ctx, rule({ name: "A" }), { id: a.id, revision: a.revision }),
    ).rejects.toMatchObject({ code: "conflict" });
    await rules.remove(ctx, "workflow", b.id);
    expect((await cityOf()) ?? null).toBeNull();
    await expect(rules.getWorkflow(ctx, b.id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses rules that could not work", async () => {
    const { ctx, rules } = await setup();
    const errors = (input: Partial<WorkflowRuleInput>) =>
      rules.saveWorkflow(ctx, rule(input)).then(
        () => null,
        (error: { fieldErrors?: unknown }) => error.fieldErrors,
      );
    expect(await errors({ branches: only(set("Created_Time", "x")) })).toEqual({
      "branches.0.actions.0": ["field"],
    });
    expect(await errors({ branches: only(set("Last_Name", null)) })).toEqual({
      "branches.0.actions.0": ["required"],
    });
    expect(await errors({ branches: only(set("Lead_Status", "no such status")) })).toEqual({
      "branches.0.actions.0": ["value"],
    });
    expect(
      await errors({
        branches: [
          {
            ...only(set("City", "x"))[0],
            criteria: { ...equals("City", "x"), pattern: "1 and 2" },
          } as never,
        ],
      }),
    ).toEqual({ "branches.0.criteria": ["pattern_unknown_row"] });
    expect(await errors({ name: " " })).toEqual({ name: ["invalid"] });
  });

  it("is closed to members without the right and to other organizations", async () => {
    const { ctx, rules } = await setup();
    const saved = await rules.saveWorkflow(ctx, rule());
    const member = await addAccessTestMember(ctx);
    await expect(rules.listWorkflows(member.ctx)).rejects.toMatchObject({ code: "forbidden" });
    await expect(rules.saveWorkflow(member.ctx, rule({ name: "x" }))).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(rules.remove(member.ctx, "workflow", saved.id)).rejects.toMatchObject({
      code: "forbidden",
    });
    const other = await createTestOrganization();
    await expect(rules.getWorkflow(other.ctx, saved.id)).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("assignment rules", () => {
  const assignment = (values: Partial<AssignmentRuleInput> = {}): AssignmentRuleInput => ({
    module: "Leads",
    name: "Assign",
    description: "",
    active: true,
    entries: [],
    defaultOwnerId: null,
    ...values,
  });

  it("takes entries in order, turns within an entry and the default owner", async () => {
    const { ctx, rules, records } = await setup();
    const people = [];
    for (let index = 0; index < 3; index++)
      people.push((await addAccessTestMember(ctx, { role: "Manager" })).user.id);
    const saved = await rules.saveAssignment(
      ctx,
      assignment({
        entries: [
          {
            id: "bursa",
            criteria: equals("City", "Bursa"),
            recipients: people.map((id) => ({ kind: "user" as const, id })),
          },
          {
            id: "rest",
            criteria: equals("City", "Ankara"),
            recipients: [{ kind: "user", id: people[2] as string }],
          },
        ],
        defaultOwnerId: ctx.userId,
      }),
    );
    const { fields } = await records().getModule("Leads");
    const pick = (City: string) =>
      pickOwner(ctx.orgId, {
        module: "Leads",
        ruleId: saved.id,
        fields: { City },
        definitions: fields,
        userId: ctx.userId,
        now: new Date(),
      });
    const turns = [];
    for (let index = 0; index < 4; index++) turns.push((await pick("Bursa"))?.userId);
    expect(turns).toEqual([people[0], people[1], people[2], people[0]]);
    // A record that could not be saved gives its turn back.
    await (await pick("Bursa"))?.release();
    expect((await pick("Bursa"))?.userId).toBe(people[1]);
    expect((await pick("Ankara"))?.userId).toBe(people[2]);
    expect((await pick("İzmir"))?.userId).toBe(ctx.userId);
    // Parallel requests share the turns evenly.
    const parallel = await Promise.all(Array.from({ length: 12 }, () => pick("Bursa")));
    for (const person of people)
      expect(parallel.filter((result) => result?.userId === person)).toHaveLength(4);
    await rules.setActive(ctx, "assignment", saved.id, false);
    expect(await pick("Bursa")).toBeNull();
  });

  it("reads the fiscal year and the calendar of the organization together", async () => {
    const { ctx, rules, records } = await setup();
    const { id: person } = (await addAccessTestMember(ctx, { role: "Manager" })).user;
    // The fiscal year starts in April, the week on Sunday.
    await automationTx(ctx.orgId, (tx) =>
      tx.execute(sql`UPDATE organizations SET time_zone = 'Asia/Tokyo',
        fiscal_year = ${JSON.stringify({ kind: "standard", startMonth: 4, yearName: "start" })}::jsonb,
        business_hours = ${JSON.stringify({ weekStartsOn: 0 })}::jsonb WHERE id = ${ctx.orgId}`),
    );
    const saved = await rules.saveAssignment(
      ctx,
      assignment({
        module: "Deals",
        entries: [
          {
            id: "this-year",
            criteria: equals("Closing_Date", "2027-01-01"),
            recipients: [{ kind: "user", id: person }],
          },
        ],
      }),
    );
    await automationTx(ctx.orgId, (tx) =>
      tx.execute(sql`UPDATE assignment_rules SET entries =
        jsonb_set(entries, '{0,criteria,rows,0,value}', '{"token":"PERIOD","name":"CURRENT_FY"}')
        WHERE id = ${saved.id}`),
    );
    const { fields } = await records().getModule("Deals");
    const pick = (Closing_Date: string) =>
      pickOwner(ctx.orgId, {
        module: "Deals",
        ruleId: saved.id,
        fields: { Closing_Date },
        definitions: fields,
        userId: ctx.userId,
        now: new Date("2026-12-23T09:00:00Z"),
      });
    const chosen = await pick("2027-02-01");
    expect(chosen?.userId).toBe(person);
    expect(chosen?.chosen.calendar).toEqual(await thresholdCalendar(ctx.orgId));
    expect(chosen?.chosen.calendar).toMatchObject({ timeZone: "Asia/Tokyo", weekStartsOn: 0 });
    expect(await pick("2026-02-01")).toBeNull();
  });

  it("expands roles, and a workflow rule can use it for manual records", async () => {
    const { ctx, rules, records, lead } = await setup();
    const a = (await addAccessTestMember(ctx, { role: "Manager" })).user.id;
    const b = (await addAccessTestMember(ctx, { role: "Manager" })).user.id;
    const role = await automationTx(ctx.orgId, async (tx) => {
      const { rows } = await tx.execute(sql`SELECT role_id FROM member_access
        WHERE organization_id = ${ctx.orgId} AND user_id = ${a}`);
      return String(rows[0]?.role_id);
    });
    const saved = await rules.saveAssignment(
      ctx,
      assignment({
        entries: [{ id: "all", criteria: null, recipients: [{ kind: "role", id: role }] }],
      }),
    );
    await rules.saveWorkflow(
      ctx,
      rule({
        branches: only({ kind: "assign_owner", to: { kind: "rule", id: saved.id } }),
      }),
    );
    const owners = [];
    for (let index = 0; index < 2; index++)
      owners.push((await records().get("Leads", (await lead()).id)).fields.Owner);
    expect(owners.sort()).toEqual([a, b].sort());
    await expect(rules.saveAssignment(ctx, assignment({ name: "Empty" }))).rejects.toMatchObject({
      fieldErrors: { entries: ["required"] },
    });
  });
});

describe("a database that fails a run", () => {
  it("keeps the run open and does it later instead of failing the step", async () => {
    const { ctx, rules, lead, records, engine, due, at } = await setup();
    await rules.saveWorkflow(ctx, rule());
    const options = (engine as unknown as { options: { records: RuleRecordsFactory } }).options;
    const real = options.records;
    let down = true;
    options.records = (rights, writes) => {
      const service = real(rights, writes);
      const update = service.update.bind(service);
      service.update = async (...input) => {
        if (down)
          await automationTx(ctx.orgId, (tx) => tx.execute(sql`SELECT * FROM no_such_table`));
        return update(...input);
      };
      return service;
    };
    const { id } = await lead();
    await engine.idle();
    const status = async () =>
      (
        await automationTx(ctx.orgId, (tx) =>
          tx.execute(sql`SELECT status FROM automation_runs WHERE organization_id = ${ctx.orgId}`),
        )
      ).rows;
    expect(await status()).toEqual([{ status: "pending" }]);
    // The job that takes it up again is failed too: it waits, and lets go of the run.
    at("2026-12-22T11:00:00.000Z");
    await due();
    expect(await status()).toEqual([{ status: "pending" }]);
    const jobs = async () =>
      (
        await automationTx(ctx.orgId, (tx) =>
          tx.execute(sql`SELECT status, attempts, last_error_code FROM jobs
            WHERE organization_id = ${ctx.orgId} AND kind = 'automation_run'`),
        )
      ).rows;
    expect(await jobs()).toEqual([
      { status: "queued", attempts: 0, last_error_code: "database_unavailable" },
    ]);
    down = false;
    at("2026-12-22T11:05:00.000Z");
    await due();
    expect(await status()).toEqual([{ status: "done" }]);
    expect((await records().get("Leads", id)).fields.Description).toBe("set by rule");
  });
});
