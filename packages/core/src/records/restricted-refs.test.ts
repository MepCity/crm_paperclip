import { describe, expect, it } from "vitest";
import type { AccessData, AccessSnapshot } from "../access";
import { buildAccessSnapshot, standardPermissions } from "../access";
import { ValidationError } from "../errors";
import { createFixtureRecordService } from "./fixture";
import { RESTRICTED_NAME, RESTRICTED_PREFIX } from "./restricted";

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

  it("cannot be found, filtered or searched by the hidden name or id", async () => {
    const { bob, lead, taskId } = await linkedTask();
    const found = await bob.search({ text: "Hidden", modules: ["Tasks"], perPage: 30 });
    expect(found.flatMap((group) => group.records).map((row) => row.id)).not.toContain(taskId);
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
    // Clone: a new record from the shown values points at the same lead.
    const clone = await bob.create("Tasks", { Subject: "Again", Owner: "bob", Who_Id: shown });
    expect(link(clone).name).toBe(RESTRICTED_NAME);
    await bob.massUpdate("Tasks", [taskId], { Status: "Completed" });

    for (const id of [taskId, clone.id]) {
      const stored = link(await system().get("Tasks", id));
      expect(stored).toMatchObject({ module: "Leads", id: lead.id });
      expect(stored.name).toContain("Hidden");
    }
  });

  it("still refuses a hidden id the reader was never shown, and a forged token", async () => {
    const { bob, lead } = await linkedTask();
    for (const id of [lead.id, `${RESTRICTED_PREFIX}AAAA`]) {
      await expect(
        bob.create("Tasks", { Subject: "x", Who_Id: { module: "Leads", id } }),
      ).rejects.toBeInstanceOf(ValidationError);
    }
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
});
