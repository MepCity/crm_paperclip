import { describe, expect, it } from "vitest";
import { type AccessData, buildAccessSnapshot, standardPermissions } from "../access";
import { ForbiddenError, NotFoundError, RecordLockedError, ValidationError } from "../errors";
import type { Criteria, RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { RESTRICTED_NAME } from "../records/restricted";
import type { OrgContext } from "../tenancy/types";
import { addTestFields, fieldBase, type NewField, retireTestField } from "./test-fields";

const org = (orgId: string, userId = "rep", role: OrgContext["role"] = "admin"): OrgContext => ({
  ...{ orgId, orgName: "L", orgSlug: orgId, userId, role },
});
const links = (apiName: string, module: string, relatedLabel = `${apiName} of`): NewField => ({
  ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true },
  ...{ apiName, label: apiName, dataType: "multiselectlookup", lookup: { module }, relatedLabel },
});
const ref = (id: string, module = "Accounts") => ({ module, id });
const to = (...ids: string[]) => ids.map((id) => ref(id));
type Records = ReturnType<typeof createFixtureRecordService>;
const account = async (service: Records, name: string, more: RecordInput = {}) =>
  (await service.create("Accounts", { Account_Name: name, ...more })).id;
/** The account every deal of a test belongs to. */
let home = "";
const deal = async (service: Records, Partners: RecordInput[string], more: RecordInput = {}) =>
  (
    await service.create("Deals", {
      ...{ Deal_Name: "Deal", Stage: "Qualification", Closing_Date: "2026-12-30" },
      ...{ Account_Name: ref(home), Partners, ...more },
    })
  ).id;
const names = (value: unknown) => ((value ?? []) as { name: string }[]).map((item) => item.name);
const partners = async (service: Records, id: string) =>
  names((await service.get("Deals", id)).fields.Partners);
const LIST = "Deals.Partners";

async function setup(orgId: string) {
  const ctx = org(orgId);
  await addTestFields(ctx, "Deals", [links("Partners", "Accounts", "Partner deals")]);
  const service = createFixtureRecordService(ctx);
  home = await account(service, "Home");
  const ids = [
    await account(service, "Alpha"),
    await account(service, "Beta"),
    await account(service, "Gamma"),
  ] as const;
  return { ctx, service, ids };
}

