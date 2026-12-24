import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../../access";
import type { AccessData, DefaultAccess } from "../../access/types";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import { type RecordShareInput, type ShareMember, shareKey } from "../record-shares";
import { installSharerAccess } from "../sharer-access";
import { createFixtureRecordService } from "./index";
import { loadedStore } from "./open-store";

/** `boss` is above `owner`; `mate` and `other` stand beside them in a role of their own. */
const PEOPLE = { boss: "ceo", owner: "sales", mate: "desk", other: "desk", viewer: "desk" };
type Person = keyof typeof PEOPLE;
let next = 0;

function organization() {
  const orgId = `share-org-${++next}`;
  const state = {
    defaults: {} as Record<string, DefaultAccess>,
    roles: { ...PEOPLE } as Record<Person, string>,
    groups: { north: ["mate"] } as Record<string, Person[]>,
    left: new Set<Person>(),
    /** Whose profile may not share, or not even open the module. */
    noShare: new Set<Person>(["viewer"]),
    noLeads: new Set<Person>(),
  };
  const snapshot = (userId: Person) => {
    const permissions = standardPermissions();
    permissions.tools.share = state.noShare.has(userId)
      ? []
      : ["Leads", "Accounts", "Contacts", "Deals", "Products", "Cases"];
    permissions.tools.changeOwner = ["Leads", "Accounts"];
    permissions.tools.massUpdate = ["Leads"];
    if (state.noLeads.has(userId)) permissions.modules.Leads.view = false;
    return buildAccessSnapshot({
      orgId,
      userId,
      version: 1,
      profile: { id: "p", kind: "standard", permissions },
      fieldRows: [],
      roles: [
        { id: "ceo", name: "CEO", parentRoleId: null, shareWithPeers: false },
        { id: "sales", name: "Sales", parentRoleId: "ceo", shareWithPeers: false },
        { id: "desk", name: "Desk", parentRoleId: "ceo", shareWithPeers: false },
      ],
      members: (Object.keys(PEOPLE) as Person[])
        .filter((id) => !state.left.has(id))
        .map((id) => ({ userId: id, roleId: state.roles[id], profileId: "p" })),
      groupMembers: Object.entries(state.groups).flatMap(([groupId, ids]) =>
        ids.map((memberId) => ({ groupId, kind: "user" as const, memberId })),
      ),
      defaults: ["Leads", "Accounts", "Contacts", "Deals", "Products", "Cases", "Tasks"].map(
        (module) => ({ module, level: state.defaults[module] ?? "private" }),
      ),
      rules: [],
    } satisfies AccessData);
  };
  const as = (userId: Person) => {
    const ctx: OrgContext = { orgId, orgSlug: "s", orgName: "S", userId, role: "member" };
    return createFixtureRecordService(ctx, {
      access: async () => snapshot(userId),
      listMemberIds: async () =>
        (Object.keys(PEOPLE) as Person[]).filter((id) => !state.left.has(id)),
      listRoleIds: async () => ["ceo", "sales", "desk"],
      listGroupIds: async () => Object.keys(state.groups),
    });
  };
  installSharerAccess(async (_ctx, userId) =>
    state.left.has(userId as Person) ? null : snapshot(userId as Person),
  );
  const share = async (
    id: string,
    members: (Partial<ShareMember> & { id: string })[],
    { by = "owner" as Person, module = "Leads" } = {},
  ) => {
    const service = as(by);
    const { share: before } = await service.sharing.info(module, id);
    return service.sharing.save(module, id, {
      type: "private",
      revision: before?.revision ?? null,
      members: members.map((one) => ({ kind: "user", level: "read", related: false, ...one })),
    });
  };
  const lead = async () =>
    (await as("owner").create("Leads", { Last_Name: "Kaya", Company: "Steel" })).id;
  return { state, as, share, lead, orgId };
}

let org: ReturnType<typeof organization>;
beforeEach(() => {
  org = organization();
});
afterEach(() => installSharerAccess(undefined));

const reads = (who: Person, id: string, module = "Leads") =>
  org
    .as(who)
    .get(module, id)
    .then(
      (record) => record.$access ?? "own",
      (error) => {
        if (error instanceof NotFoundError) return "none";
        throw error;
      },
    );

