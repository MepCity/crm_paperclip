import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { removeApp } from "../../apps";
import { RecordLockedForApprovalError } from "../../errors";
import { maskingSettings, saveMaskingSettings } from "../../masking";
import { NO_MASKING } from "../../masking/model";
import type { RecordInput } from "../../records/contract";
import { createFixtureRecordService } from "../../records/fixture";
import { listMembers, withOrg } from "../../tenancy";
import type { OrgContext } from "../../tenancy/types";
import { addAccessTestMember, createTestOrganization, installTestApps } from "../../testing";
import { AutomationEngine } from "../engine";
import { ActionLibrary } from "../library";
import type { RuleRecordsFactory } from "../records";
import { AutomationRules } from "../rules";
import type { ConnectedDefinition, ConnectedTrigger } from "./model";
import { ConnectedWorkflows } from "./service";

const equals = (field: string, value: string) => ({
  rows: [{ field, comparator: "equal" as const, value }],
  pattern: "1",
});
const trigger = (values: Partial<ConnectedTrigger>): ConnectedTrigger => ({
  id: crypto.randomUUID(),
  on: "create",
  field: null,
  criteria: null,
  others: [],
  actions: [],
  ...values,
});
const flow = (...modules: [string, ConnectedTrigger[]][]): ConnectedDefinition => ({
  modules: modules.map(([module, triggers], index) => ({ module, x: index * 300, y: 0, triggers })),
});
const ticket = {
  kind: "create_record" as const,
  module: "Cases",
  values: [
    { field: "Subject", from: { kind: "field" as const, field: "Deal_Name" } },
    { field: "Deal_Name", from: { kind: "record" as const } },
    { field: "Status", from: { kind: "value" as const, value: "New" } },
    { field: "Case_Origin", from: { kind: "value" as const, value: "Phone" } },
  ],
};

async function setup({ refuses }: { refuses?: () => Error } = {}) {
  const { ctx } = await createTestOrganization();
  const listMemberIds = async () => (await listMembers(ctx)).map(({ userId }) => userId);
  const factory: RuleRecordsFactory = (at, of) =>
    Object.assign(
      createFixtureRecordService(at, {
        system: true,
        source: "automation",
        listMemberIds,
        ...(of ? { actorName: of.name, writeObserver: of.observer } : {}),
      }),
      { assertUnlocked: async () => {} },
      refuses && { update: () => Promise.reject(refuses()) },
    );
  const engine = new AutomationEngine({ records: factory });
  const fields = async (at: OrgContext, module: string) =>
    (await factory(at, null).getModule(module)).fields;
  const records = createFixtureRecordService(ctx, {
    system: true,
    listMemberIds,
    writeObserver: engine.observer(ctx, {}),
  });
  const connected = new ConnectedWorkflows({ fields });
  return {
    ctx,
    engine,
    records,
    connected,
    rules: new AutomationRules({ engine, fields }),
    actions: new ActionLibrary({ fields }),
    publish: async (definition: ConnectedDefinition, module = "Deals") => {
      const made = await connected.create(ctx, { name: "Delivery", description: "", module });
      return connected.publish(ctx, made.id, made.revision, {
        head: { name: "Delivery", description: "" },
        definition,
      });
    },
    deal: async (values: RecordInput = {}) =>
      records.create("Deals", {
        Account_Name: {
          module: "Accounts",
          id: (await records.create("Accounts", { Account_Name: "Acme" })).id,
        },
        Deal_Name: "Boiler",
        Stage: "Qualification",
        Closing_Date: "2027-01-31",
        Owner: ctx.userId,
        ...values,
      }),
  };
}

const membersOf = (ctx: OrgContext, module: string) =>
  withOrg(ctx, async (tx) => {
    const { rows } = await tx.execute(sql`SELECT record_id, group_id FROM connected_records
      WHERE organization_id = ${ctx.orgId} AND module = ${module} ORDER BY created_at, record_id`);
    return rows as { record_id: string; group_id: string }[];
  });

