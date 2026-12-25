import { beforeEach, describe, expect, it } from "vitest";
import type { AccessData, AccessSnapshot } from "../access";
import { buildAccessSnapshot, standardPermissions } from "../access";
import type { Criteria, FieldValue } from "./contract";
import { createFixtureRecordService, type FixtureRecordServiceOptions } from "./fixture";
import { readyStore } from "./fixture/open-store";
import { TerritoryService } from "./fixture/territory-service";
import type { TerritoryInput } from "./territories";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ADMIN, LEAD, NORTH, SOUTH, OUTSIDER, OWNER] = [1, 2, 3, 4, 5, 6].map(uuid) as [
  string,
  string,
  string,
  string,
  string,
  string,
];
let org = "";
let count = 0;
beforeEach(() => {
  org = `org-territories-${++count}`;
});
const ctx = (userId = ADMIN, role: "admin" | "member" = userId === ADMIN ? "admin" : "member") => ({
  orgId: org,
  orgSlug: org,
  orgName: org,
  userId,
  role,
});
const system = (options: FixtureRecordServiceOptions = {}) =>
  createFixtureRecordService(ctx(), {
    system: true,
    listMemberIds: async () => [ADMIN, LEAD, NORTH, SOUTH, OUTSIDER, OWNER],
    ...options,
  });
const service = () => new TerritoryService(ctx());

const NO_RULES: TerritoryInput["rules"] = { Accounts: null, Leads: null, Deals: null };
const rule = (field: string, value: string, comparator = "equal") => ({
  rows: [{ field, comparator, value }] as never,
  pattern: "1",
});
const input = (name: string, over: Partial<TerritoryInput> = {}): TerritoryInput => ({
  name,
  description: "",
  parentId: null,
  managerId: null,
  memberIds: [],
  permission: "read",
  rules: NO_RULES,
  ...over,
});
const industry = (value: string) => ({ ...NO_RULES, Accounts: rule("Industry", value) });

/** What somebody may see right now, built like the application does from the stored territories. */
function snapshotOf(userId: string, over: Partial<AccessData> = {}): AccessSnapshot {
  const store = readyStore(ctx(), () => new Date());
  const on = store?.territorySettings.get("settings")?.active;
  return buildAccessSnapshot({
    orgId: org,
    userId,
    version: 1,
    profile: { id: "p", kind: "standard", permissions: standardPermissions() },
    fieldRows: [],
    roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
    members: [ADMIN, LEAD, NORTH, SOUTH, OUTSIDER, OWNER].map((id) => ({
      userId: id,
      roleId: "r",
      profileId: "p",
    })),
    groupMembers: [],
    defaults: ["Accounts", "Contacts", "Deals", "Leads"].map((module) => ({
      module,
      level: "private" as const,
    })),
    rules: [],
    territories: on ? [...(store?.territories.values() ?? [])] : [],
    ...over,
  });
}
const as = (userId: string, over?: Partial<AccessData>) =>
  createFixtureRecordService(ctx(userId), { access: async () => snapshotOf(userId, over) });
const inTerritories = async (module: string, id: string) =>
  (await system().get(module, id)).fields.Territories as FieldValue;
const owned = { Owner: OWNER };
const account = (name: string, industryName: string) =>
  system().create("Accounts", { Account_Name: name, Industry: industryName, ...owned });
const deal = (name: string, more: Record<string, unknown> = {}) =>
  system().create("Deals", {
    Deal_Name: name,
    Stage: "Qualification",
    Closing_Date: "2027-01-01",
    ...owned,
    ...more,
  } as never);
const ref = (module: string, id: string) => ({ module, id });

async function setUp() {
  const territories = service();
  await territories.start("scratch");
  const north = await territories.save(
    input("North", { managerId: LEAD, memberIds: [NORTH], rules: industry("Financial Services") }),
  );
  const south = await territories.save(
    input("South", { memberIds: [SOUTH], rules: industry("Education") }),
  );
  await territories.settled();
  return { territories, north, south };
}