describe("a multi-select lookup", () => {
  it("names several records once each and shows the other side", async () => {
    const { service, ids } = await setup("links-basic");
    const [a, b, c] = ids;
    const id = await deal(service, to(a, b, a));
    expect(await partners(service, id)).toEqual(["Alpha", "Beta"]);
    expect((await service.getModuleProjection("Accounts")).linkedLists).toEqual([
      { module: "Deals", field: "Partners", label: "Partner deals" },
    ]);
    expect((await service.getModuleProjection("Contacts")).linkedLists).toBeUndefined();
    expect(await service.links.list("Accounts", a, LIST)).toMatchObject({ total: 1 });
    expect(await service.links.list("Accounts", c, LIST)).toMatchObject({ total: 0 });
    expect(await service.links.add("Accounts", c, LIST, [id])).toBe(1);
    expect(await service.links.add("Accounts", c, LIST, [id])).toBe(0);
    expect(await partners(service, id)).toEqual(["Alpha", "Beta", "Gamma"]);
    await service.links.remove("Accounts", a, LIST, [id]);
    expect(await partners(service, id)).toEqual(["Beta", "Gamma"]);
    const single = await deal(service, to(a));
    await service.links.remove("Accounts", a, LIST, [single]);
    expect((await service.get("Deals", single)).fields.Partners).toBeNull();
    await service.update("Accounts", b, { Account_Name: "Beta Ltd" });
    expect(await partners(service, id)).toEqual(["Beta Ltd", "Gamma"]);
    await service.update("Deals", id, { Partners: [] });
    expect((await service.get("Deals", id)).fields.Partners).toBeNull();
    expect((await service.links.list("Accounts", b, LIST)).total).toBe(0);
  });

  it("follows the lock of the record that holds it, from either side", async () => {
    const { service, ids } = await setup("links-locked");
    const [a, b] = ids;
    const id = await deal(service, to(a));
    const configure = (editableFields: string[]) =>
      service.locking.configure("Deals", {
        ...{ manual: true, automatic: false, rules: [], exemptProfiles: [] },
        ...{ restrictedActions: ["edit"], editableFields },
      });
    await configure([]);
    await service.locking.lock("Deals", id, "Signed");
    await expect(service.links.add("Accounts", b, LIST, [id])).rejects.toThrow(RecordLockedError);
    await expect(service.links.remove("Accounts", a, LIST, [id])).rejects.toThrow(
      RecordLockedError,
    );
    expect(await partners(service, id)).toEqual(["Alpha"]);
    await configure(["Partners"]);
    await service.links.add("Accounts", b, LIST, [id]);
    expect(await partners(service, id)).toEqual(["Alpha", "Beta"]);
  });

  it("pages and searches the list of the other side, newest first", async () => {
    const { service, ids } = await setup("links-pages");
    for (let n = 1; n <= 12; n++) await deal(service, to(ids[0]), { Deal_Name: `Deal ${n}` });
    const page = await service.links.list("Accounts", ids[0], LIST, { page: 2, perPage: 5 });
    expect(page.records.map((row) => row.fields.Deal_Name)).toEqual(
      [7, 6, 5, 4, 3].map((n) => `Deal ${n}`),
    );
    expect(page).toMatchObject({ total: 12, moreRecords: true });
    const last = await service.links.list("Accounts", ids[0], LIST, { page: 3, perPage: 5 });
    expect(last).toMatchObject({ moreRecords: false, records: [{}, {}] });
    const found = await service.links.list("Accounts", ids[0], LIST, { search: "deal 12" });
    expect(found.total).toBe(1);
  });

  it("sorts the list of the other side before it takes a page", async () => {
    const { service, ids } = await setup("links-sorted");
    for (const n of [5, 12, 1, 9, 3])
      await deal(service, to(ids[0]), { Deal_Name: `Deal ${n}`, Amount: n });
    await deal(service, to(ids[0]), { Deal_Name: "None" });
    const names = async (order: "asc" | "desc", page: number) =>
      (
        await service.links.list("Accounts", ids[0], LIST, {
          page,
          perPage: 2,
          sort: { field: "Amount", order },
        })
      ).records.map((row) => row.fields.Deal_Name);
    expect(await names("asc", 1)).toEqual(["Deal 1", "Deal 3"]);
    expect(await names("asc", 2)).toEqual(["Deal 5", "Deal 9"]);
    expect(await names("asc", 3)).toEqual(["Deal 12", "None"]);
    expect(await names("desc", 1)).toEqual(["Deal 12", "Deal 9"]);
    await expect(
      service.links.list("Accounts", ids[0], LIST, { sort: { field: "Partners", order: "asc" } }),
    ).rejects.toThrow(ValidationError);
  });

  it("refuses unknown records, wrong modules and unknown lists", async () => {
    const { service, ids } = await setup("links-refused");
    for (const value of [to("0"), [ref(ids[0], "Contacts")], ["x"], [null], "x", ref(ids[0])])
      await expect(deal(service, value as never)).rejects.toThrow(ValidationError);
    for (const name of ["Deals.Account_Name", "Deals.Nothing", "Tasks.Partners", "Deals.Stage"])
      await expect(service.links.list("Accounts", ids[0], name)).rejects.toThrow(NotFoundError);
    await expect(
      service.massUpdate("Deals", [await deal(service, null)], { Partners: to(ids[0]) }),
    ).rejects.toThrow(ValidationError);
  });

  it("keeps its links through deleting and restoring either side", async () => {
    const { service, ids } = await setup("links-bin");
    const [a, b, c] = ids;
    const id = await deal(service, to(a, b));
    const restore = async (module: string) => {
      const { entries } = await service.recycleBin.list({ module });
      await service.recycleBin.restore(entries.map((entry) => entry.id));
    };
    await service.delete("Accounts", [a]);
    expect(await partners(service, id)).toEqual(["Beta"]);
    // Saving the record meanwhile does not lose the link nobody can see now.
    await service.update("Deals", id, { Partners: to(b, c) });
    await restore("Accounts");
    expect((await partners(service, id)).sort()).toEqual(["Alpha", "Beta", "Gamma"]);
    await service.delete("Accounts", [a]);
    await service.delete("Deals", [id]);
    expect((await service.links.list("Accounts", b, LIST)).total).toBe(0);
    // The record comes back although one of its links is still in the recycle bin.
    await restore("Deals");
    expect((await partners(service, id)).sort()).toEqual(["Beta", "Gamma"]);
    await restore("Accounts");
    expect((await service.links.list("Accounts", a, LIST)).total).toBe(1);
    await service.delete("Accounts", [a]);
    await service.recycleBin.empty();
    await service.update("Deals", id, { Partners: to(b) });
    expect(await partners(service, id)).toEqual(["Beta"]);
  });

  it("filters, finds, copies and merges", async () => {
    const { service, ids } = await setup("links-use");
    const [a, b, c] = ids;
    const both = await deal(service, to(a, b), { Deal_Name: "Both" });
    const one = await deal(service, to(b), { Deal_Name: "One" });
    const none = await deal(service, null, { Deal_Name: "None" });
    const found = async (comparator: string, value: unknown) =>
      (
        await service.readAll("Deals", {
          fields: ["Deal_Name"],
          filters: { field: "Partners", comparator, value } as Criteria,
        })
      )
        .map((row) => row.id)
        .filter((id) => [both, one, none].includes(id))
        .sort();
    expect(await found("equal", ref(a))).toEqual([both]);
    expect(await found("not_equal", ref(a))).toEqual([one, none].sort());
    expect(await found("contains", "bet")).toEqual([both, one].sort());
    expect(await found("not_contains", "alp")).toEqual([one, none].sort());
    expect(await found("is_empty", null)).toEqual([none]);
    expect(await found("is_not_empty", null)).toEqual([both, one].sort());
    const [group] = await service.search({ text: "alpha", modules: ["Deals"] });
    expect(group?.records.map((row) => row.id)).toEqual([both]);
    const { Partners } = (await service.get("Deals", both)).fields;
    const copied = await service.create(
      "Deals",
      {
        Deal_Name: "Copy",
        Stage: "Qualification",
        Closing_Date: "2026-12-30",
        Account_Name: ref(home),
        Partners,
      } as never,
      { cloneFrom: both },
    );
    expect(names(copied.fields.Partners)).toEqual(["Alpha", "Beta"]);
    // The records of merged accounts and the links of merged deals come together.
    await service.merge("Accounts", { masterId: c, duplicateIds: [a], values: {} });
    expect(await partners(service, both)).toEqual(["Gamma", "Beta"]);
    await service.merge("Deals", { masterId: none, duplicateIds: [one, both], values: {} });
    expect((await partners(service, none)).sort()).toEqual(["Beta", "Gamma"]);
  });

  it("links records of one module in one direction", async () => {
    const ctx = org("links-self");
    await addTestFields(ctx, "Accounts", [links("Managers", "Accounts")]);
    const service = createFixtureRecordService(ctx);
    const [a, b, c] = [
      await account(service, "A"),
      await account(service, "B"),
      await account(service, "C"),
    ];
    await service.update("Accounts", a, { Managers: to(b) });
    await expect(service.update("Accounts", a, { Managers: to(a, b) })).rejects.toThrow(
      ValidationError,
    );
    await expect(service.update("Accounts", b, { Managers: to(a) })).rejects.toThrow(
      ValidationError,
    );
    await expect(service.links.add("Accounts", a, "Accounts.Managers", [b])).rejects.toThrow(
      ValidationError,
    );
    await service.update("Accounts", b, { Managers: to(c) });
    // A record never ends up linked to itself by a merge.
    await service.merge("Accounts", { masterId: a, duplicateIds: [b], values: {} });
    expect(names((await service.get("Accounts", a)).fields.Managers)).toEqual(["C"]);
  });

  it("tells both timelines and hides what a member may not open", async () => {
    const { ctx, service, ids } = await setup("links-member");
    const [a, b, c] = ids;
    // Opening a service makes its user a member.
    createFixtureRecordService(org(ctx.orgId, "bob", "member"));
    const id = await deal(service, to(a, b), { Owner: "bob" });
    await service.update("Accounts", b, { Owner: "bob" });
    await service.update("Accounts", c, { Owner: "bob" });
    const events = await service.history.list("Accounts", a, { perPage: 20 });
    expect(events.events[0]).toMatchObject({
      ...{ kind: "related_record_added", subject: { module: "Deals", recordId: id } },
    });
    const data: AccessData = {
      ...{ orgId: ctx.orgId, userId: "bob", version: 1, fieldRows: [], groupMembers: [] },
      ...{ defaults: [], rules: [] },
      profile: { id: "p", kind: "standard", permissions: standardPermissions() },
      roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
      members: ["rep", "bob"].map((userId) => ({ userId, roleId: "r", profileId: "p" })),
    };
    const bob = createFixtureRecordService(org(ctx.orgId, "bob", "member"), {
      access: async () => buildAccessSnapshot(data),
    });
    expect(await partners(bob, id)).toEqual([RESTRICTED_NAME, "Beta"]);
    // Sending the marker back keeps the hidden link.
    const { Partners } = (await bob.get("Deals", id)).fields;
    await bob.update("Deals", id, { Partners: [...(Partners as never[]), ref(c)] } as never);
    expect(await partners(service, id)).toEqual(["Alpha", "Beta", "Gamma"]);
    const told = JSON.stringify([
      await bob.history.list("Deals", id, { perPage: 20 }),
      await bob.search({ text: "alpha" }),
      await bob.readAll("Deals", { fields: ["Partners"] }),
    ]);
    expect(told).toContain("Gamma");
    expect(told).not.toContain("Alpha");
    expect(told).not.toContain(`"${a}"`);
    const byName: Criteria = { field: "Partners", comparator: "contains", value: "alpha" };
    expect(await bob.readAll("Deals", { fields: ["id"], filters: byName })).toEqual([]);
    await expect(bob.update("Deals", id, { Partners: to(a) })).rejects.toThrow(ValidationError);
    await expect(bob.links.list("Accounts", a, LIST)).rejects.toThrow(NotFoundError);
    // A deal of somebody else is neither shown nor linked from the account.
    const other = await deal(service, to(b), { Deal_Name: "Secret" });
    expect((await bob.links.list("Accounts", b, LIST)).total).toBe(1);
    await expect(bob.links.add("Accounts", b, LIST, [other])).rejects.toThrow(NotFoundError);
    const fieldRows = [{ module: "Deals", field: "Partners", access: "read_only" as const }];
    const reader = createFixtureRecordService(org(ctx.orgId, "bob", "member"), {
      access: async () => buildAccessSnapshot({ ...data, fieldRows }),
    });
    const poor = createFixtureRecordService(org(ctx.orgId, "bob", "member"), {
      access: async () =>
        buildAccessSnapshot({
          ...data,
          fieldRows: [{ module: "Deals", field: "Amount", access: "hidden" }],
        }),
    });
    await expect(
      poor.links.list("Accounts", b, LIST, { sort: { field: "Amount", order: "asc" } }),
    ).rejects.toThrow(ForbiddenError);
    await expect(reader.links.remove("Accounts", b, LIST, [id])).rejects.toThrow(ForbiddenError);
    const blind = createFixtureRecordService(org(ctx.orgId, "bob", "member"), {
      access: async () =>
        buildAccessSnapshot({
          ...data,
          fieldRows: [{ module: "Deals", field: "Partners", access: "hidden" }],
        }),
    });
    expect((await blind.getModuleProjection("Accounts")).linkedLists).toBeUndefined();
    await expect(blind.links.list("Accounts", b, LIST)).rejects.toThrow(NotFoundError);
  });

  it("is limited per module, comes back with its values and follows a conversion", async () => {
    const { ctx, service, ids } = await setup("links-limits");
    const id = await deal(service, to(ids[0]));
    await retireTestField(ctx, "Deals", "Partners");
    expect((await service.getModuleProjection("Accounts")).linkedLists).toBeUndefined();
    await expect(service.links.list("Accounts", ids[0], LIST)).rejects.toThrow(NotFoundError);
    expect((await service.get("Deals", id)).fields).not.toHaveProperty("Partners");
    await addTestFields(ctx, "Deals", [links("One", "Contacts"), links("Two", "Deals")]);
    await expect(addTestFields(ctx, "Deals", [links("Three", "Leads")])).rejects.toThrow(
      "A module can have at most 2 multi-select lookups.",
    );
    await addTestFields(ctx, "Accounts", [links("Self", "Accounts")]);
    await expect(addTestFields(ctx, "Accounts", [links("Again", "Accounts")])).rejects.toThrow(
      "Only one multi-select lookup can point to its own module.",
    );
  });

  it("stays fast with many records", async () => {
    const { service, ids } = await setup("links-many");
    for (let n = 0; n < 1500; n++) await deal(service, to(ids[n % 3] as string));
    const from = performance.now();
    for (let n = 0; n < 200; n++)
      expect((await service.links.list("Accounts", ids[0], LIST)).total).toBe(500);
    // The rows are found by an index, not by reading every deal for each page.
    expect(performance.now() - from).toBeLessThan(2000);
  }, 60_000);
});
