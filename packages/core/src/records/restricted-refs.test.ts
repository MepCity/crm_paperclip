import { describe, expect, it, onTestFinished } from "vitest";
import type { AccessData, AccessSnapshot } from "../access";
import { buildAccessSnapshot, standardPermissions } from "../access";
import { NotFoundError, ValidationError } from "../errors";
import { createFixtureRecordService } from "./fixture";
import { RESTRICTED_ID, RESTRICTED_NAME, RESTRICTED_PREFIX } from "./restricted";
import { installRestrictedName } from "./restricted-name";

/** A link to a record the reader cannot see looks like "No access" (ADR 0017 §4.5). */
let ORG = "org-restricted";
let counter = 0;
const ctxFor = (userId: string) => ({
  orgId: ORG,
  orgSlug: "restricted",
  orgName: "Restricted",
  userId,
  role: "member" as const,
});

function snapshotFor(userId: string): AccessSnapshot {
  const data: AccessData = {
    orgId: ORG,
    userId,
    version: 1,
    profile: { id: "p", kind: "standard", permissions: standardPermissions() },
    fieldRows: [],
    roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
    members: [
      { userId: "alice", roleId: "r", profileId: "p" },
      { userId: "bob", roleId: "r", profileId: "p" },
    ],
    groupMembers: [],
    defaults: [],
    rules: [],
  };
  return buildAccessSnapshot(data);
}
const as = (userId: string) =>
  createFixtureRecordService(ctxFor(userId), { access: async () => snapshotFor(userId) });

async function seed() {
  ORG = `org-restricted-${++counter}`;
  const alice = as("alice");
  const bob = as("bob");
  const account = await alice.create("Accounts", { Account_Name: "Alice Only" });
  const lead = await alice.create("Leads", { Last_Name: "Hidden", Company: "AliceCo" });
  const bobLead = await bob.create("Leads", { Last_Name: "Mine", Company: "BobCo" });
  return { alice, bob, account, lead, bobLead };
}

/** The same store without access restrictions. */
const system = () => createFixtureRecordService(ctxFor("alice"));

async function linkedTask() {
  const { alice, bob, lead, account, bobLead } = await seed();
  const created = await alice.create("Tasks", {
    Subject: "Call them",
    Owner: "bob",
    Who_Id: { module: "Leads", id: lead.id },
  });
  return { alice, bob, lead, account, bobLead, taskId: created.id };
}
const link = (record: { fields: Record<string, unknown> }) =>
  record.fields.Who_Id as { module: string; id: string; name: string };
const list = { viewId: "all-tasks", page: 1, perPage: 100 };