describe("connected workflows", () => {
  it("creates a connected record and goes on from there, in one group per primary record", async () => {
    const { ctx, connected, publish, deal, records } = await setup();
    const saved = await publish(
      flow(
        ["Deals", [trigger({ on: "create", actions: [ticket] })]],
        [
          "Cases",
          [
            trigger({
              on: "field",
              field: "Status",
              criteria: equals("Status", "Closed"),
              actions: [
                {
                  kind: "update_records",
                  module: "Deals",
                  target: "all",
                  criteria: null,
                  values: [{ field: "Next_Step", from: { kind: "value", value: "Invoice" } }],
                },
              ],
            }),
          ],
        ],
      ),
    );
    const [first, second] = [await deal(), await deal({ Deal_Name: "Pump" })];
    const made = await membersOf(ctx, "Cases");
    expect(made).toHaveLength(2);
    const [one] = made;
    if (!one) throw new Error("no case");
    const created = await records.get("Cases", one.record_id);
    expect(created.fields).toMatchObject({ Subject: "Boiler", Status: "New" });
    expect(created.fields.Deal_Name).toMatchObject({ id: first.id });
    await records.update("Cases", one.record_id, { Status: "Closed" });
    expect((await records.get("Deals", first.id)).fields.Next_Step).toBe("Invoice");
    expect((await records.get("Deals", second.id)).fields.Next_Step ?? null).toBeNull();
    const runs = await connected.runs(ctx, saved.id);
    expect(runs.map(({ module, status }) => [module, status])).toEqual([
      ["Cases", "done"],
      ["Deals", "done"],
      ["Deals", "done"],
    ]);
    expect(await connected.list(ctx)).toMatchObject([{ groups: 2, active: true }]);
  });

  it("starts once for a change inside the product lines, and not for the same lines", async () => {
    const { ctx, connected, publish, records } = await setup();
    const of = async (module: string, values: RecordInput) => ({
      module,
      id: (await records.create(module, values)).id,
    });
    const line = {
      Product_Name: await of("Products", { Product_Name: "Boiler", Unit_Price: 100 }),
      ...{ Quantity: 1, List_Price: 100, Description: "First" },
    };
    const saved = await publish(
      flow([
        "Quotes",
        [
          trigger({
            on: "edit",
            actions: [
              {
                ...{ kind: "update_records", module: "Quotes", target: "all", criteria: null },
                values: [{ field: "Carrier", from: { kind: "value", value: "FedEX" } }],
              },
            ],
          }),
        ],
      ]),
      "Quotes",
    );
    const { id } = await of("Quotes", {
      ...{ Subject: "Quote", Quoted_Items: [line] },
      Account_Name: await of("Accounts", { Account_Name: "Acme" }),
    });
    const before = (await connected.runs(ctx, saved.id)).length;
    await records.update("Quotes", id, { Quoted_Items: [line] });
    expect(await connected.runs(ctx, saved.id)).toHaveLength(before);
    await records.update("Quotes", id, { Quoted_Items: [{ ...line, Description: "Second" }] });
    expect(await connected.runs(ctx, saved.id)).toHaveLength(before + 1);
  });

  it("makes nothing in a module whose app was removed", async () => {
    const { ctx, connected, publish, deal } = await setup();
    await installTestApps(ctx, "projects");
    const project = {
      kind: "create_record" as const,
      module: "Projects",
      values: [
        { field: "Project_Name", from: { kind: "field" as const, field: "Deal_Name" } },
        { field: "Deal_Name", from: { kind: "record" as const } },
      ],
    };
    const saved = await publish(
      flow(["Deals", [trigger({ on: "create", actions: [project] })]], ["Projects", []]),
    );
    await deal();
    expect(await membersOf(ctx, "Projects")).toHaveLength(1);
    await removeApp(ctx, "projects");
    await deal({ Deal_Name: "Pump" });
    expect(await membersOf(ctx, "Projects")).toHaveLength(1);
    const [run] = await connected.runs(ctx, saved.id);
    expect(run?.actions).toMatchObject([{ state: "skipped", reason: "app_removed" }]);
  });

  it("waits for all connected records, and takes in one that somebody adds by hand", async () => {
    const { ctx, publish, deal, records } = await setup();
    await publish(
      flow(
        ["Deals", []],
        [
          "Cases",
          [
            trigger({
              on: "edit",
              others: [
                { module: "Cases", match: "all", criteria: equals("Status", "Closed") as never },
              ],
              actions: [
                {
                  kind: "update_records",
                  module: "Deals",
                  target: "selected",
                  criteria: equals("Stage", "Qualification") as never,
                  values: [{ field: "Next_Step", from: { kind: "field", field: "Subject" } }],
                },
              ],
            }),
          ],
        ],
      ),
    );
    const parent = await deal();
    const add = (Subject: string) =>
      records.create("Cases", {
        Subject,
        Status: "New",
        Case_Origin: "Phone",
        Owner: ctx.userId,
        Deal_Name: { module: "Deals", id: parent.id },
      });
    const [a, b] = [await add("A"), await add("B")];
    // Not connected to anything, so never looked at.
    await records.create("Cases", {
      Subject: "C",
      Status: "New",
      Case_Origin: "Phone",
      Owner: ctx.userId,
    });
    expect(await membersOf(ctx, "Cases")).toHaveLength(2);
    await records.update("Cases", a.id, { Status: "Closed" });
    expect((await records.get("Deals", parent.id)).fields.Next_Step ?? null).toBeNull();
    await records.update("Cases", b.id, { Status: "Closed" });
    expect((await records.get("Deals", parent.id)).fields.Next_Step).toBe("B");
  });

  it("does not copy a masked value into a field more people can read", async () => {
    const { ctx, connected, publish, records } = await setup();
    const copy = (field: string) => ({
      ...{ kind: "update_records" as const, module: "Accounts", target: "current" as const },
      ...{
        criteria: null,
        values: [{ field, from: { kind: "field" as const, field: "Account_Site" } }],
      },
    });
    const { id } = await publish(
      flow(["Accounts", [trigger({ actions: [copy("Ticker_Symbol")] })]]),
      "Accounts",
    );
    const { revision, ...none } = NO_MASKING;
    const rule = { style: "full" as const, count: null, profiles: [] };
    const save = async (fields: Record<string, typeof rule>) =>
      saveMaskingSettings(
        ctx,
        { ...none, enabled: true, fields: { Accounts: fields } },
        (await maskingSettings(ctx)).revision,
      );
    expect(revision).toBe(0);
    await save({ Account_Site: rule });
    const kept = await records.create("Accounts", { Account_Name: "A", Account_Site: "Gizli" });
    expect((await records.get("Accounts", kept.id)).fields.Ticker_Symbol ?? null).toBeNull();
    expect((await connected.runs(ctx, id))[0]).toMatchObject({
      status: "failed",
      actions: [{ state: "failed", reason: "masked_copy" }],
    });
    // Masked for the same people, the copy tells nobody anything.
    await save({ Account_Site: rule, Ticker_Symbol: rule });
    const copied = await records.create("Accounts", { Account_Name: "B", Account_Site: "Gizli" });
    expect((await records.get("Accounts", copied.id)).fields.Ticker_Symbol).toBe("Gizli");
  });

  it("follows only primary records made after it was published, and nothing while it is off", async () => {
    const { ctx, connected, publish, deal } = await setup();
    await deal();
    const { id } = await publish(flow(["Deals", [trigger({ actions: [ticket] })]], ["Cases", []]));
    expect(await membersOf(ctx, "Deals")).toHaveLength(0);
    await connected.setActive(ctx, id, false);
    await deal();
    expect(await membersOf(ctx, "Deals")).toHaveLength(0);
    await connected.setActive(ctx, id, true);
    await deal();
    expect(await membersOf(ctx, "Deals")).toHaveLength(1);
  });

  it("does one event once, also when it is delivered again", async () => {
    const { ctx, connected, engine, publish, deal, records } = await setup();
    const { id } = await publish(flow(["Deals", [trigger({ actions: [ticket] })]], ["Cases", []]));
    await connected.setActive(ctx, id, false);
    const record = await deal();
    await connected.setActive(ctx, id, true);
    const event = {
      eventId: crypto.randomUUID(),
      module: "Deals",
      kind: "create" as const,
      record: await records.get("Deals", record.id),
      previous: undefined,
      label: "Boiler",
    };
    await engine.observer(ctx, {}).afterWrite(event);
    await engine.observer(ctx, {}).afterWrite(event);
    expect(await connected.runs(ctx, id)).toHaveLength(1);
    expect(await membersOf(ctx, "Cases")).toHaveLength(1);
  });

  it("gives every trigger one turn, so two modules cannot chase each other", async () => {
    const { ctx, connected, publish, deal, records } = await setup();
    const push = (module: string, field: string) =>
      trigger({
        on: "edit",
        actions: [
          {
            kind: "update_records",
            module,
            target: "all",
            criteria: null,
            values: [{ field: "Description", from: { kind: "field", field } }],
          },
        ],
      });
    const { id } = await publish(
      flow(
        ["Deals", [trigger({ actions: [ticket] }), push("Cases", "Next_Step")]],
        ["Cases", [push("Deals", "Subject")]],
      ),
    );
    const { id: dealId } = await deal();
    await records.update("Deals", dealId, { Next_Step: "x" });
    expect((await connected.runs(ctx, id)).length).toBeLessThanOrEqual(3);
  });

  it("goes on with the other records when one refuses, and says how many", async () => {
    const { ctx, connected, publish, deal } = await setup();
    const { id } = await publish(
      flow([
        "Deals",
        [
          trigger({
            actions: [
              {
                kind: "update_records",
                module: "Deals",
                target: "current",
                criteria: null,
                values: [{ field: "Next_Step", from: { kind: "field", field: "Description" } }],
              },
              {
                kind: "notification",
                recipients: [{ kind: "record_owner" }],
                message: "New: " + "$" + "{Deal_Name}",
              },
            ],
          }),
        ],
      ]),
    );
    // A next step holds at most 255 characters, a description more.
    await deal({ Description: "x".repeat(400) });
    expect((await connected.runs(ctx, id))[0]).toMatchObject({
      status: "failed",
      actions: [{ state: "failed", reason: "error" }, { state: "done" }],
    });
  });

  it("says so when an approval holds the records", async () => {
    const { ctx, connected, publish, deal } = await setup({
      refuses: () => new RecordLockedForApprovalError(),
    });
    const { id } = await publish(
      flow([
        "Deals",
        [
          trigger({
            actions: [
              {
                kind: "update_records",
                module: "Deals",
                target: "current",
                criteria: null,
                values: [{ field: "Next_Step", from: { kind: "value", value: "Invoice" } }],
              },
            ],
          }),
        ],
      ]),
    );
    await deal();
    expect((await connected.runs(ctx, id))[0]?.actions).toMatchObject([
      { state: "failed", reason: "approval_lock", detail: "1/1" },
    ]);
  });

  it("refuses to publish what cannot work", async () => {
    const { ctx, connected } = await setup();
    const made = await connected.create(ctx, { name: "One", description: "", module: "Deals" });
    const publish = (definition: ConnectedDefinition) =>
      connected.publish(ctx, made.id, made.revision, {
        head: { name: "One", description: "" },
        definition,
      });
    await expect(publish(flow(["Deals", []]))).rejects.toMatchObject({
      fieldErrors: { modules: ["no_trigger"] },
    });
    await expect(
      publish(flow(["Deals", [trigger({ actions: [{ ...ticket, values: [] }] })]], ["Cases", []])),
    ).rejects.toMatchObject({
      fieldErrors: { "modules.0.triggers.0.actions.0": ["missing_field"] },
    });
    await expect(publish(flow(["Deals", [trigger({ actions: [ticket] })]]))).rejects.toMatchObject({
      fieldErrors: { "modules.0.triggers.0.actions.0": ["module"] },
    });
    // Written without anybody's rights, so nobody can point at a record by its id.
    const other = { field: "Account_Name", from: { kind: "value" as const, value: { id: "1" } } };
    await expect(
      publish(
        flow(
          ["Deals", [trigger({ actions: [{ ...ticket, values: [...ticket.values, other] }] })]],
          ["Cases", []],
        ),
      ),
    ).rejects.toMatchObject({
      fieldErrors: { "modules.0.triggers.0.actions.0.values.4": ["field"] },
    });
    await expect(
      publish(
        flow([
          "Deals",
          [
            trigger({
              actions: [{ kind: "webhook", method: "POST", url: "https://a.example", fields: [] }],
            }),
          ],
        ]),
      ),
    ).rejects.toMatchObject({ fieldErrors: { "modules.0.triggers.0.actions.0": ["invalid"] } });
    await expect(
      connected.create(ctx, { name: "Two", description: "", module: "Deals" }),
    ).rejects.toMatchObject({ fieldErrors: { module: ["taken"] } });
    await expect(connected.setActive(ctx, made.id, true)).rejects.toMatchObject({
      messageKey: "connectedUnpublished",
    });
  });

  it("keeps a saved action it names, also in a draft", async () => {
    const { ctx, connected, actions } = await setup();
    const saved = await actions.save(ctx, {
      module: "Deals",
      name: "Tell",
      description: "",
      action: { kind: "notification", recipients: [{ kind: "record_owner" }], message: "Hi" },
    });
    const made = await connected.create(ctx, { name: "One", description: "", module: "Deals" });
    await connected.saveDraft(ctx, made.id, made.revision, {
      head: { name: "One", description: "" },
      definition: flow(["Deals", [trigger({ actions: [{ kind: "saved", actionId: saved.id }] })]]),
    });
    await expect(actions.remove(ctx, saved.id)).rejects.toMatchObject({
      messageValues: { names: "One" },
    });
  });

  it("is only for those who manage automation, and stays in its organization", async () => {
    const { ctx, connected, publish, deal } = await setup();
    const { id } = await publish(flow(["Deals", [trigger({ actions: [ticket] })]], ["Cases", []]));
    const { ctx: member } = await addAccessTestMember(ctx, { profile: "standard" });
    await expect(connected.list(member)).rejects.toMatchObject({ code: "forbidden" });
    await expect(connected.remove(member, id)).rejects.toMatchObject({ code: "forbidden" });
    const { ctx: other } = await createTestOrganization();
    await expect(connected.get(other, id)).rejects.toMatchObject({ code: "not_found" });
    expect(await connected.runs(other, id)).toEqual([]);
    await deal();
    await connected.remove(ctx, id);
    expect(await membersOf(ctx, "Deals")).toEqual([]);
  });
});