describe("assignment by rule", () => {
  it("shows the field only while territories are on", async () => {
    const fields = async () =>
      (await system().getModule("Accounts")).fields.map(({ apiName }) => apiName);
    const before = await account("Early", "Financial Services");
    expect(before.fields).not.toHaveProperty("Territories");
    expect(await fields()).not.toContain("Territories");
    const { territories, north } = await setUp();
    expect(await fields()).toContain("Territories");
    expect((await system().getModule("Cases")).fields.map((f) => f.apiName)).not.toContain(
      "Territories",
    );
    expect(await inTerritories("Accounts", before.id)).toEqual([north.id]);
    await territories.activate(false);
    expect(await fields()).not.toContain("Territories");
    const after = await system().get("Accounts", before.id);
    expect(after.fields).not.toHaveProperty("Territories");
    expect(JSON.stringify(after)).not.toContain("$territories");
  });

  it("reads the days of a rule in the organization's zone, also once that changes", async () => {
    let zone = "America/New_York";
    const territories = new TerritoryService(ctx(), { timeZone: async () => zone });
    await territories.start("scratch");
    await territories.settled();
    const first = { ...NO_RULES, Accounts: rule("Created_Time", "2026-10-01") };
    const { id } = await territories.save(input("First day", { rules: first }));
    // 1 October 22:00 in New York, 2 October 02:00 by UTC and 05:00 in Istanbul.
    const late = await system({ now: () => new Date("2026-10-02T02:00:00.000Z") }).create(
      "Accounts",
      { Account_Name: "Late", ...owned },
    );
    expect(late.fields.Territories).toEqual([id]);
    await territories.settled();
    zone = "Europe/Istanbul";
    await territories.settled();
    expect((await territories.overview()).settings?.timeZone).toBe(zone);
    expect(await inTerritories("Accounts", late.id)).toBeNull();
    const { rulesRevision } = (await territories.overview()).settings ?? {};
    await territories.settled();
    expect((await territories.overview()).settings?.rulesRevision).toBe(rulesRevision);
  });

  it("follows a created and an edited account, and its contacts and deals with it", async () => {
    const { north, south } = await setUp();
    const created = await account("Follow", "Financial Services");
    expect(created.fields.Territories).toEqual([north.id]);
    const contact = await system().create("Contacts", {
      Last_Name: "Person",
      Account_Name: ref("Accounts", created.id),
      ...owned,
    } as never);
    const sale = await deal("Sale", { Account_Name: ref("Accounts", created.id) });
    expect(contact.fields.Territories).toEqual([north.id]);
    expect(sale.fields.Territories).toEqual([north.id]);
    const moved = await system().update("Accounts", created.id, { Industry: "Education" });
    expect(moved.fields.Territories).toEqual([south.id]);
    expect(await inTerritories("Contacts", contact.id)).toEqual([south.id]);
    expect(await inTerritories("Deals", sale.id)).toEqual([south.id]);
    await system().update("Accounts", created.id, { Industry: "Technology" });
    const history = await system().history.list("Accounts", created.id, { perPage: 50 });
    const told = history.events.flatMap(({ changes }) =>
      changes.filter(({ apiName }) => apiName === "Territories"),
    );
    expect(told.map(({ oldDisplay, newDisplay }) => [oldDisplay, newDisplay])).toContainEqual([
      "North",
      "South",
    ]);
  });

  it("puts a record only in the lowest territory whose whole path fits", async () => {
    const { territories, north } = await setUp();
    const child = await territories.save(
      input("North key accounts", {
        parentId: north.id,
        rules: { ...NO_RULES, Accounts: rule("Account_Name", "Key", "starts_with") },
      }),
    );
    await territories.settled();
    expect((await account("Key one", "Financial Services")).fields.Territories).toEqual([child.id]);
    expect((await account("Plain", "Financial Services")).fields.Territories).toEqual([north.id]);
    // The parent's rule does not fit, so the child's own does not count.
    expect((await account("Key two", "Education")).fields.Territories).not.toContain(child.id);
  });

  it("uses rules of leads and deals only after they are switched on", async () => {
    const { territories, north } = await setUp();
    const west = await territories.save(
      input("West", {
        rules: {
          Accounts: null,
          Leads: rule("Company", "West", "starts_with"),
          Deals: rule("Deal_Name", "West", "starts_with"),
        },
      }),
    );
    const parent = await account("Deal parent", "Financial Services");
    const lead = await system().create("Leads", {
      Last_Name: "L",
      Company: "West Ltd",
      ...owned,
    } as never);
    const sale = await deal("West sale", { Account_Name: ref("Accounts", parent.id) });
    expect(lead.fields.Territories).toBeNull();
    expect(sale.fields.Territories).toEqual([north.id]);
    await territories.switchRules({ leadRules: true, dealRules: true });
    await territories.settled();
    expect(await inTerritories("Leads", lead.id)).toEqual([west.id]);
    expect(await inTerritories("Deals", sale.id)).toEqual([west.id]);
    await territories.switchRules({ leadRules: false, dealRules: false });
    await territories.settled();
    expect(await inTerritories("Leads", lead.id)).toBeNull();
    expect(await inTerritories("Deals", sale.id)).toEqual([north.id]);
  });

  it("gives a contact of an account in several the one its owner works in", async () => {
    const { territories, north } = await setUp();
    await territories.save(
      input("Banks", { memberIds: [SOUTH], rules: industry("Financial Services") }),
    );
    await territories.settled();
    const parent = await account("Both", "Financial Services");
    expect(parent.fields.Territories).toHaveLength(2);
    const make = (owner: string) =>
      system().create("Contacts", {
        Last_Name: "P",
        Account_Name: ref("Accounts", parent.id),
        Owner: owner,
      } as never);
    expect((await make(NORTH)).fields.Territories).toEqual([north.id]);
    expect((await make(OUTSIDER)).fields.Territories).toBeNull();
  });

  it("cannot be written like an ordinary field", async () => {
    const { south } = await setUp();
    await expect(
      system().create("Accounts", { Account_Name: "X", Territories: [south.id] } as never),
    ).rejects.toThrow();
    const made = await account("Y", "Financial Services");
    await expect(
      system().update("Accounts", made.id, { Territories: [south.id] } as never),
    ).rejects.toThrow();
    await expect(
      system().massUpdate("Accounts", [made.id], { Territories: [south.id] } as never),
    ).rejects.toThrow();
  });
});

