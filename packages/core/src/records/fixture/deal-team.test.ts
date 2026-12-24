import { beforeEach, describe, expect, it } from "vitest";
import type { AccessData, AccessSnapshot, ProfilePermissions } from "../../access";
import { buildAccessSnapshot, standardPermissions } from "../../access";
import { NO_MASKING } from "../../masking/model";
import { DEAL_TEAM_FIELD, type DealTeamSettingsInput, type TeamMemberInput } from "../deal-team";
import { createFixtureRecordService, type FixtureRecordServiceOptions } from ".";
import { TerritoryService } from "./territory-service";

const [ADMIN, OWNER, BOB, CEM, EVE] = ["admin", "owner", "bob", "cem", "eve"] as const;
const PEOPLE = [ADMIN, OWNER, BOB, CEM, EVE];
let org = "";
let count = 0;
beforeEach(() => {
  org = `org-teams-${++count}`;
});
const ctx = (userId: string = ADMIN) => ({
  ...{ orgId: org, orgSlug: org, orgName: org, userId },
  role: userId === ADMIN ? ("admin" as const) : ("member" as const),
});
const listMemberIds = async () => PEOPLE;
const system = (options: FixtureRecordServiceOptions = {}) =>
  createFixtureRecordService(ctx(), { system: true, listMemberIds, ...options });

function snapshotOf(
  userId: string,
  change?: (permissions: ProfilePermissions) => void,
  over: Partial<AccessData> = {},
): AccessSnapshot {
  const permissions = standardPermissions();
  change?.(permissions);
  return buildAccessSnapshot({
    ...{ orgId: org, userId, version: 1, fieldRows: [], groupMembers: [], rules: [] },
    profile: { id: "p", kind: "standard", permissions },
    roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
    members: PEOPLE.map((id) => ({ userId: id, roleId: "r", profileId: "p" })),
    defaults: ["Accounts", "Contacts", "Deals", "Leads"].map((module) => ({
      module,
      level: "private" as const,
    })),
    ...over,
  });
}
const as = (
  userId: string,
  change?: (permissions: ProfilePermissions) => void,
  over?: Partial<AccessData>,
) =>
  createFixtureRecordService(ctx(userId), {
    access: async () => snapshotOf(userId, change, over),
    listMemberIds,
  });

const role = (name: string, over: Partial<DealTeamSettingsInput["roles"][number]> = {}) => ({
  ...{ name, active: true, revenue: 0, overlay: 0 },
  ...over,
});
const setUp = async (over: Partial<DealTeamSettingsInput> = {}) => {
  const teams = system().dealTeams;
  const before = await teams.settings();
  const layout = "Deals:layout:default";
  const layoutIds = before?.layoutIds ?? [layout];
  const settings = await teams.configure(
    {
      layoutIds,
      roles: before
        ? before.roles.map((item) => ({ ...item }))
        : [role("Engineer", { revenue: 20, overlay: 50 }), role("Lead", { revenue: 30 })],
      ...{ preferred: true, splits: { revenue: true, overlay: true } },
      ...over,
    },
    before?.revision ?? 0,
  );
  const [engineer, lead] = settings.roles.map(({ id }) => id) as [string, string];
  return { settings, engineer, lead };
};
const port = async () =>
  (await system().create("Accounts", { Account_Name: "Port", Owner: OWNER })).id;
const deal = async (more: Record<string, unknown> = {}) =>
  (
    await system().create("Deals", {
      ...{ Deal_Name: "Harbour", Stage: "Qualification", Closing_Date: "2027-01-01" },
      ...{ Account_Name: { module: "Accounts", id: await port() } },
      ...{ Owner: OWNER, Amount: 1000 },
      ...more,
    } as never)
  ).id;
const add = (id: string, input: Omit<TeamMemberInput, "access"> & Partial<TeamMemberInput>) =>
  system().dealTeams.add(id, [{ access: "read", ...input }]);
const shares = async (id: string) =>
  (await system().dealTeams.of(id))?.lines.map(({ user, split, percent, amount }) => [
    ...[user, split, percent, amount],
  ]);
const answer = (work: Promise<unknown>) =>
  work.then(
    () => "done",
    (error) => {
      if (error.name === "ForbiddenError") return error.code;
      const texts = Object.values(error.fieldErrorTexts ?? {}).flat() as { key?: string }[];
      return texts[0]?.key ?? error.messageKey ?? error.reason ?? error.name;
    },
  );

