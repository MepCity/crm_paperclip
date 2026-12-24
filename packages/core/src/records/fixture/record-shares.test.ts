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
      : ["Leads", "Accounts", "Contacts", "Deals", "Products", "Cases", "Campaigns", "Projects"];
    permissions.tools.changeOwner = ["Leads", "Accounts"];
    permissions.tools.massUpdate = ["Leads", "Deals"];
    permissions.tools.findAndMerge = ["Accounts"];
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
      defaults: [
        ...["Leads", "Accounts", "Contacts", "Deals", "Products", "Cases", "Tasks"],
        "Services__s",
      ].map((module) => ({ module, level: state.defaults[module] ?? "private" })),
      rules: [],
    } satisfies AccessData);
  };
  const as = (userId: Person, now?: () => Date) => {
    const ctx: OrgContext = { orgId, orgSlug: "s", orgName: "S", userId, role: "member" };
    return createFixtureRecordService(ctx, {
      access: async () => snapshot(userId),
      ...(now ? { now } : {}),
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
    const tasks = async (who: Person, view: string) =>
      (
        await org.as(who).list("Tasks", { viewId: `${view}-tasks`, page: 1, perPage: 10 })
      ).records.map((record) => record.id);
    expect(await tasks("owner", "shared-by-me")).toEqual([open]);
    expect(await tasks("owner", "shared-to-me")).toEqual([]);
    expect(await tasks("mate", "shared-to-me")).toEqual([open]);
    expect(await tasks("mate", "shared-by-me")).toEqual([]);
    expect(await tasks("other", "shared-to-me")).toEqual([]);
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

describe("what outlives a share", () => {
  const FULL = "read_write_delete" as const;
  const PLAN = { Stage: "Qualification", Closing_Date: "2027-01-01" };
  const linked = (module: string, id: string) => ({ module, id, name: "x" }) as never;
  const system = (now = () => new Date()) =>
    createFixtureRecordService(
      { orgId: org.orgId, orgSlug: "s", orgName: "S", userId: "boss", role: "admin" },
      { system: true, listMemberIds: async () => Object.keys(PEOPLE), now },
    );
  const refused = (work: Promise<unknown>) => expect(work).rejects.toThrow(ForbiddenError);

  it.each(["read_write", FULL] as const)("the team of a deal: a share at %s", async (level) => {
    const settings = await system().dealTeams.configure(
      {
        layoutIds: ["Deals:layout:default"],
        roles: [{ name: "Engineer", active: true, revenue: 10, overlay: 0 }],
        ...{ preferred: true, splits: { revenue: true, overlay: false } },
      },
      0,
    );
    const role = settings.roles[0]?.id ?? "";
    const account = (await org.as("owner").create("Accounts", { Account_Name: "Port" })).id;
    const { id } = await org
      .as("owner")
      .create("Deals", { Deal_Name: "Pier", ...PLAN, Account_Name: linked("Accounts", account) });
    await org.as("owner").dealTeams.add(id, [{ user: "viewer", role, access: "read" }]);
    await org.share(id, [{ id: "mate", level }], { module: "Deals" });
    const { dealTeams } = org.as("mate");
    await dealTeams.savePreferredTeam([{ user: "other", role, access: "read" }]);
    for (const user of ["mate", "other"])
      await refused(dealTeams.add(id, [{ user, role, access: "read_write" }]));
    await refused(dealTeams.addPreferred(id));
    await refused(dealTeams.change(id, { user: "viewer", role, access: "read_write" }));
    await refused(dealTeams.remove(id, "viewer"));
    expect(await dealTeams.of(id)).toMatchObject({ manages: false, candidates: [] });
    await org.as("owner").sharing.revoke("Deals", id);
    for (const who of ["mate", "other"] as const)
      expect(await reads(who, id, "Deals")).toBe("none");

    // Neither does a member of the team, nor an owner whose profile may not share.
    await org.as("boss").dealTeams.add(id, [{ user: "mate", role, access: "read_write" }]);
    await refused(org.as("mate").dealTeams.remove(id, "viewer"));
    org.state.noShare.add("owner");
    await refused(org.as("owner").dealTeams.remove(id, "viewer"));
    // While everybody may change deals, nobody gains anything through a team.
    org.state.defaults.Deals = "public_read_write";
    await org.as("other").dealTeams.remove(id, "viewer");
  });

  const family = async () => {
    const owner = org.as("owner");
    const account = (await owner.create("Accounts", { Account_Name: "Steel" })).id;
    await org.share(
      account,
      [
        { id: "mate", level: FULL, related: true },
        { id: "other", level: FULL, related: true },
      ],
      { module: "Accounts" },
    );
    return { owner, account, link: linked("Accounts", account) };
  };
  it.each([
    ["Contacts", "Account_Name", "Accounts", "update"],
    ["Contacts", "Reporting_To", "Contacts", "update"],
    ["Deals", "Account_Name", "Accounts", "update"],
    ["Deals", "Campaign_Source", "Campaigns", "massUpdate"],
    ["Accounts", "Parent_Account", "Accounts", "update"],
  ] as const)("a link: %s through %s to %s in %s", async (module, field, parent, way) => {
    const { owner } = await family();
    const own = {
      module: "Accounts",
      id: (await owner.create("Accounts", { Account_Name: "Own" })).id,
    };
    const input = {
      Accounts: { Account_Name: "Kaya" },
      Campaigns: { Campaign_Name: "Fair", Type: "Webinar", Status: "Active" },
      Contacts: { Last_Name: "Kaya" },
      Deals: { Deal_Name: "Kaya", Account_Name: own as never, ...PLAN },
    };
    const link = linked(parent, (await owner.create(parent, input[parent])).id);
    const everything = { level: FULL, related: true };
    const both = [
      { id: "mate", ...everything },
      { id: "other", ...everything },
    ];
    await org.share((link as { id: string }).id, both, { module: parent });
    const { id } = await owner.create(module, input[module]);
    await org.share(id, [{ id: "mate", level: "read_write" }], { module });
    if (way === "update") await org.as("mate").update(module, id, { [field]: link });
    else await org.as("mate").massUpdate(module, [id], { [field]: link });
    expect(await reads("mate", id, module)).toBe("read_write");
    expect(await reads("other", id, module)).toBe("none");
    const seen = await org.as("mate").get(module, id);
    expect(JSON.stringify(seen)).not.toContain("$linked");
    await owner.sharing.revoke(module, id);
    expect(await reads("mate", id, module)).toBe("none");
    // The record stays closed through the recycle bin as well.
    await owner.delete(module, [id]);
    const { entries } = await system().recycleBin.list({ page: 1, perPage: 10 });
    await system().recycleBin.restore(entries.map((entry) => entry.id));
    expect(await reads("mate", id, module)).toBe("none");
    // A link of somebody who could have shared the record opens it.
    await owner.update(module, id, {
      [field]: input[module as "Deals"][field as "Account_Name"] ?? null,
    });
    await owner.update(module, id, { [field]: link });
    expect(await reads("mate", id, module)).toBe(FULL);
    expect(await reads("other", id, module)).toBe(FULL);
  });

  it("a link that comes with the merge of what the records point to", async () => {
    const { owner, account } = await family();
    const second = (await owner.create("Accounts", { Account_Name: "Wood" })).id;
    const contact = (
      await owner.create("Contacts", {
        Last_Name: "Kaya",
        Account_Name: linked("Accounts", second),
      })
    ).id;
    await org.share(second, [{ id: "mate", level: FULL }], { module: "Accounts" });
    expect(await reads("mate", contact, "Contacts")).toBe("none");
    await org
      .as("mate")
      .merge("Accounts", { masterId: account, duplicateIds: [second], values: {} });
    const { fields } = await owner.get("Contacts", contact);
    expect(fields.Account_Name).toMatchObject({ id: account });
    for (const who of ["mate", "other"] as const)
      expect(await reads(who, contact, "Contacts")).toBe("none");
  });

  it("no input can forge or clear the mark of a link", async () => {
    const { owner, link } = await family();
    const { id } = await owner.create("Contacts", { Last_Name: "Kaya" });
    await org.share(id, [{ id: "mate", level: "read_write" }], { module: "Contacts" });
    const forged = { Account_Name: link, $linked: { Account_Name: FULL } } as never;
    await org
      .as("mate")
      .update("Contacts", id, forged)
      .catch(() => {});
    await org.as("mate").update("Contacts", id, { Account_Name: link });
    await org
      .as("mate")
      .update("Contacts", id, { $linked: null })
      .catch(() => {});
    expect(await reads("mate", id, "Contacts")).toBe("read_write");
  });

  it("keeps the level of somebody who edits by the rules of the organization", async () => {
    const { owner, link } = await family();
    org.state.defaults.Contacts = "public_read_write";
    const { id } = await owner.create("Contacts", { Last_Name: "Kaya" });
    await org.as("mate").update("Contacts", id, { Account_Name: link });
    org.state.defaults.Contacts = "private";
    expect(await reads("other", id, "Contacts")).toBe("read_write");
  });

  it("a project: its tasks, its members and a task put into one's own", async () => {
    const { owner, link } = await family();
    const project = (await owner.create("Projects", { Project_Name: "Quay", Account_Name: link }))
      .id;
    const task = (
      await owner.create("Tasks", { Subject: "Dig", What_Id: linked("Projects", project) })
    ).id;
    const mate = org.as("mate");
    // One step: the project is open and its tasks are not.
    expect(await reads("mate", project, "Projects")).toBe(FULL);
    expect(await reads("mate", task, "Tasks")).toBe("none");
    await refused(mate.update("Projects", project, { Members: ["mate"] } as never));
    await owner.update("Projects", project, { Members: ["other"] } as never);
    expect(await reads("other", task, "Tasks")).toBe("read");

    // The box of the project itself is the one step to them.
    for (const related of [false, true]) {
      await org.share(project, [{ id: "viewer", related }], { module: "Projects" });
      expect(await reads("viewer", project, "Projects")).toBe("read");
      expect(await reads("viewer", task, "Tasks")).toBe(related ? "read" : "none");
    }

    const shared = (await owner.create("Tasks", { Subject: "Paint", What_Id: link })).id;
    expect(await reads("mate", shared, "Tasks")).toBe(FULL);
    const own = (await mate.create("Projects", { Project_Name: "Mine" })).id;
    await mate.update("Tasks", shared, { What_Id: linked("Projects", own) });
    expect(await reads("mate", shared, "Tasks")).toBe("none");
  });

  it("an appointment that the person makes with the record", async () => {
    const { id } = await org.as("owner").create("Contacts", { Last_Name: "Kaya" });
    await org.share(id, [{ id: "mate" }], { module: "Contacts" });
    org.state.defaults.Services__s = "public_read";
    // A Wednesday morning in the usual hours.
    const now = () => new Date("2027-01-13T07:00:00Z");
    const service = await system(now).create("Services__s", {
      ...{ Service_Name: "Consulting", Duration: 60, Members: ["mate"], Price: 5 },
    });
    let day = 18;
    const book = (by: ReturnType<typeof system>) =>
      by.create("Appointments__s", {
        ...{ Appointment_Name: "Visit", Owner: "mate", Appointment_For: linked("Contacts", id) },
        Service_Name: linked("Services__s", service.id),
        Appointment_Start_Time: `2027-01-${++day}T08:00:00Z`,
      } as never);
    await book(org.as("mate", now));
    expect(await reads("mate", id, "Contacts")).toBe("read");
    await org.as("owner").sharing.revoke("Contacts", id);
    expect(await reads("mate", id, "Contacts")).toBe("none");
    await book(system(now));
    expect(await reads("mate", id, "Contacts")).toBe("read");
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