describe("links to records the reader cannot see", () => {
  it("show neither name nor id in detail, list, search and history", async () => {
    const { bob, lead, taskId } = await linkedTask();
    const listed = (await bob.list("Tasks", list)).records.find((row) => row.id === taskId);
    for (const record of [await bob.get("Tasks", taskId), listed]) {
      expect(link(record as never)).toMatchObject({ module: "Leads", name: RESTRICTED_NAME });
      expect(link(record as never).id.startsWith(RESTRICTED_PREFIX)).toBe(true);
      expect(JSON.stringify(record)).not.toContain(lead.id);
      expect(JSON.stringify(record)).not.toContain("Hidden");
    }
    const history = JSON.stringify(await bob.history.list("Tasks", taskId, { perPage: 25 }));
    expect(history).not.toContain("Hidden");
    expect(history).not.toContain(lead.id);
    // The reader who can see the lead notices nothing.
    expect(link(await system().get("Tasks", taskId))).toMatchObject({ id: lead.id });
    expect(link(await system().get("Tasks", taskId)).name).toContain("Hidden");
  });

  it("are named in the language of each reader", async () => {
    installRestrictedName(async ({ userId }) => (userId === "bob" ? "Erişim yok" : "No access"));
    onTestFinished(() => installRestrictedName(undefined));
    const { alice, bob, bobLead, taskId } = await linkedTask();
    expect(link(await bob.get("Tasks", taskId)).name).toBe("Erişim yok");
    const { records } = await bob.list("Tasks", list);
    expect(link(records.find(({ id }) => id === taskId) as never).name).toBe("Erişim yok");
    const { id } = await bob.create("Tasks", {
      ...{ Subject: "Back", Owner: "alice", Who_Id: { module: "Leads", id: bobLead.id } },
    });
    expect(link(await alice.get("Tasks", id)).name).toBe("No access");
  });

  it("cannot be found, filtered or searched by the hidden name or id", async () => {
    const { bob, lead, taskId } = await linkedTask();
    const found = await bob.search({ text: "Hidden", modules: ["Tasks"], perPage: 30 });
    expect(found.flatMap((group) => group.records).map((row) => row.id)).not.toContain(taskId);
    // Neither does the marker shown in its place.
    const marked = await bob.search({ text: "access", modules: ["Tasks"], perPage: 100 });
    expect(marked.flatMap((group) => group.records).map((row) => row.id)).not.toContain(taskId);
    for (const value of ["Hidden", lead.id]) {
      const filtered = await bob.list("Tasks", {
        ...list,
        filters: { field: "Who_Id", comparator: "contains", value },
      });
      expect(filtered.records.map((row) => row.id)).not.toContain(taskId);
    }
  });

  it("keeps the stored link when the reader saves what they were shown", async () => {
    const { bob, lead, taskId } = await linkedTask();
    const shown = link(await bob.get("Tasks", taskId));

    const saved = await bob.update("Tasks", taskId, { Subject: "Called", Who_Id: shown });
    expect(link(saved).name).toBe(RESTRICTED_NAME);
    // Clone: the server copies the source's link.
    const clone = await bob.create(
      "Tasks",
      { Subject: "Again", Owner: "bob", Who_Id: shown },
      { cloneFrom: taskId },
    );
    expect(link(clone).name).toBe(RESTRICTED_NAME);
    await bob.massUpdate("Tasks", [taskId], { Status: "Completed" });

    for (const id of [taskId, clone.id]) {
      const stored = link(await system().get("Tasks", id));
      expect(stored).toMatchObject({ module: "Leads", id: lead.id });
      expect(stored.name).toContain("Hidden");
    }
  });

  const unknown = "999999999999999999";
  const outcome = (write: () => Promise<unknown>) =>
    write().then(
      () => "accepted",
      (error) => ({ name: error.constructor.name, ...error }),
    );
  type Setup = Awaited<ReturnType<typeof linkedTask>> & { plainId: string };
  const lookup = (module: string, id: string) => ({ module, id });
  /** Every way to write a lookup, other than leaving the same field of the same record alone. */
  const writes: [string, (s: Setup, id: string) => Promise<unknown>][] = [
    ["create", (s, id) => s.bob.create("Tasks", { Subject: "x", Who_Id: lookup("Leads", id) })],
    [
      "create a note",
      (s, id) =>
        s.bob.create("Notes", {
          Note_Content: "x",
          Parent_Id: lookup("Leads", id),
        }),
    ],
    [
      "create with an id of the import path",
      (s, id) =>
        s.bob.create(
          "Tasks",
          { Subject: "x", Who_Id: lookup("Leads", id) },
          { sourceTimes: { createdTime: "2026-01-01T00:00:00Z" } },
        ),
    ],
    [
      "another record",
      (s, id) => s.bob.update("Tasks", s.plainId, { Who_Id: lookup("Leads", id) }),
    ],
    [
      "another field",
      (s, id) => s.bob.update("Tasks", s.taskId, { What_Id: lookup("Accounts", id) }),
    ],
    [
      "another user's update of an unlinked record",
      (s, id) => s.alice.update("Tasks", s.plainId, { Who_Id: lookup("Leads", id) }),
    ],
    [
      "mass update",
      (s, id) => s.bob.massUpdate("Tasks", [s.taskId], { Who_Id: lookup("Leads", id) }),
    ],
    [
      "clone of a record without the link",
      (s, id) =>
        s.bob.create(
          "Tasks",
          { Subject: "x", Who_Id: lookup("Leads", id) },
          { cloneFrom: s.plainId },
        ),
    ],
    [
      "clone into another field",
      (s, id) =>
        s.bob.create(
          "Tasks",
          { Subject: "x", What_Id: lookup("Accounts", id) },
          { cloneFrom: s.taskId },
        ),
    ],
    [
      "conversion",
      (s, id) =>
        s.bob.convertLead(s.bobLead.id, {
          account: { create: { Account_Name: "New", Parent_Account: lookup("Accounts", id) } },
          contact: { create: { Last_Name: "New" } },
        }),
    ],
    [
      "merge",
      async (s, id) => {
        const one = await s.bob.create("Contacts", { Last_Name: "Twin" });
        const two = await s.bob.create("Contacts", { Last_Name: "Twin" });
        return s.bob.merge("Contacts", {
          masterId: one.id,
          duplicateIds: [two.id],
          values: { Account_Name: lookup("Accounts", id) },
        });
      },
    ],
  ];

  it.each(writes)("refuses a marker like an unknown id: %s", async (_name, write) => {
    const base = await linkedTask();
    const plain = await base.alice.create("Tasks", { Subject: "Plain", Owner: "bob" });
    const setup = { ...base, plainId: plain.id };
    const marker = await outcome(() => write(setup, RESTRICTED_ID));
    expect(marker).not.toBe("accepted");
    expect(marker).toEqual(await outcome(() => write(setup, unknown)));
  });

  it("another organisation's marker stands for nothing", async () => {
    const first = await linkedTask();
    const shown = link(await first.bob.get("Tasks", first.taskId));
    const second = await seed();
    await expect(
      second.bob.create("Tasks", { Subject: "x", Who_Id: shown }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("does not clone a record the caller cannot read", async () => {
    const { alice, bob, lead } = await linkedTask();
    const private_ = await alice.create("Tasks", {
      Subject: "Private",
      Who_Id: { module: "Leads", id: lead.id },
    });
    await expect(
      bob.create("Tasks", { Subject: "x" }, { cloneFrom: private_.id }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("masks line-item products the reader's profile cannot view", async () => {
    const admin = createFixtureRecordService(ctxFor("alice"));
    const account = await admin.create("Accounts", { Account_Name: "Buyer" });
    const product = await admin.create("Products", { Product_Name: "Secret product" });
    const quote = await admin.create("Quotes", {
      Subject: "Q",
      Owner: "bob",
      Account_Name: { module: "Accounts", id: account.id },
      Quoted_Items: [
        { Product_Name: { module: "Products", id: product.id }, Quantity: 1, List_Price: 5 },
      ],
    });
    const snapshot = snapshotFor("bob");
    const restricted = createFixtureRecordService(ctxFor("bob"), {
      access: async () => ({
        ...snapshot,
        permissions: {
          ...snapshot.permissions,
          modules: { ...snapshot.permissions.modules, Products: { view: false } as never },
        },
      }),
    });
    const shown = await restricted.get("Quotes", quote.id);
    expect(JSON.stringify(shown)).not.toContain("Secret product");
    expect(JSON.stringify(shown)).not.toContain(product.id);
    await restricted.update("Quotes", quote.id, { Quoted_Items: shown.fields.Quoted_Items ?? [] });
    expect(JSON.stringify(await admin.get("Quotes", quote.id))).toContain(product.id);
  });

  it("merges the reader's own records and keeps a link they cannot see", async () => {
    const { alice, bob, account } = await seed();
    const master = await bob.create("Contacts", { Last_Name: "Twin" });
    const other = await bob.create("Contacts", { Last_Name: "Twin" });
    await system().update("Contacts", other.id, {
      Account_Name: { module: "Accounts", id: account.id },
    });
    const merged = await bob.merge("Contacts", {
      masterId: master.id,
      duplicateIds: [other.id],
      values: {},
      sources: { Account_Name: other.id },
    });
    expect(merged.fields.Account_Name).toMatchObject({ id: RESTRICTED_ID, name: RESTRICTED_NAME });
    expect((await alice.get("Contacts", master.id).catch(() => null)) ?? null).toBeNull();
    expect((await system().get("Contacts", master.id)).fields.Account_Name).toMatchObject({
      id: account.id,
    });
  });

  it("takes merge sources only from the records being merged", async () => {
    const { bob } = await seed();
    const [master, other, stranger] = await Promise.all(
      ["a", "b", "c"].map((name) => bob.create("Contacts", { Last_Name: name })),
    );
    await expect(
      bob.merge("Contacts", {
        masterId: master?.id ?? "",
        duplicateIds: [other?.id ?? ""],
        values: {},
        sources: { Last_Name: stranger?.id ?? "" },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("accepts each participant marker once and keeps the row it stands for", async () => {
    const { alice, bob, lead, bobLead } = await seed();
    const guest = (id: string) => ({ type: "lead" as const, id, name: "x", email: null });
    const meeting = await alice.create("Events", {
      Event_Title: "M",
      Meeting_Venue__s: "In-office",
      Owner: "bob",
      Start_DateTime: "2027-01-05T10:00:00Z",
      End_DateTime: "2027-01-05T11:00:00Z",
      Participants: [guest(lead.id)],
    });
    const shown = (await bob.get("Events", meeting.id)).fields.Participants as { id: string }[];
    const [marker] = shown;
    if (!marker) throw new Error("participant expected");
    await expect(
      bob.update("Events", meeting.id, { Participants: [marker, marker] as never }),
    ).rejects.toBeInstanceOf(ValidationError);
    await bob.update("Events", meeting.id, { Participants: [guest(bobLead.id), marker] as never });
    const stored = (await system().get("Events", meeting.id)).fields.Participants;
    expect((stored as { id: string }[]).map((item) => item.id)).toEqual([bobLead.id, lead.id]);
  });

  it("refuses a marker in imported and system writes, such as web forms and field updates", async () => {
    const { lead, taskId } = await linkedTask();
    const value = { module: "Leads", id: RESTRICTED_ID };
    for (const write of [
      () => system().create("Tasks", { Subject: "from a web form", Who_Id: value }),
      () =>
        system().create(
          "Tasks",
          { Subject: "imported", Who_Id: value },
          { sourceTimes: { createdTime: "2026-01-01T00:00:00Z" } },
        ),
      () =>
        system().update("Tasks", taskId, { What_Id: { module: "Accounts", id: RESTRICTED_ID } }),
    ]) {
      await expect(write()).rejects.toBeInstanceOf(ValidationError);
    }
    expect((await system().get("Tasks", taskId)).fields.Who_Id).toMatchObject({ id: lead.id });
  });
});