describe("setting team selling up", () => {
  it("shows the field only while it is on, and keeps everything when it is switched off", async () => {
    const fields = async (module = "Deals") =>
      (await system().getModule(module)).fields.map(({ apiName }) => apiName);
    const id = await deal();
    expect(await fields()).not.toContain("Deal_Team__s");
    expect((await system().get("Deals", id)).fields).not.toHaveProperty("Deal_Team__s");
    const { engineer } = await setUp();
    expect(await fields()).toContain("Deal_Team__s");
    expect(await fields("Leads")).not.toContain("Deal_Team__s");
    await add(id, { user: BOB, role: engineer });
    expect(await answer(as(BOB).get("Deals", id))).toBe("done");

    const off = await system().dealTeams.activate(false);
    expect(off.active).toBe(false);
    expect(await fields()).not.toContain("Deal_Team__s");
    const read = await system().get("Deals", id);
    expect(read.fields).not.toHaveProperty("Deal_Team__s");
    expect(JSON.stringify(read)).not.toContain("$team");
    expect(await answer(as(BOB).get("Deals", id))).toBe("recordNotFound");
    expect(await system().dealTeams.of(id)).toBeNull();
    expect(await answer(add(id, { user: CEM, role: engineer }))).toBe("dealTeamOff");

    await system().dealTeams.activate(true);
    expect(await shares(id)).toContainEqual([BOB, "revenue", 20, 200]);
    expect(await answer(as(BOB).get("Deals", id))).toBe("done");
  });

  it("adds, renames, orders and deactivates roles, but never loses one", async () => {
    const { settings, engineer, lead } = await setUp();
    const change = (roles: DealTeamSettingsInput["roles"], over = {}) =>
      answer(setUp({ roles, ...over }));
    const [first, second] = settings.roles.map((item) => ({ ...item })) as [
      DealTeamSettingsInput["roles"][number],
      DealTeamSettingsInput["roles"][number],
    ];
    expect(
      await change([
        { ...second, name: "Head" },
        { ...first, active: false },
      ]),
    ).toBe("done");
    const now = await system().dealTeams.settings();
    expect(now?.roles.map(({ id, name, active }) => [id, name, active])).toEqual([
      [lead, "Head", true],
      [engineer, "Engineer", false],
    ]);
    const id = await deal();
    expect(await answer(add(id, { user: BOB, role: engineer }))).toBe("dealTeamRole");
    expect(await change([first])).toBe("dealTeamRoleKept");
    expect(await change([first, { ...second, name: "ENGINEER" }])).toBe("dealTeamRoleTaken");
    expect(await change([first, { ...second, name: "  " }])).toBe("dealTeamRoleName");
    expect(await change([first, { ...second, revenue: 80.01 }])).toBe("dealTeamDefaults");
    expect(await change([first, { ...second, revenue: 80 }])).toBe("done");
    expect(
      await change([
        { ...first, active: false },
        { ...second, active: false },
      ]),
    ).toBe("dealTeamRoleNeeded");
    expect(await change([first, second], { layoutIds: ["another"] })).toBe("dealTeamLayout");
  });

  it("refuses a change of somebody who has not seen the last one, and people without the right", async () => {
    const { settings } = await setUp();
    const { layoutIds, roles, preferred, splits } = settings;
    const input = { layoutIds, roles: [...roles], preferred, splits };
    expect(await answer(system().dealTeams.configure(input, 0))).toBe("dealTeamStale");
    const customizer = (permissions: ProfilePermissions) => {
      permissions.admin.moduleCustomization = true;
    };
    expect(await answer(as(BOB).dealTeams.configure(input, 1))).toBe("permission_denied");
    expect(await answer(as(BOB).dealTeams.settings())).toBe("permission_denied");
    expect(await answer(as(BOB).dealTeams.activate(false))).toBe("permission_denied");
    expect(await answer(as(BOB, customizer).dealTeams.configure(input, 1))).toBe("done");
  });

  it("puts members that are there in the split that is switched on, in revenue when both are", async () => {
    const none = { revenue: false, overlay: false };
    const { engineer, lead } = await setUp({ splits: none });
    const id = await deal();
    await add(id, { user: BOB, role: engineer });
    await add(id, { user: CEM, role: lead });
    expect(await shares(id)).toEqual([
      [BOB, null, null, null],
      [CEM, null, null, null],
    ]);
    await setUp();
    expect(await shares(id)).toEqual([
      [OWNER, "revenue", 50, 500],
      [BOB, "revenue", 20, 200],
      [CEM, "revenue", 30, 300],
    ]);
    // Revenue off again: they move to the split that is left, and nobody is asked twice.
    await setUp({ splits: { revenue: false, overlay: true } });
    expect(await shares(id)).toEqual([
      [BOB, "overlay", 50, 500],
      [CEM, "overlay", 0, 0],
    ]);
  });
});