describe("assignment by hand", () => {
  it("stays when the rules change, and is taken out only by hand", async () => {
    const { territories, north, south } = await setUp();
    const made = await account("Hand", "Financial Services");
    await system().territories.assign("Accounts", [made.id], { add: [south.id] });
    expect(await inTerritories("Accounts", made.id)).toEqual([north.id, south.id]);
    await system().update("Accounts", made.id, { Industry: "Education" });
    expect(await inTerritories("Accounts", made.id)).toEqual([south.id]);
    await territories.save(input("South", { rules: NO_RULES }), {
      id: south.id,
      revision: south.revision,
    });
    await territories.settled();
    expect(await inTerritories("Accounts", made.id)).toEqual([south.id]);
    const shown = await system().territories.of("Accounts", made.id);
    expect(shown?.assigned).toMatchObject([
      { name: "South", assigned: "manually", assignedBy: ADMIN },
    ]);
    await system().territories.assign("Accounts", [made.id], { remove: [south.id] });
    expect(await inTerritories("Accounts", made.id)).toBeNull();
  });

  it("refuses to take out what a rule assigned, and more than the limit", async () => {
    const { territories, north, south } = await setUp();
    const made = await account("Auto", "Financial Services");
    await expect(
      system().territories.assign("Accounts", [made.id], { remove: [north.id] }),
    ).rejects.toMatchObject({ fieldErrors: { territories: expect.anything() } });
    const more = [];
    for (let index = 0; index < 9; index++)
      more.push((await territories.save(input(`T${index}`))).id);
    await system().territories.assign("Accounts", [made.id], { add: more });
    await expect(
      system().territories.assign("Accounts", [made.id], { add: [south.id] }),
    ).rejects.toThrow();
    const sale = await deal("One", { Account_Name: ref("Accounts", made.id) });
    expect(sale.fields.Territories).toBeNull();
    await expect(
      system().territories.assign("Deals", [sale.id], { add: more.slice(0, 2) }),
    ).rejects.toThrow();
    await system().territories.assign("Deals", [sale.id], { add: more.slice(0, 1) });
    expect(await inTerritories("Deals", sale.id)).toEqual(more.slice(0, 1));
  });

  it("is for managers of the territory who may edit the record", async () => {
    const { territories, north, south } = await setUp();
    const below = await territories.save(input("Below", { parentId: north.id }));
    const made = await account("Managed", "Financial Services");
    expect(
      (await as(LEAD).territories.of("Accounts", made.id))?.choices.map((c) => c.name),
    ).toEqual(["Below"]);
    await as(LEAD).territories.assign("Accounts", [made.id], { add: [below.id] });
    await expect(
      as(LEAD).territories.assign("Accounts", [made.id], { add: [south.id] }),
    ).rejects.toMatchObject({ messageKey: expect.anything() });
    // A member reads the record here, so changing it is refused; an outsider does not know it.
    await expect(
      as(NORTH).territories.assign("Accounts", [made.id], { add: [below.id] }),
    ).rejects.toThrow();
    await expect(
      as(OUTSIDER).territories.assign("Accounts", [made.id], { add: [below.id] }),
    ).rejects.toThrow(/not found/i);
    await expect(as(OUTSIDER).territories.of("Accounts", made.id)).rejects.toThrow(/not found/i);
    await expect(as(LEAD).territories.settle("Accounts", [made.id])).rejects.toThrow();
  });

  it("does not turn a shared record into one of a territory", async () => {
    const { north } = await setUp();
    const shared = await account("Shared", "Education");
    await as(OWNER).sharing.save("Accounts", shared.id, {
      ...{ type: "private", revision: null },
      members: [{ kind: "user", id: LEAD, level: "read_write_delete", related: false }],
    });
    const { territories } = as(LEAD);
    expect((await territories.of("Accounts", shared.id))?.choices).toEqual([]);
    await expect(
      territories.assign("Accounts", [shared.id], { add: [north.id] }),
    ).rejects.toMatchObject({ code: "permission_denied" });
    await as(OWNER).sharing.revoke("Accounts", shared.id);
    await expect(as(LEAD).get("Accounts", shared.id)).rejects.toThrow(/not found/i);
  });
});