describe("what a shared record allows", () => {
  it.each([
    ["read", "allowed", "refused", "refused"],
    ["read_write", "allowed", "refused", "refused"],
    ["read_write_delete", "allowed", "allowed", "allowed"],
  ] as const)("level %s", async (level, _read, owner, remove) => {
    const id = await org.lead();
    expect(await reads("mate", id)).toBe("none");
    await org.share(id, [{ id: "mate", level }]);
    expect(await reads("mate", id)).toBe(level);
    expect(await reads("other", id)).toBe("none");
    const attempt = (work: () => Promise<unknown>) =>
      work().then(
        () => "allowed",
        (error) => {
          if (error instanceof ForbiddenError) return "refused";
          throw error;
        },
      );
    const mate = org.as("mate");
    const edit = level === "read" ? "refused" : "allowed";
    expect(await attempt(() => mate.update("Leads", id, { Company: "Wood" }))).toBe(edit);
    expect(await attempt(() => mate.massUpdate("Leads", [id], { Lead_Status: "Contacted" }))).toBe(
      edit,
    );
    for (const change of [
      () => mate.update("Leads", id, { Owner: "other" }),
      () => mate.changeOwner("Leads", [id], "other"),
    ])
      expect(await attempt(change)).toBe(owner);
    // The new owner has it; the share stays with the record.
    expect(await attempt(() => org.as("mate").delete("Leads", [id]))).toBe(remove);
  });

  it("reaches roles, groups and everybody, and follows who belongs to them", async () => {
    const id = await org.lead();
    await org.share(id, [{ kind: "group", id: "north" }]);
    expect(await reads("mate", id)).toBe("read");
    org.state.groups.north = ["other"];
    expect(await reads("mate", id)).toBe("none");
    expect(await reads("other", id)).toBe("read");

    await org.share(id, [{ kind: "role", id: "desk", level: "read_write" }]);
    expect(await reads("mate", id)).toBe("read_write");
    org.state.roles.mate = "sales";
    expect(await reads("mate", id)).toBe("none");

    const { share } = await org.as("owner").sharing.info("Leads", id);
    await org.as("owner").sharing.save("Leads", id, {
      type: "public",
      revision: share?.revision ?? null,
      level: "read",
    });
    expect(await reads("mate", id)).toBe("read");
    expect((await org.as("mate").sharing.info("Leads", id)).type).toBe("public");
  });

  it("gives the highest of several levels, and never more than the profile", async () => {
    const id = await org.lead();
    await org.share(id, [
      { id: "mate", level: "read" },
      { kind: "group", id: "north", level: "read_write_delete" },
    ]);
    expect(await reads("mate", id)).toBe("read_write_delete");
    org.state.noLeads.add("mate");
    await expect(org.as("mate").get("Leads", id)).rejects.toThrow(ForbiddenError);
  });

  it("ends in a service that is already in use when it is revoked", async () => {
    const id = await org.lead();
    await org.share(id, [{ id: "mate" }]);
    const mate = org.as("mate");
    const list = () => mate.list("Leads", { viewId: "all-leads", page: 1, perPage: 10 });
    expect((await list()).records).toHaveLength(1);
    await org.as("owner").sharing.revoke("Leads", id);
    expect((await list()).records).toHaveLength(0);
    await expect(mate.get("Leads", id)).rejects.toThrow(NotFoundError);
  });
});