describe("the team of a deal", () => {
  it("gives the shares of the role, and keeps every split within its limit", async () => {
    const { engineer, lead } = await setUp();
    const id = await deal();
    await add(id, { user: BOB, role: engineer });
    await add(id, {
      ...{ user: CEM, role: lead, revenue: { by: "amount", value: 333.33 } },
      overlay: { by: "amount", value: 75 },
    });
    expect(await shares(id)).toEqual([
      [OWNER, "revenue", 46.667, 466.67],
      [BOB, "revenue", 20, 200],
      [CEM, "revenue", 33.333, 333.33],
      [CEM, "overlay", null, 75],
    ]);
    const change = (input: Partial<TeamMemberInput>) =>
      answer(
        system().dealTeams.change(id, { user: BOB, role: engineer, access: "read", ...input }),
      );
    expect(await change({ revenue: { by: "percent", value: 66.67 } })).toBe("dealTeamLimit");
    expect(await change({ revenue: { by: "amount", value: 1000.01 } })).toBe("dealTeamLimit");
    expect(await change({ overlay: { by: "percent", value: 1000 } })).toBe("done");
    expect(await change({ overlay: { by: "percent", value: 1000.01 } })).toBe("dealTeamPercent");
    expect(await change({ revenue: null })).toBe("done");
    expect(await change({ overlay: null })).toBe("dealTeamSplit");
    expect(await shares(id)).toContainEqual([BOB, "overlay", 1000, 10_000]);
    // Nobody can get more of the overlay than what the others left.
    expect(
      await answer(add(id, { user: EVE, role: engineer, overlay: { by: "percent", value: 1 } })),
    ).toBe("dealTeamLimit");
  });

  it("works the amounts out again when the amount or the owner changes", async () => {
    const { engineer } = await setUp();
    const id = await deal();
    await add(id, {
      ...{ user: BOB, role: engineer, revenue: { by: "percent", value: 20 } },
      overlay: { by: "amount", value: 75 },
    });
    await system().update("Deals", id, { Amount: 100.01 });
    expect(await shares(id)).toEqual([
      [OWNER, "revenue", 80, 80.01],
      [BOB, "revenue", 20, 20],
      [BOB, "overlay", null, 75],
    ]);
    await system().update("Deals", id, { Amount: null });
    expect(await shares(id)).toEqual([
      [OWNER, "revenue", 80, null],
      [BOB, "revenue", 20, null],
      [BOB, "overlay", null, 75],
    ]);
    expect(
      await answer(add(id, { user: CEM, role: engineer, revenue: { by: "amount", value: 5 } })),
    ).toBe("dealTeamNoAmount");
    // Whoever becomes the owner has the owner's row and no other one.
    await system().changeOwner("Deals", [id], BOB);
    expect(await shares(id)).toEqual([[BOB, "revenue", 100, null]]);
  });

  it("keeps the team at a change of owner, or ends it when asked to", async () => {
    const { engineer } = await setUp();
    const id = await deal();
    await add(id, { user: BOB, role: engineer });
    await system().changeOwner("Deals", [id], EVE);
    expect(await answer(as(BOB).get("Deals", id))).toBe("done");
    expect(await answer(as(OWNER).get("Deals", id))).toBe("recordNotFound");
    expect(await as(EVE).dealTeams.withTeam([id])).toBe(1);
    expect(await as(CEM).dealTeams.withTeam([id])).toBe(0);
    await as(EVE).changeOwner("Deals", [id], CEM, { removeTeam: true });
    expect(await answer(as(BOB).get("Deals", id))).toBe("recordNotFound");
    expect(await shares(id)).toEqual([[CEM, "revenue", 100, 1000]]);
  });

  it("refuses the owner, strangers, people who are there, and more than it can hold", async () => {
    const { engineer } = await setUp();
    const id = await deal();
    expect(await answer(add(id, { user: OWNER, role: engineer }))).toBe("dealTeamOwner");
    expect(await answer(add(id, { user: "stranger", role: engineer }))).toBe("dealTeamPerson");
    await add(id, { user: BOB, role: engineer });
    expect(await answer(add(id, { user: BOB, role: engineer }))).toBe("dealTeamTwice");
    expect(await answer(add(id, { user: CEM, role: "nothing" }))).toBe("dealTeamRole");
    expect(await answer(system().dealTeams.remove(id, CEM))).toBe("dealTeamMissing");
    // Several at once: all of them or none.
    expect(
      await answer(
        system().dealTeams.add(id, [
          { user: CEM, role: engineer, access: "read" },
          { user: BOB, role: engineer, access: "read" },
        ]),
      ),
    ).toBe("dealTeamTwice");
    expect((await shares(id))?.length).toBe(2);
  });

  it("takes somebody out of one split, and out of the team with the last one", async () => {
    const { engineer } = await setUp();
    const id = await deal();
    await add(id, { user: BOB, role: engineer, overlay: { by: "percent", value: 10 } });
    const { dealTeams } = system();
    await dealTeams.remove(id, BOB, "revenue");
    expect(await shares(id)).toEqual([
      [OWNER, "revenue", 100, 1000],
      [BOB, "overlay", 10, 100],
    ]);
    expect(await answer(as(BOB).get("Deals", id))).toBe("done");
    await dealTeams.remove(id, BOB, "overlay");
    expect(await answer(as(BOB).get("Deals", id))).toBe("recordNotFound");
  });

  it("adds the caller's own team at once, without those who cannot join", async () => {
    const { settings, engineer, lead } = await setUp();
    const id = await deal();
    const own = as(OWNER).dealTeams;
    const team = [
      { user: BOB, role: engineer, access: "read" as const },
      { user: CEM, role: lead, access: "read_write" as const },
    ];
    expect(await answer(own.savePreferredTeam([...team, team[0] as never]))).toBe("dealTeamTwice");
    expect(await answer(own.savePreferredTeam([{ ...team[0], user: OWNER } as never]))).toBe(
      "dealTeamPerson",
    );
    await own.savePreferredTeam(team);
    expect(await own.preferredTeam()).toEqual(team);
    expect(await as(BOB).dealTeams.preferredTeam()).toEqual([]);
    await own.add(id, [{ user: BOB, role: lead, access: "read" }]);
    expect((await own.of(id))?.preferred).toBe(1);
    expect(await own.addPreferred(id)).toBe(1);
    expect((await own.of(id))?.lines.map(({ user, role }) => [user, role])).toEqual([
      [OWNER, "owner"],
      [BOB, lead],
      [CEM, lead],
    ]);
    await setUp({ preferred: false, roles: [...settings.roles] });
    expect(await answer(own.addPreferred(id))).toBe("dealTeamPreferredOff");
  });

  it("follows the deal to the recycle bin and back, and ends with a merged one", async () => {
    const { engineer } = await setUp();
    const [id, other] = [await deal(), await deal({ Deal_Name: "Pier" })];
    await add(id, { user: BOB, role: engineer });
    await add(other, { user: CEM, role: engineer });
    await system().delete("Deals", [id]);
    expect(await answer(as(BOB).get("Deals", id))).toBe("recordNotFound");
    const [entry] = (await system().recycleBin.list({})).entries;
    await system().recycleBin.restore([entry?.id as string]);
    expect(await shares(id)).toContainEqual([BOB, "revenue", 20, 200]);
    await system().merge("Deals", { masterId: id, duplicateIds: [other], values: {} });
    // The team and its shares stay those of the master.
    expect((await system().dealTeams.of(id))?.lines.map(({ user }) => user)).not.toContain(CEM);
    expect(await shares(id)).toContainEqual([BOB, "revenue", 20, 200]);
    expect(await answer(as(CEM).get("Deals", id))).toBe("recordNotFound");
    expect(await answer(as(BOB).get("Deals", id))).toBe("done");
  });

  it("tells who came, changed and left, and no amounts", async () => {
    const { engineer, lead } = await setUp();
    const id = await deal();
    await add(id, { user: BOB, role: engineer });
    await system().dealTeams.change(id, { user: BOB, role: lead, access: "read_write" });
    await system().changeOwner("Deals", [id], BOB);
    const { events } = await system().history.list("Deals", id, { perPage: 50 });
    const rows = events.flatMap(({ changes }) =>
      changes.flatMap((change) => (change.apiName === "Deal_Team__s" ? (change.rows ?? []) : [])),
    );
    expect(rows).toEqual([
      { kind: "removed", number: 1, title: "Lead", user: BOB },
      {
        ...{ kind: "changed", number: 1, title: "Lead", user: BOB },
        access: { old: "read", new: "read_write" },
      },
      {
        ...{ kind: "added", number: 1, title: "Engineer", user: BOB },
        access: { old: "none", new: "read" },
      },
    ]);
    expect(JSON.stringify(events)).not.toContain("$team");
    // One entry for a change of the owner that also changes the team.
    expect(events.filter(({ mechanism }) => mechanism === "change_owner")).toHaveLength(1);
  });
});