describe("access through a territory, one test per way in", () => {
  const ways: Record<string, (userId: string, id: string) => Promise<boolean>> = {
    get: (user, id) =>
      as(user)
        .get("Accounts", id)
        .then(
          () => true,
          () => false,
        ),
    list: async (user, id) =>
      (
        await as(user).list("Accounts", { viewId: "all-accounts", page: 1, perPage: 100 } as never)
      ).records.some((record) => record.id === id),
    readAll: async (user, id) =>
      (
        await as(user).readAll("Accounts", {
          viewId: "all-accounts",
          fields: ["Account_Name"],
        } as never)
      ).some((record) => record.id === id),
    scan: async (user, id) => {
      for (const record of await as(user).scan("Accounts")) if (record?.id === id) return true;
      return false;
    },
    openView: async (user, id) => {
      const view = await as(user).openView("Accounts", { viewId: "all-accounts" });
      for await (const record of view) if (record.id === id) return true;
      return false;
    },
    summarize: async (user) =>
      (
        await as(user).summarize("Accounts", {
          viewId: "all-accounts",
          groupBy: "Industry",
          filters: { field: "Account_Name", comparator: "equal", value: "Secretive" },
        } as never)
      ).some(({ count }) => count > 0),
    duplicates: async (user, id) =>
      JSON.stringify(await as(user).findDuplicateGroups("Accounts", ["Account_Name"])).includes(
        `"${id}"`,
      ),
    delete: (user, id) =>
      as(user)
        .previewDelete("Accounts", [id])
        .then(
          () => true,
          // Whoever reads the record is told that the right is missing, others that it is not there.
          (error: Error) => error.name === "ForbiddenError",
        ),
    count: async (user) =>
      JSON.stringify(
        await as(user).count("Accounts", { viewId: "all-accounts", search: "Secretive" } as never),
      ).includes("1"),
    search: async (user, id) =>
      JSON.stringify(await as(user).search({ text: "Secretive", modules: ["Accounts"] })).includes(
        `"${id}"`,
      ),
    history: (user, id) =>
      as(user)
        .history.list("Accounts", id, { perPage: 10 })
        .then(
          ({ events }) => events.length > 0,
          () => false,
        ),
    territories: (user, id) =>
      as(user)
        .territories.of("Accounts", id)
        .then(
          (found) => found !== null,
          () => false,
        ),
  };
  it.each(Object.keys(ways))("%s", async (way) => {
    const open = ways[way] as (typeof ways)[string];
    const { territories, north } = await setUp();
    const { id } = await account("Secretive", "Financial Services");
    if (way === "duplicates") await account("Secretive", "Financial Services");
    const who = async () => ({
      member: await open(NORTH, id),
      manager: await open(LEAD, id),
      other: await open(SOUTH, id),
      outsider: await open(OUTSIDER, id),
    });
    expect(await who()).toEqual({ member: true, manager: true, other: false, outsider: false });
    // Leaves the territory.
    const without = await territories.save(
      input("North", { managerId: LEAD, rules: industry("Financial Services") }),
      { id: north.id, revision: north.revision },
    );
    expect(await open(NORTH, id)).toBe(false);
    expect(await open(LEAD, id)).toBe(true);
    // The rule changes; nothing waits for the run over the stored records.
    await territories.save(input("North", { managerId: LEAD, rules: industry("Education") }), {
      id: north.id,
      revision: without.revision,
    });
    expect(await open(LEAD, id)).toBe(false);
    expect(await open(SOUTH, id)).toBe(false);
  });

  it("ends when the territory is deleted or the feature is switched off", async () => {
    const { territories, north, south } = await setUp();
    const bank = await account("Bank", "Financial Services");
    const school = await account("School", "Education");
    const get = ways.get as (typeof ways)[string];
    expect(await get(SOUTH, school.id)).toBe(true);
    await territories.remove(south.id);
    expect(await get(SOUTH, school.id)).toBe(false);
    expect(await get(NORTH, bank.id)).toBe(true);
    await territories.activate(false);
    expect(await get(NORTH, bank.id)).toBe(false);
    await system().update("Accounts", bank.id, { Industry: "Education" });
    await territories.activate(true);
    // It fits no more, which counts before the rules have run again.
    expect(await get(NORTH, bank.id)).toBe(false);
    expect(north.id).toBeTruthy();
  });

  it("writes and deletes only with the right to it", async () => {
    const { territories, north } = await setUp();
    const { id } = await account("Rights", "Financial Services");
    const edit = (user: string) => as(user).update("Accounts", id, { Website: "a.test" } as never);
    await expect(edit(NORTH)).rejects.toMatchObject({ name: "ForbiddenError" });
    await edit(LEAD);
    await expect(as(LEAD).delete("Accounts", [id])).rejects.toMatchObject({
      name: "ForbiddenError",
    });
    await territories.save(
      input("North", {
        managerId: LEAD,
        memberIds: [NORTH],
        permission: "read_write_delete",
        rules: industry("Financial Services"),
      }),
      { id: north.id, revision: north.revision },
    );
    await edit(NORTH);
    const child = await as(NORTH).create("Notes", {
      Note_Title: "N",
      Note_Content: "N",
      Parent_Id: ref("Accounts", id),
    } as never);
    await expect(as(SOUTH).get("Notes", child.id)).rejects.toThrow();
    await as(NORTH).delete("Accounts", [id]);
  });

  it("hides linked records and the field itself like any other", async () => {
    await setUp();
    const parent = await account("Linked", "Financial Services");
    const contact = await system().create("Contacts", {
      Last_Name: "Mine",
      Owner: OUTSIDER,
      Account_Name: ref("Accounts", parent.id),
    } as never);
    const seen = await as(OUTSIDER).get("Contacts", contact.id);
    expect(JSON.stringify(seen.fields.Account_Name)).not.toContain("Linked");
    const hidden = as(NORTH, {
      fieldRows: [{ module: "Accounts", field: "Territories", access: "hidden" }],
    });
    const record = await hidden.get("Accounts", parent.id);
    expect(record.fields).not.toHaveProperty("Territories");
    expect(await hidden.territories.of("Accounts", parent.id)).toBeNull();
    await expect(
      hidden.list("Accounts", {
        viewId: "all-accounts",
        page: 1,
        perPage: 10,
        filters: { field: "Territories", comparator: "is_not_empty", value: null },
      } as never),
    ).rejects.toMatchObject({ name: "ForbiddenError" });
  });
});