describe("who may share", () => {
  it("needs full access of one's own and the permission", async () => {
    const id = await org.lead();
    await org.share(id, [
      { id: "mate", level: "read_write_delete" },
      { id: "viewer", level: "read_write_delete" },
    ]);
    const refusal = async (who: Person) => (await org.as(who).sharing.info("Leads", id)).refusal;
    expect(await refusal("owner")).toBeNull();
    expect(await refusal("boss")).toBeNull();
    expect(await refusal("mate")).toBe("level");
    expect(await refusal("viewer")).toBe("permission");
    const input: RecordShareInput = { type: "private", revision: null, members: [] };
    for (const who of ["mate", "viewer"] as const) {
      await expect(org.as(who).sharing.save("Leads", id, input)).rejects.toThrow(ForbiddenError);
      await expect(org.as(who).sharing.revoke("Leads", id)).rejects.toThrow(ForbiddenError);
      expect((await org.as(who).sharing.info("Leads", id)).share).toBeNull();
    }
    await expect(org.as("other").sharing.info("Leads", id)).rejects.toThrow(NotFoundError);
    await expect(org.as("other").sharing.save("Leads", id, input)).rejects.toThrow(NotFoundError);
  });

  it("is only there while the module is private or read only, and never for activities", async () => {
    const id = await org.lead();
    await org.share(id, [{ id: "mate" }]);
    org.state.defaults.Leads = "public_read_write";
    expect((await org.as("owner").sharing.info("Leads", id)).refusal).toBe("open");
    await expect(org.share(id, [])).rejects.toThrow(ForbiddenError);
    const names = async () => (await org.as("owner").listViews("Leads")).map(({ name }) => name);
    expect(await names()).not.toContain("Leads Shared to Me");
    org.state.defaults.Leads = "public_read";
    expect((await org.as("owner").sharing.info("Leads", id)).refusal).toBeNull();
    expect(await names()).toEqual(
      expect.arrayContaining(["Leads Shared by Me", "Leads Shared to Me"]),
    );
    const task = await org.as("owner").create("Tasks", { Subject: "Call back" });
    expect((await org.as("owner").sharing.info("Tasks", task.id)).refusal).toBe("module");
  });

  it("gives nothing while everybody may change the module, and counts again when it closes", async () => {
    const owner = org.as("owner");
    const account = (await owner.create("Accounts", { Account_Name: "Steel" })).id;
    const link = { module: "Accounts", id: account, name: "Steel" } as never;
    const contact = (await owner.create("Contacts", { Last_Name: "Kaya", Account_Name: link })).id;
    const level = "read_write_delete";
    await org.share(account, [{ id: "mate", level, related: true }], { module: "Accounts" });
    org.state.defaults.Accounts = "public_read_write";
    // The owner cannot take the share back now, so it must not let anybody delete the record.
    await expect(org.as("owner").sharing.revoke("Accounts", account)).rejects.toThrow(
      ForbiddenError,
    );
    expect(await reads("mate", account, "Accounts")).toBe("read_write");
    expect(await reads("mate", contact, "Contacts")).toBe("none");
    await expect(org.as("mate").delete("Accounts", [account])).rejects.toThrow(ForbiddenError);
    org.state.defaults.Accounts = "public_read";
    expect(await reads("mate", account, "Accounts")).toBe(level);
    expect(await reads("mate", contact, "Contacts")).toBe(level);
  });

  it("holds the limits and refuses strangers, repetitions and what somebody else changed", async () => {
    const id = await org.lead();
    await expect(org.share(id, [{ id: "stranger" }])).rejects.toThrow(ValidationError);
    await expect(
      org.share(id, [
        { kind: "role", id: "ceo" },
        { kind: "role", id: "ghost" },
      ]),
    ).rejects.toThrow(ValidationError);
    for (let index = 0; index < 6; index++) org.state.groups[`g${index}`] = [];
    await expect(
      org.share(
        id,
        [0, 1, 2, 3, 4, 5].map((index) => ({ kind: "group", id: `g${index}` })),
      ),
    ).rejects.toThrow(ValidationError);
    const { share, added } = await org.share(id, [
      { id: "mate", level: "read" },
      { id: "mate", level: "read_write" },
    ]);
    expect(added).toEqual([{ kind: "user", id: "mate", level: "read_write", related: false }]);
    expect(share?.entries).toHaveLength(1);
    await expect(
      org.as("owner").sharing.save("Leads", id, { type: "private", revision: null, members: [] }),
    ).rejects.toThrow(ConflictError);
  });

  it("keeps who shared what, and forgets a member who left at the next change", async () => {
    const id = await org.lead();
    await org.share(id, [{ id: "mate" }, { id: "other" }]);
    org.state.left.add("other");
    const { share, added } = await org.share(
      id,
      [{ id: "mate" }, { id: "other" }, { kind: "role", id: "desk" }],
      { by: "boss" },
    );
    expect(added.map((one) => one.id)).toEqual(["desk"]);
    expect(share?.entries.map(({ id, by }) => [id, by])).toEqual([
      ["mate", "owner"],
      ["desk", "boss"],
    ]);
  });
});