describe("access through the team", () => {
  /** Everybody's rights on the deal: [read, edit, delete] by what they are to it. */
  it.each([
    ["owner", OWNER, [true, true, true]],
    ["member with read", BOB, [true, false, false]],
    ["member with read and write", CEM, [true, true, false]],
    ["outsider", EVE, [false, false, false]],
  ])("%s", async (_who, userId, rights) => {
    const { engineer } = await setUp();
    const id = await deal();
    await add(id, { user: BOB, role: engineer });
    await add(id, { user: CEM, role: engineer, access: "read_write" });
    const service = as(userId);
    const may = async (work: Promise<unknown>) => (await answer(work)) === "done";
    const read = await may(service.get("Deals", id));
    const listed = await service.list("Deals", { viewId: "all-deals", page: 1, perPage: 20 });
    expect(listed.records.some((record) => record.id === id)).toBe(read);
    expect((await service.search({ text: "Harbour" })).length > 0).toBe(read);
    expect((await service.count("Deals", { viewId: "all-deals" })) > 0).toBe(read);
    const edit = await may(service.update("Deals", id, { Next_Step: "Call" }));
    const mass = await may(service.massUpdate("Deals", [id], { Next_Step: "Mail" }));
    expect(mass).toBe(edit);
    const remove = await may(service.delete("Deals", [id]));
    expect([read, edit, remove]).toEqual(rights);
  });

  it.each([
    ["only a member", undefined, "permission_denied"],
    ["a member with rights of their own", "public_read_write", "done"],
  ] as const)("leaves the owner to others: %s", async (_who, level, expected) => {
    const { engineer } = await setUp();
    const [id, other] = [await deal(), await deal({ Deal_Name: "Pier" })];
    for (const each of [id, other])
      await add(each, { user: CEM, role: engineer, access: "read_write" });
    const lead = await system().create("Leads", {
      ...{ Last_Name: "Mate", Company: "Port", Owner: CEM },
    } as never);
    const everything = (permissions: ProfilePermissions) => {
      for (const tool of ["changeOwner", "findAndMerge", "convert", "massUpdate"] as const)
        permissions.tools[tool] = ["Deals", "Leads"];
    };
    const defaults = ["Accounts", "Contacts", "Deals", "Leads"].map((module) => ({
      ...{ module, level: module === "Deals" && level ? level : ("private" as const) },
    }));
    const service = as(CEM, everything, { defaults } as never);
    const reuse = { contact: { create: { Last_Name: "Mate" } } };
    const ways: Record<string, () => Promise<unknown>> = {
      field: () => service.update("Deals", id, { Owner: CEM }),
      "field beside another": () => service.update("Deals", id, { Next_Step: "x", Owner: CEM }),
      "change owner": () => service.changeOwner("Deals", [id], CEM),
      conversion: () => service.convertLead(lead.id, { ...reuse, deal: { reuseId: id } } as never),
    };
    for (const [name, work] of Object.entries(ways)) {
      expect([name, await answer(work())]).toEqual([name, expected]);
      await system().changeOwner("Deals", [id], OWNER);
    }
    // The owner sent back as it is changes nothing.
    expect(await answer(service.update("Deals", id, { Next_Step: "y", Owner: OWNER }))).toBe(
      "done",
    );
    const merge = { masterId: id, duplicateIds: [other], values: {} };
    expect(await answer(service.merge("Deals", merge))).toBe("permission_denied");
    // Somebody's own deal is no way in either: the other one would end in it.
    const own = await deal({ Deal_Name: "Own", Owner: CEM });
    expect(await answer(service.merge("Deals", { ...merge, duplicateIds: [own] }))).toBe(expected);
  });

  it("ends with the membership, for a service made before as well", async () => {
    const { engineer } = await setUp();
    const id = await deal();
    await add(id, { user: BOB, role: engineer, access: "read_write" });
    const open = as(BOB);
    expect(await answer(open.get("Deals", id))).toBe("done");
    await system().dealTeams.remove(id, BOB);
    expect(await answer(open.get("Deals", id))).toBe("recordNotFound");
    expect(await answer(open.update("Deals", id, { Next_Step: "x" }))).toBe("recordNotFound");
  });

  it("opens what belongs to the deal and not the records it only points to", async () => {
    const { engineer } = await setUp();
    const account = await system().create("Accounts", { Account_Name: "Port", Owner: OWNER });
    const id = await deal({ Account_Name: { module: "Accounts", id: account.id } });
    const note = await system().create("Notes", {
      ...{ Note_Title: "Plan", Note_Content: "Text", Parent_Id: { module: "Deals", id } },
    } as never);
    expect(await answer(as(BOB).get("Notes", note.id))).toBe("recordNotFound");
    await add(id, { user: BOB, role: engineer });
    expect(await answer(as(BOB).get("Notes", note.id))).toBe("done");
    expect(await answer(as(BOB).history.list("Deals", id, { perPage: 20 }))).toBe("done");
    expect(await answer(as(BOB).get("Accounts", account.id))).toBe("recordNotFound");
  });

  it("never goes beyond the profile", async () => {
    const { engineer } = await setUp();
    const id = await deal();
    await add(id, { user: BOB, role: engineer, access: "read_write" });
    const without =
      (...actions: ("view" | "edit")[]) =>
      (permissions: ProfilePermissions) => {
        for (const action of actions) permissions.modules.Deals[action] = false;
      };
    expect(await answer(as(BOB, without("edit")).get("Deals", id))).toBe("done");
    expect((await as(BOB, without("edit")).dealTeams.of(id))?.manages).toBe(false);
    expect(await answer(as(BOB, without("view", "edit")).get("Deals", id))).not.toBe("done");
  });

  it("adds to what territories give", async () => {
    const { engineer } = await setUp();
    const territories = new TerritoryService(ctx());
    await territories.start("scratch");
    const id = await deal();
    await add(id, { user: BOB, role: engineer });
    expect(await answer(as(BOB).get("Deals", id))).toBe("done");
    const { fields } = await system().getModule("Deals");
    expect(fields.map(({ apiName }) => apiName)).toEqual(
      expect.arrayContaining(["Deal_Team__s", "Territories"]),
    );
  });

  it("cannot be written like a field", async () => {
    const { engineer } = await setUp();
    const id = await deal();
    await add(id, { user: CEM, role: engineer, access: "read_write" });
    const forged = [{ id: `${EVE}:team`, Member: EVE, Team_Role: engineer, Team_Access: "read" }];
    const marks = { members: [{ user: EVE, role: engineer, access: "read_write" }] };
    for (const service of [as(CEM), system()])
      for (const input of [{ Deal_Team__s: forged }, { $team: marks }])
        for (const work of [
          () => service.update("Deals", id, input as never),
          () => service.massUpdate("Deals", [id], input as never),
          () =>
            service.create("Deals", {
              ...{ Deal_Name: "Forged", Stage: "Qualification", Closing_Date: "2027-01-01" },
              ...input,
            } as never),
        ])
          await answer(work());
    await system().dealTeams.activate(false);
    await system().dealTeams.activate(true);
    const listed = await as(EVE).list("Deals", { viewId: "all-deals", page: 1, perPage: 20 });
    expect(listed.records).toEqual([]);
  });
});