describe("lists by territory", () => {
  it("filters by one and by several territories", async () => {
    const { north, south } = await setUp();
    const bank = await account("Bank", "Financial Services");
    const school = await account("School", "Education");
    const find = async (criteria: Criteria) =>
      (
        await system().readAll("Accounts", {
          viewId: "all-accounts",
          fields: ["Account_Name"],
          filters: criteria,
        } as never)
      ).map(({ id }) => id);
    const is = (value: string | string[]) =>
      ({ field: "Territories", comparator: "equal", value }) as Criteria;
    expect(await find(is(north.id))).toContain(bank.id);
    expect(await find(is(north.id))).not.toContain(school.id);
    expect(await find(is([north.id, south.id]))).toEqual(
      expect.arrayContaining([bank.id, school.id]),
    );
  });
});

describe("setting it up", () => {
  it("is for people who manage users", async () => {
    await setUp();
    const service = (over?: Partial<AccessData>) =>
      new TerritoryService(ctx(NORTH), { access: async () => snapshotOf(NORTH, over) });
    for (const refused of [
      () => service().overview(),
      () => service().save(input("Mine", { memberIds: [NORTH] })),
      () => service().activate(false),
      () => service().run(),
      () => service().switchRules({ leadRules: true, dealRules: true }),
    ])
      await expect(refused()).rejects.toMatchObject({ name: "ForbiddenError" });
    const permissions = standardPermissions();
    permissions.admin.userManagement = true;
    const manager = service({ profile: { id: "p", kind: "custom", permissions } });
    await expect(manager.overview()).resolves.toMatchObject({ settings: { active: true } });
  });

  it("refuses loops, repeated names, strangers and broken rules", async () => {
    const people = async () => ({
      members: [{ userId: NORTH, roleId: "r" }],
      roles: [],
    });
    const territories = new TerritoryService(ctx(), { people });
    await territories.start("scratch");
    const top = await territories.save(input("Top"));
    const below = await territories.save(input("Below", { parentId: top.id }));
    const bad = (value: Partial<TerritoryInput>, field: string) =>
      expect(territories.save(input("Other", value), undefined), field).rejects.toMatchObject({
        fieldErrors: { [field]: expect.anything() },
      });
    await expect(
      territories.save(input("Top", { parentId: below.id }), {
        id: top.id,
        revision: top.revision,
      }),
    ).rejects.toMatchObject({ fieldErrors: { parentId: expect.anything() } });
    await bad({ name: "TOP" }, "name");
    await bad({ memberIds: [OUTSIDER] }, "memberIds");
    await bad({ managerId: OUTSIDER }, "managerId");
    await bad({ rules: { ...NO_RULES, Accounts: rule("Nothing", "x") } }, "rules.Accounts");
    await bad({ rules: { ...NO_RULES, Accounts: rule("Territories", top.id) } }, "rules.Accounts");
    await expect(
      territories.save(input("Top"), { id: top.id, revision: 99 }),
    ).rejects.toMatchObject({ name: "ConflictError" });
  });

  it("can start from the roles", async () => {
    const people = async () => ({
      members: [
        { userId: ADMIN, roleId: "a" },
        { userId: NORTH, roleId: "b" },
        { userId: SOUTH, roleId: "b" },
      ],
      roles: [
        { id: "a", name: "Head", parentRoleId: null },
        { id: "b", name: "Sales", parentRoleId: "a" },
      ],
    });
    const territories = new TerritoryService(ctx(), { people });
    await territories.start("roles");
    const { territories: made } = await territories.overview();
    const head = made.find(({ name }) => name === "Head");
    expect(head).toMatchObject({ managerId: ADMIN, parentId: null });
    expect(made.find(({ name }) => name === "Sales")).toMatchObject({
      parentId: head?.id,
      managerId: null,
      memberIds: [NORTH, SOUTH],
    });
    await expect(territories.start("scratch")).rejects.toMatchObject({ name: "ConflictError" });
  });

  it("keeps organizations apart", async () => {
    const { north } = await setUp();
    org = `${org}-other`;
    const { id } = await account("Elsewhere", "Financial Services");
    expect(
      await as(NORTH)
        .get("Accounts", id)
        .then(
          () => true,
          () => false,
        ),
    ).toBe(false);
    await expect(service().save(input("X"), { id: north.id, revision: 1 })).rejects.toThrow();
    await expect(
      system().territories.assign("Accounts", [id], { add: [north.id] }),
    ).rejects.toThrow();
  });
});
