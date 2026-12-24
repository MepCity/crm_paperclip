import { sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { createFixtureRecordService } from "../records/fixture";
import { listMembers, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { AutomationEngine } from "./engine";
import { ActionLibrary } from "./library";
import type { ActionItem, ActionUse, RuleAction, SavedActionInput } from "./model";
import type { RuleRecordsFactory } from "./records";
import { AutomationRules } from "./rules";
import { runDueRules } from "./testing";
import type { WebhookSender } from "./webhook";

const set = (value: string): RuleAction => ({ kind: "field_update", field: "Description", value });
const input = (action: RuleAction, name = "Mark"): SavedActionInput => ({
  module: "Leads",
  name,
  description: "",
  action,
});
const named = (actionId: string): ActionItem => ({ kind: "saved", actionId });
const rule = (actions: ActionItem[], scheduled: ActionItem[] = []) => ({
  module: "Leads",
  name: "Rule",
  description: "",
  active: true,
  trigger: { kind: "record", on: "create", repeat: true },
  branches: [
    {
      criteria: null,
      actions,
      scheduled: scheduled.length
        ? [
            {
              id: crypto.randomUUID(),
              amount: 1,
              unit: "days",
              from: "trigger",
              direction: "after",
              actions: scheduled,
            },
          ]
        : [],
    },
  ],
});

async function setup() {
  const { ctx } = await createTestOrganization();
  let clock = new Date("2026-12-22T09:00:00.000Z");
  const webhook = vi.fn<WebhookSender>(async () => ({ status: 200 }));
  const listMemberIds = async () => (await listMembers(ctx)).map(({ userId }) => userId);
  const ruleRecords: RuleRecordsFactory = (at, of) =>
    Object.assign(
      createFixtureRecordService(at, {
        system: true,
        source: "automation",
        listMemberIds,
        ...(of ? { actorName: of.name, writeObserver: of.observer } : {}),
      }),
      { assertUnlocked: async () => {} },
    );
  const engine = new AutomationEngine({ records: ruleRecords, webhook, now: () => clock });
  const fields = async (at: OrgContext, module: string) =>
    (await ruleRecords(at, null).getModule(module)).fields;
  const elsewhere = new Map<string, ActionUse[]>();
  const records = createFixtureRecordService(ctx, {
    system: true,
    listMemberIds,
    writeObserver: engine.observer(ctx, {}),
  });
  return {
    ctx,
    webhook,
    elsewhere,
    records,
    rules: new AutomationRules({ engine, fields }),
    actions: new ActionLibrary({ fields, otherUses: async () => elsewhere }),
    due: () => runDueRules(engine, ctx.orgId, clock),
    at: (iso: string) => {
      clock = new Date(iso);
    },
    lead: () => records.create("Leads", { Last_Name: "Yılmaz", Company: "Mep", Owner: ctx.userId }),
  };
}

describe("saved actions", () => {
  it("runs in a rule that names it, and a change reaches the rule", async () => {
    const { ctx, actions, rules, records, lead } = await setup();
    const saved = await actions.save(ctx, input(set("one")));
    const { id } = await rules.saveWorkflow(ctx, rule([named(saved.id)]));
    const first = await lead();
    expect((await records.get("Leads", first.id)).fields.Description).toBe("one");
    await actions.save(ctx, input(set("two")), saved);
    const second = await lead();
    expect((await records.get("Leads", second.id)).fields.Description).toBe("two");
    const [run] = await rules.runs(ctx, id);
    expect(run?.actions).toMatchObject([
      { action: set("two"), saved: { id: saved.id, name: "Mark" }, state: "done" },
    ]);
    expect(await actions.list(ctx)).toMatchObject([
      { id: saved.id, uses: [{ kind: "workflow", id }], usage: { total: 2, failed: 0 } },
    ]);
  });

  it("keeps what a scheduled run was started with", async () => {
    const { ctx, actions, rules, records, lead, at, due } = await setup();
    const saved = await actions.save(ctx, input(set("then")));
    await rules.saveWorkflow(ctx, rule([], [named(saved.id)]));
    const { id } = await lead();
    await actions.save(ctx, input(set("later")), saved);
    at("2026-12-24T09:00:00.000Z");
    await due();
    expect((await records.get("Leads", id)).fields.Description).toBe("then");
  });

  it("cannot be deleted or moved to another module while something names it", async () => {
    const { ctx, actions, rules, elsewhere } = await setup();
    const saved = await actions.save(ctx, input(set("one")));
    const { id } = await rules.saveWorkflow(ctx, rule([], [named(saved.id)]));
    await expect(actions.remove(ctx, saved.id)).rejects.toMatchObject({
      code: "conflict",
      messageKey: "savedActionInUse",
      messageValues: { names: "Rule" },
    });
    await expect(
      actions.save(ctx, { ...input(set("one")), module: "Contacts" }, saved),
    ).rejects.toMatchObject({ fieldErrors: { module: ["in_use"] } });
    await rules.remove(ctx, "workflow", id);
    elsewhere.set(saved.id, [{ kind: "blueprint", id: "b", name: "Sale" }]);
    await expect(actions.remove(ctx, saved.id)).rejects.toMatchObject({ code: "conflict" });
    await expect(actions.release(ctx, saved.id)).rejects.toMatchObject({ code: "conflict" });
    elsewhere.clear();
    await actions.remove(ctx, saved.id);
    expect(await actions.list(ctx)).toEqual([]);
  });

  it("waits for a rule that is being saved with it", async () => {
    const { ctx, actions, rules } = await setup();
    const saved = await actions.save(ctx, input(set("one")));
    const [stored, removed] = await Promise.allSettled([
      rules.saveWorkflow(ctx, rule([named(saved.id)])),
      actions.remove(ctx, saved.id),
    ]);
    // Either order is fine; a rule without its action is not.
    expect([stored.status, removed.status].sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("refuses an unknown one, one of another module, and what a deleted record cannot take", async () => {
    const { ctx, actions, rules } = await setup();
    const saved = await actions.save(ctx, input(set("one")));
    const at = { fieldErrors: { "branches.0.actions": ["saved_action"] } };
    await expect(rules.saveWorkflow(ctx, rule([named(crypto.randomUUID())]))).rejects.toMatchObject(
      at,
    );
    await expect(
      rules.saveWorkflow(ctx, { ...rule([named(saved.id)]), module: "Contacts" }),
    ).rejects.toMatchObject(at);
    await expect(
      rules.saveWorkflow(ctx, {
        ...rule([named(saved.id)]),
        trigger: { kind: "record", on: "delete", repeat: true },
      }),
    ).rejects.toMatchObject({ fieldErrors: { "branches.0.actions": ["saved_kind"] } });
  });

  it("checks the action itself, its name and its revision", async () => {
    const { ctx, actions } = await setup();
    const saved = await actions.save(ctx, input(set("one")));
    await expect(
      actions.save(ctx, input({ kind: "field_update", field: "Nope", value: "x" }, "Other")),
    ).rejects.toMatchObject({ fieldErrors: { action: ["field"] } });
    await expect(actions.save(ctx, input(set("x"), "mark"))).rejects.toMatchObject({
      fieldErrors: { name: ["taken"] },
    });
    await actions.save(ctx, input(set("two")), saved);
    await expect(actions.save(ctx, input(set("three")), saved)).rejects.toMatchObject({
      messageKey: "savedActionChanged",
    });
    await expect(
      actions.save(ctx, input({ kind: "add_tags", tags: ["a"] }), { id: saved.id, revision: 2 }),
    ).rejects.toMatchObject({ fieldErrors: { action: ["invalid"] } });
  });

  it("takes an action out of a rule and puts it back, and the rule does the same all along", async () => {
    const { ctx, actions, rules, records, lead } = await setup();
    const { id } = await rules.saveWorkflow(ctx, rule([set("kept")]));
    const before = await rules.getWorkflow(ctx, id);
    // Without the rule every organization starts with.
    const inline = async () =>
      (await actions.inline(ctx)).filter(({ rule: { name } }) => name !== "Big Deal Rule");
    const [found] = await inline();
    if (!found) throw new Error("no action");
    expect(found).toMatchObject({ rule: { id }, action: set("kept") });
    const { action: saved } = await actions.extract(
      ctx,
      { rule: id, revision: found.rule.revision, place: found.place },
      { name: "Kept", description: "" },
    );
    expect(await inline()).toEqual([]);
    expect((await rules.getWorkflow(ctx, id)).branches[0]?.actions).toEqual([named(saved.id)]);
    expect((await records.get("Leads", (await lead()).id)).fields.Description).toBe("kept");
    // The rule moved on, so the place that was read before is not trusted.
    await expect(
      actions.extract(
        ctx,
        { rule: id, revision: found.rule.revision, place: found.place },
        { name: "Again", description: "" },
      ),
    ).rejects.toMatchObject({ code: "conflict" });
    expect((await actions.release(ctx, saved.id)).rules).toEqual([{ id, name: "Rule" }]);
    const after = await rules.getWorkflow(ctx, id);
    expect(after.branches).toEqual(before.branches);
    expect(after.updatedBy).toBe(before.updatedBy);
    expect(await actions.list(ctx)).toEqual([]);
    expect((await records.get("Leads", (await lead()).id)).fields.Description).toBe("kept");
  });

  it("says so when the action behind a name is gone, and goes on with the next", async () => {
    const { ctx, actions, rules, lead } = await setup();
    const saved = await actions.save(ctx, input(set("one")));
    const { id } = await rules.saveWorkflow(
      ctx,
      rule([named(saved.id), { kind: "add_tags", tags: ["Hot"] }]),
    );
    await withOrg(ctx, (tx) =>
      tx.execute(sql`DELETE FROM automation_actions WHERE organization_id = ${ctx.orgId}`),
    );
    const created = await lead();
    expect((await rules.runs(ctx, id))[0]).toMatchObject({
      status: "failed",
      actions: [{ state: "failed", reason: "action_gone" }, { state: "done" }],
    });
    expect(await actions.failures(ctx)).toMatchObject([
      { source: "Rule", recordId: created.id, step: { reason: "action_gone" } },
    ]);
  });

  it("sends fixed values along, which cannot stand in for the record", async () => {
    const { ctx, actions, rules, webhook, lead } = await setup();
    const saved = await actions.save(
      ctx,
      input({
        kind: "webhook",
        method: "DELETE",
        url: "https://example.com/hook",
        fields: ["Company"],
        parameters: [
          { name: "team", value: "north" },
          { name: "id", value: "forged" },
        ],
      }),
    );
    await rules.saveWorkflow(ctx, rule([named(saved.id)]));
    await rules.setWebhooksEnabled(ctx, true);
    const { id } = await lead();
    expect(webhook).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "DELETE",
        payload: expect.objectContaining({ team: "north", id, Company: "Mep" }),
      }),
    );
  });

  it("is only for those who manage automation, and stays in its organization", async () => {
    const { ctx, actions } = await setup();
    const saved = await actions.save(ctx, input(set("one")));
    const { ctx: member } = await addAccessTestMember(ctx, { profile: "standard" });
    await expect(actions.list(member)).rejects.toMatchObject({ code: "forbidden" });
    await expect(actions.save(member, input(set("x"), "Mine"))).rejects.toMatchObject({
      code: "forbidden",
    });
    const { ctx: other } = await createTestOrganization();
    expect(await actions.list(other)).toEqual([]);
    await expect(actions.get(other, saved.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(actions.remove(other, saved.id)).rejects.toMatchObject({ code: "not_found" });
  });
});