describe("who changes a team", () => {
  // Nobody shares a deal then, so whoever may edit it may change its team.
  const OPEN: Partial<AccessData> = {
    defaults: [{ module: "Deals", level: "public_read_write" }],
  };
  it.each([
    ["the owner", OWNER, undefined, "done"],
    ["a member with read and write", CEM, undefined, "permission_denied"],
    ["a member while everybody may change deals", CEM, "open", "done"],
    ["the owner without the right to share", OWNER, "share", "permission_denied"],
    ["a member who only reads", BOB, undefined, "permission_denied"],
    ["somebody who does not see the deal", EVE, undefined, "recordNotFound"],
    ["the owner without the permission", OWNER, "tool", "permission_denied"],
    ["the owner of a locked deal", OWNER, "lock", "recordLockedFields"],
  ])("%s", async (_who, userId, obstacle, expected) => {
    const { engineer } = await setUp();
    const id = await deal();
    await add(id, { user: BOB, role: engineer });
    await add(id, { user: CEM, role: engineer, access: "read_write" });
    if (obstacle === "lock") {
      const { locking } = createFixtureRecordService(ctx(), {
        ...{ listMemberIds, listProfileIds: async () => [] },
      });
      await locking.configure("Deals", {
        ...{ manual: true, automatic: false, rules: [], exemptProfiles: [] },
        ...{ restrictedActions: ["edit"], editableFields: [] },
      });
      await locking.lock("Deals", id, "Signed");
    }
    const service = as(
      userId,
      (permissions) => {
        if (obstacle === "tool") permissions.tools.manageDealTeam = false;
        if (obstacle === "share") permissions.tools.share = [];
      },
      obstacle === "open" ? OPEN : {},
    );
    const view = await service.dealTeams.of(id).catch(() => null);
    expect(view?.manages === true).toBe(expected === "done");
    expect((view?.candidates.length ?? 0) > 0).toBe(expected === "done");
    const got = await answer(service.dealTeams.remove(id, BOB));
    expect(got).toBe(expected);
  });

  it("does not tell a hidden owner by whom it offers or refuses", async () => {
    const { engineer } = await setUp();
    const id = await deal();
    await add(id, { user: BOB, role: engineer, access: "read_write" });
    const rows = [{ module: "Deals", field: "Owner", access: "hidden" as const }];
    const { dealTeams } = as(BOB, undefined, { ...OPEN, fieldRows: rows });
    const view = await dealTeams.of(id);
    expect(view?.manages).toBe(true);
    expect(view?.candidates).toEqual([ADMIN, OWNER, CEM, EVE]);
    expect(view?.lines.map(({ user }) => user)).toEqual([BOB]);
    const member = { user: OWNER, role: engineer, access: "read" as const };
    expect(await answer(dealTeams.add(id, [member]))).toBe("dealTeamNobody");
    // Whoever sees the owner is told why.
    const seeing = as(BOB, undefined, OPEN).dealTeams;
    expect((await seeing.of(id))?.candidates).toEqual([ADMIN, CEM, EVE]);
    expect(await answer(seeing.add(id, [member]))).toBe("dealTeamOwner");
  });

  it("hides amounts from people who may not see the one of the deal", async () => {
    const { engineer } = await setUp();
    const id = await deal();
    await add(id, { user: BOB, role: engineer, access: "read_write" });
    const hidden = { fieldRows: [{ module: "Deals", field: "Amount", access: "hidden" as const }] };
    const service = as(BOB, undefined, hidden as never);
    const view = await service.dealTeams.of(id);
    expect(view?.amountHidden).toBe(true);
    expect(view?.lines.map(({ amount }) => amount)).toEqual([null, null]);
    // The rows in reports, exports and the API would tell it.
    const read = await service.get("Deals", id);
    expect(read.fields).not.toHaveProperty("Deal_Team__s");
    expect(read.$access).toBe("read_write");
    const team = { fieldRows: [{ module: "Deals", field: "Deal_Team__s", access: "hidden" }] };
    expect(await as(BOB, undefined, team as never).dealTeams.of(id)).toBeNull();
  });
});

it("tells no amount to somebody who only sees the mask of it", async () => {
  const { engineer } = await setUp();
  const id = await deal();
  await add(id, { user: BOB, role: engineer });
  const rule = { style: "full" as const, count: null, profiles: ["trusted"] };
  const masking = {
    ...{ ...NO_MASKING, enabled: true },
    fields: { Deals: { Amount: { ...rule, type: "currency" as const } } },
  };
  const reader = as(OWNER, undefined, { masking });
  const view = await reader.dealTeams.of(id);
  expect(view).toMatchObject({ amountHidden: true, amount: null });
  expect(view?.lines.map(({ amount }) => amount)).toEqual(view?.lines.map(() => null));
  // The rows of the record hold the shares as well.
  expect((await reader.get("Deals", id)).fields).not.toHaveProperty(DEAL_TEAM_FIELD);
  expect((await as(OWNER).dealTeams.of(id))?.amount).toBe(1000);
});