it("opens nothing again to somebody who was removed and comes back", async () => {
  const [alone, among] = [await org.lead(), await org.lead()];
  await org.share(alone, [{ id: "mate" }]);
  await org.share(among, [{ id: "mate" }, { id: "other" }]);
  const system = createFixtureRecordService(
    { orgId: org.orgId, orgSlug: "s", orgName: "S", userId: "boss", role: "admin" },
    { system: true },
  );
  await expect(org.as("owner").sharing.leave("mate")).rejects.toThrow(ForbiddenError);
  await system.sharing.leave("mate");
  for (const id of [alone, among]) expect(await reads("mate", id)).toBe("none");
  expect(await reads("other", among)).toBe("read");
  expect((await org.as("owner").sharing.info("Leads", alone)).type).toBeNull();
  const { events } = await org.as("owner").history.list("Leads", among, { perPage: 10 });
  expect(events[0]).toMatchObject({ payload: { given: [], taken: [{ id: "mate" }] } });
});

describe("related records", () => {
  const family = async () => {
    const owner = org.as("owner");
    const account = (await owner.create("Accounts", { Account_Name: "Steel" })).id;
    const link = { module: "Accounts", id: account, name: "Steel" };
    const contact = (
      await owner.create("Contacts", { Last_Name: "Kaya", Account_Name: link as never })
    ).id;
    const theirs = (
      await org.as("other").create("Contacts", { Last_Name: "Ay", Account_Name: null })
    ).id;
    // Made by hand: `other` cannot see the account, so the link comes from the system.
    const system = createFixtureRecordService(
      { orgId: org.orgId, orgSlug: "s", orgName: "S", userId: "boss", role: "admin" },
      { system: true },
    );
    await system.update("Contacts", theirs, { Account_Name: link as never });
    const what = { What_Id: link as never };
    const open = (await owner.create("Tasks", { Subject: "Open", ...what })).id;
    const closed = (await owner.create("Tasks", { Subject: "Done", Status: "Completed", ...what }))
      .id;
    return { account, contact, theirs, open, closed };
  };

  it("open with the box, at most as far as for the person who shares", async () => {
    const { account, contact, theirs, open, closed } = await family();
    await org.share(account, [{ id: "mate", level: "read_write" }], { module: "Accounts" });
    expect(await reads("mate", contact, "Contacts")).toBe("none");
    await org.share(account, [{ id: "mate", level: "read_write", related: true }], {
      module: "Accounts",
    });
    expect(await reads("mate", contact, "Contacts")).toBe("read_write");
    expect(await reads("mate", open, "Tasks")).toBe("read_write");
    expect(await reads("mate", closed, "Tasks")).toBe("none");
    // The owner of the account cannot open this contact, so nobody opens it through them.
    expect(await reads("owner", theirs, "Contacts")).toBe("none");
    expect(await reads("mate", theirs, "Contacts")).toBe("none");
    org.state.left.add("owner");
    expect(await reads("mate", account, "Accounts")).toBe("read_write");
    expect(await reads("mate", contact, "Contacts")).toBe("none");
  });

  it("go one step and no further", async () => {
    const { account, contact } = await family();
    const deal = await org.as("owner").create("Cases", {
      Subject: "Rust",
      Related_To: { module: "Contacts", id: contact, name: "Kaya" } as never,
      Status: "New",
      Case_Origin: "Phone",
    });
    await org.share(account, [{ id: "mate", related: true }], { module: "Accounts" });
    expect(await reads("mate", contact, "Contacts")).toBe("read");
    expect(await reads("mate", deal.id, "Cases")).toBe("none");
  });
});

