import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../../access";
import type { RecordInput } from "../contract";
import { createFixtureRecordService, createFixtureTagService } from "./index";
import { mergedGuests, mergedRows } from "./merge-transfer";
import { loadedStore } from "./open-store";

// Merges of every module are still stored from before only some of them could be merged.
vi.mock("../merge-modules", () => ({ canMergeRecords: () => true }));

let org = "";
beforeEach(() => {
  org = randomUUID();
});
const ctx = () => ({
  ...{ orgId: org, orgSlug: "merges", orgName: "Merges", userId: "admin", timeZone: "UTC" },
  role: "admin" as const,
});
const system = () =>
  createFixtureRecordService(ctx(), { system: true, listMemberIds: async () => ["admin", "bob"] });
const add = async (module: string, input: RecordInput) => (await system().create(module, input)).id;
const ref = (module: string, id: string) => ({ module, id });
const all = async (module: string) =>
  (
    await system().list(module, {
      viewId: (await system().listViews(module))[0]?.id ?? "",
      ...{ page: 1, perPage: 100 },
    })
  ).records;

afterEach(() => vi.restoreAllMocks());

describe("merging records", () => {
  it("asks for the rights after others could work, not only before", async () => {
    const lead = (Last_Name: string) => add("Leads", { Last_Name, Company: "Port", Owner: "bob" });
    const [master, one] = [await lead("Ada"), await lead("Ada")];
    const snapshot = buildAccessSnapshot({
      ...{ orgId: org, userId: "bob", version: 1, fieldRows: [], groupMembers: [], rules: [] },
      profile: { id: "p", kind: "standard", permissions: standardPermissions() },
      roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
      members: ["admin", "bob"].map((userId) => ({ userId, roleId: "r", profileId: "p" })),
      defaults: [{ module: "Leads", level: "public_read_write" }],
    });
    const bob = createFixtureRecordService(
      { ...ctx(), userId: "bob", role: "member" },
      { access: async () => snapshot, listMemberIds: async () => ["admin", "bob"] },
    );
    // Every look at the clock ends a turn.
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 1_000));
    const merging = bob.merge("Leads", { masterId: master, values: {}, duplicateIds: [one] });
    const refused = expect(merging).rejects.toMatchObject({ code: "permission_denied" });
    await system().update("Leads", one, { Owner: "admin" });
    await refused;
    expect((await system().get("Leads", one)).fields.Owner).toBe("admin");
  });

  it("keeps the time of an earlier reminder that is taken over", async () => {
    const [master, one] = [
      await add("Tasks", { Subject: "Call", Due_Date: "2027-01-26" }),
      await add("Tasks", { Subject: "Call", Due_Date: "2027-01-26" }),
    ];
    // Stored before the hour got its zero; it goes off at the default time.
    const stored = { ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P1D;TIME=7:45" };
    const rows = loadedStore(ctx().orgId)?.modules.get("Tasks")?.records;
    const row = rows?.get(one);
    if (!rows || !row) throw new Error("no task");
    rows.set(one, { ...row, fields: { ...row.fields, Remind_At: stored } });
    const merged = await system().merge("Tasks", {
      masterId: master,
      values: {},
      duplicateIds: [one],
      sources: { Remind_At: one },
    });
    expect(merged.fields.Remind_At).toEqual(stored);
  });

  it.each([
    ["Leads", { Last_Name: "Ada", Company: "Port" }],
    ["Contacts", { Last_Name: "Ada" }],
    ["Accounts", { Account_Name: "Port" }],
  ])("gives the master of %s the tags of all, once", async (module, input) => {
    const [master, one, two] = [
      await add(module, input),
      await add(module, input),
      await add(module, input),
    ];
    const tags = createFixtureTagService(ctx());
    const [a, b, c] = await Promise.all(
      ["Alpha", "Beta", "Gamma"].map((name) => tags.createTag(module, { name })),
    );
    if (!a || !b || !c) throw new Error("no tags");
    await tags.addTags(module, master, [a.id]);
    await tags.addTags(module, one, [a.id, b.id]);
    await tags.addTags(module, two, [c.id]);
    const merged = await system().merge(module, {
      masterId: master,
      values: {},
      duplicateIds: [one, two],
    });
    const names = (value: unknown) => (value as { name: string }[]).map(({ name }) => name).sort();
    expect(names((await system().get(module, master)).fields.Tag)).toEqual([
      "Alpha",
      "Beta",
      "Gamma",
    ]);
    expect(names(merged.fields.Tag)).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  it.each([
    ["Leads", "lead", { Last_Name: "Ada", Company: "Port" }],
    ["Contacts", "contact", { Last_Name: "Ada" }],
  ])("invites the master of %s in place of the merged ones, once", async (module, type, input) => {
    const [master, one, other] = [
      await add(module, input),
      await add(module, input),
      await add(module, input),
    ];
    const meeting = (ids: string[]) =>
      add("Events", {
        ...{ Event_Title: "Tour", Meeting_Venue__s: "In-office" },
        Start_DateTime: "2027-01-04T09:00:00Z",
        End_DateTime: "2027-01-04T10:00:00Z",
        Participants: ids.map((id) => ({ type, id, name: "x", email: null })) as never,
      });
    const both = await meeting([one, master, other]);
    const single = await meeting([one]);
    await system().merge(module, { masterId: master, values: {}, duplicateIds: [one] });
    const guests = async (id: string) =>
      ((await system().get("Events", id)).fields.Participants as unknown as { id: string }[]).map(
        (guest) => guest.id,
      );
    expect((await guests(both)).sort()).toEqual([master, other].sort());
    expect(await guests(single)).toEqual([master]);
  });

  it.each([
    ["Leads", { Last_Name: "Ada", Company: "Port" }],
    ["Contacts", { Last_Name: "Ada" }],
  ])("keeps a master of %s out of the mailings when a merged one was", async (module, input) => {
    const [master, one] = [await add(module, input), await add(module, input)];
    await system().update(
      ...([module, one, { Email_Opt_Out: true }, { optOutMode: "Unsubscribe link" }] as const),
    );
    const { Unsubscribed_Time } = (await system().get(module, one)).fields;
    await system().merge(module, {
      ...{ masterId: master, duplicateIds: [one] },
      // Not even whoever merges can choose otherwise.
      values: { Email_Opt_Out: false },
    });
    expect((await system().get(module, master)).fields).toMatchObject({
      ...{ Email_Opt_Out: true, Unsubscribed_Mode: "Unsubscribe link", Unsubscribed_Time },
    });
  });

  it("puts a person into each campaign once, and a campaign has each person once", async () => {
    const lead = () => add("Leads", { Last_Name: "Ada", Company: "Port" });
    const [master, one, other] = [await lead(), await lead(), await lead()];
    const campaign = (Campaign_Name: string) =>
      add("Campaigns", { Campaign_Name, Type: "Conference" });
    const [fair, tour] = [await campaign("Fair"), await campaign("Tour")];
    const join = (who: string, where: string, Member_Status: string | null = null) =>
      add("Campaign_Members", {
        ...{ Campaign: ref("Campaigns", where), Lead: ref("Leads", who), Member_Status },
      });
    await join(master, fair, "Sent");
    await join(one, fair, "Opted Out");
    await join(one, tour);
    await join(other, tour);
    const places = async () =>
      (await all("Campaign_Members"))
        .filter(({ fields }) => fields.Lead)
        .map(({ fields }) =>
          [fields.Campaign, fields.Lead].map((value) => (value as { id: string }).id).join(" "),
        )
        .filter((place) => [fair, tour].some((id) => place.startsWith(id)))
        .sort();
    await system().merge("Leads", { masterId: master, values: {}, duplicateIds: [one] });
    expect(await places()).toEqual(
      [`${fair} ${master}`, `${tour} ${master}`, `${tour} ${other}`].sort(),
    );
    // The answer that got further stays, whoever of the two gave it.
    expect((await all("Campaign_Members")).map(({ fields }) => fields.Member_Status)).toContain(
      "Opted Out",
    );
    await system().merge("Campaigns", { masterId: fair, values: {}, duplicateIds: [tour] });
    expect(await places()).toEqual([`${fair} ${master}`, `${fair} ${other}`].sort());
  });
});

describe("lists that name records", () => {
  const removed = new Set(["one"]);

  it("stay the same value when no merged record is in them", () => {
    const guests = [{ type: "lead", id: "one" }];
    expect(mergedGuests(guests, "Contacts", removed, "master")).toBe(guests);
    const lines = [{ Product_Name: ref("Products", "two") }];
    expect(mergedRows(lines, "Products", removed, "master")).toBe(lines);
    expect(mergedRows(undefined, "Products", removed, "master")).toBeNull();
  });

  it("follow a merged product in the lines of a document", () => {
    const line = { Quantity: 2, Product_Name: ref("Products", "one"), one: "one" };
    expect(mergedRows([line], "Products", removed, "master")).toEqual([
      { ...line, Product_Name: ref("Products", "master") },
    ]);
  });
});