describe("the life of a shared record", () => {
  it("keeps its shares through an owner change and the recycle bin, not into a copy", async () => {
    const id = await org.lead();
    await org.share(id, [{ id: "mate" }]);
    await org.as("owner").changeOwner("Leads", [id], "other");
    expect(await reads("mate", id)).toBe("read");
    const { Company = null } = (await org.as("other").get("Leads", id)).fields;
    const copy = await org.as("other").create("Leads", { Last_Name: "Kaya", Company });
    expect(await reads("mate", copy.id)).toBe("none");

    await org.as("other").delete("Leads", [id]);
    expect(await reads("mate", id)).toBe("none");
    const system = createFixtureRecordService(
      { orgId: org.orgId, orgSlug: "s", orgName: "S", userId: "boss", role: "admin" },
      { system: true },
    );
    const entry = async () =>
      (await system.recycleBin.list({ page: 1, perPage: 10 })).entries.map((one) => one.id);
    await system.recycleBin.restore(await entry());
    expect(await reads("mate", id)).toBe("read");
    await system.delete("Leads", [id]);
    await system.recycleBin.purge(await entry());
    expect(loadedStore(org.orgId)?.recordShares.size).toBe(0);
  });

  it("shows both lists and tells the timeline", async () => {
    const id = await org.lead();
    await org.lead();
    await org.share(id, [{ id: "mate" }]);
    const list = async (who: Person, view: string) =>
      (
        await org.as(who).list("Leads", { viewId: `${view}-leads`, page: 1, perPage: 10 })
      ).records.map((record) => record.id);
    expect(await list("owner", "shared-by-me")).toEqual([id]);
    expect(await list("owner", "shared-to-me")).toEqual([]);
    expect(await list("mate", "shared-to-me")).toEqual([id]);
    expect(await list("mate", "shared-by-me")).toEqual([]);
    const page = { viewId: "all-leads", page: 1, perPage: 10 };
    expect((await org.as("owner").list("Leads", page)).shared).toEqual({ [id]: "private" });
    expect((await org.as("other").list("Leads", page)).shared).toBeUndefined();
    await org.as("owner").sharing.revoke("Leads", id);
    const { events } = await org.as("owner").history.list("Leads", id, { perPage: 10 });
    const member = { kind: "user", id: "mate", level: "read", related: false };
    expect(events.filter(({ kind }) => kind.startsWith("record_share")).reverse()).toMatchObject([
      { kind: "record_shared", payload: { given: [member], taken: [] } },
      { kind: "record_share_revoked", payload: { given: [], taken: [member] } },
    ]);
  });
});

it("lists 50,000 records with 5,000 shares about as fast as without", {
  timeout: 60_000,
}, async () => {
  const first = await org.lead();
  const store = loadedStore(org.orgId);
  if (!store) throw new Error("No store");
  const leads = store.modules.get("Leads");
  if (!leads) throw new Error("No leads");
  const pattern = leads.records.get(first)?.fields;
  const rows = Array.from({ length: 50_000 }, (_, index) => {
    const id = String(600_000_000_000_000_000n + BigInt(index));
    return [id, { id, fields: { ...pattern, id, Last_Name: `L${index}` } }] as const;
  });
  store.modules = new Map(store.modules).set("Leads", { ...leads, records: new Map(rows) });
  const time = async () => {
    let best = Number.POSITIVE_INFINITY;
    let total = 0;
    for (let round = 0; round < 3; round++) {
      // Another record each time, so no list is answered from the one before.
      await org.as("owner").update("Leads", rows[round]?.[0] ?? "", { Company: `C${round}` });
      const start = performance.now();
      const mate = org.as("mate");
      await mate.list("Leads", { viewId: "all-leads", page: 1, perPage: 100 });
      total = await mate.count("Leads", { viewId: "all-leads" });
      best = Math.min(best, performance.now() - start);
    }
    return { best, total };
  };
  const plain = await time();
  store.recordShares = new Map(
    rows.slice(0, 5_000).map(([id], index) => [
      shareKey("Leads", id),
      {
        revision: "r",
        type: "private" as const,
        entries: ["mate", "other"].map((person) => ({
          ...{ kind: "user" as const, id: person, level: "read" as const },
          ...{ related: index % 2 === 0, by: "owner", at: "2026-12-24T00:00:00Z" },
        })),
      },
    ]),
  );
  const shared = await time();
  console.info(`without ${Math.round(plain.best)} ms, with shares ${Math.round(shared.best)} ms`);
  expect(shared.total).toBe(5_000);
  expect(shared.best).toBeLessThan(plain.best * 3 + 250);
});
