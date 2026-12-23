import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  NotFoundError,
  RecordLockedError,
  RecordLockedForApprovalError,
  ValidationError,
} from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import type { RecordData } from "../contract";
import { createFixtureRecordService, type FixtureRecordServiceOptions } from ".";
import { cascadeTrees } from "./cascade";
import type { FixtureModuleStore } from "./hooks";

const context = (userId = "admin"): OrgContext => ({
  orgId: "org",
  orgSlug: "test",
  orgName: "Test",
  userId,
  role: "admin",
});
const make = (options?: FixtureRecordServiceOptions) =>
  createFixtureRecordService({ ...context(), orgId: randomUUID() }, options);
type Service = ReturnType<typeof make>;
const ref = (module: string, id: string) => ({ module, id });

/** An account with a contact, its deal, the deal's case and a task and note deep in the tree. */
async function accountTree(service: Service) {
  const account = await service.create("Accounts", { Account_Name: "Parent" });
  const Account_Name = ref("Accounts", account.id);
  const contact = await service.create("Contacts", { Last_Name: "Contact", Account_Name });
  const deal = await service.create("Deals", {
    Deal_Name: "Deal",
    Account_Name,
    Contact_Name: ref("Contacts", contact.id),
    Stage: "Qualification",
    Closing_Date: "2027-01-31",
  });
  const issue = await service.create("Cases", {
    Subject: "Case",
    Status: "New",
    Case_Origin: "Web",
    Deal_Name: ref("Deals", deal.id),
  });
  const task = await service.create("Tasks", {
    Subject: "Task",
    What_Id: ref("Cases", issue.id),
  });
  const note = await service.create("Notes", {
    Note_Content: "Note",
    Parent_Id: ref("Contacts", contact.id),
  });
  return { account, contact, deal, issue, task, note };
}
const gone = (service: Service, module: string, id: string) =>
  expect(service.get(module, id)).rejects.toBeInstanceOf(NotFoundError);
const bin = async (service: Service) => (await service.recycleBin.list()).entries;

describe("deleting a record with its related records", () => {
  it("takes the whole tree in one operation and brings it back with links and tags", async () => {
    const deleted: string[] = [];
    const service = make({
      writeObserver: {
        assertEditable: async () => {},
        afterWrite: async () => {},
        afterDelete: async ({ module, ids }) => void deleted.push(...ids.map(() => module)),
      },
    });
    const tree = await accountTree(service);
    const tag = await service.tags.createTag("Contacts", { name: "Important" });
    await service.tags.addTags("Contacts", tree.contact.id, [tag.id]);
    const outside = await service.create("Deals", {
      Deal_Name: "Elsewhere",
      Contact_Name: ref("Contacts", tree.contact.id),
      Account_Name: ref(
        "Accounts",
        (await service.create("Accounts", { Account_Name: "Other" })).id,
      ),
      Stage: "Qualification",
      Closing_Date: "2027-01-31",
    });
    const rows: [string, RecordData][] = [
      ["Accounts", tree.account],
      ["Contacts", tree.contact],
      ["Deals", tree.deal],
      ["Cases", tree.issue],
      ["Tasks", tree.task],
      ["Notes", tree.note],
    ];
    const before = await Promise.all(rows.map(([name, row]) => service.get(name, row.id)));
    expect((await service.previewDelete("Accounts", [tree.account.id])).related).toEqual(
      expect.arrayContaining(rows.slice(1).map(([name]) => ({ module: name, count: 1 }))),
    );
    await service.delete("Accounts", [tree.account.id]);
    for (const [name, row] of rows) await gone(service, name, row.id);
    // Every related record starts the rules and webhooks of its own module.
    await vi.waitFor(() => expect(deleted.sort()).toEqual(rows.map(([name]) => name).sort()));
    // A deal that only names the contact stays, and the contact it names comes back with the bin.
    expect((await service.get("Deals", outside.id)).id).toBe(outside.id);
    const [entry] = await bin(service);
    expect(entry).toMatchObject({ module: "Accounts", name: "Parent", relatedCount: 5 });

    await service.recycleBin.restore([entry?.id ?? ""]);
    expect(await Promise.all(rows.map(([name, row]) => service.get(name, row.id)))).toEqual(before);
    expect(
      (await service.tags.listRecordTags("Contacts", tree.contact.id)).map((row) => row.id),
    ).toEqual([tag.id]);
    expect((await service.get("Deals", outside.id)).fields.Contact_Name).toMatchObject({
      id: tree.contact.id,
    });
    const history = await service.history.list("Contacts", tree.contact.id, { perPage: 10 });
    expect(history.events.map((event) => event.kind)).toEqual(
      expect.arrayContaining(["record_deleted", "record_restored"]),
    );
  });

  it("gives a shared related record to the first of several roots and ends loops of parents", async () => {
    const service = make();
    const first = await service.create("Campaigns", { Type: "Webinar", Campaign_Name: "First" });
    const second = await service.create("Campaigns", {
      Type: "Webinar",
      Campaign_Name: "Second",
      Parent_Campaign: ref("Campaigns", first.id),
    });
    const leaf = await service.create("Campaigns", {
      Type: "Webinar",
      Campaign_Name: "Leaf",
      Parent_Campaign: ref("Campaigns", second.id),
    });
    await service.delete("Campaigns", [first.id, second.id]);
    await gone(service, "Campaigns", leaf.id);
    expect(await bin(service)).toHaveLength(1);

    const row = (id: string, parent: string): RecordData => ({
      id,
      fields: { Parent_Campaign: ref("Campaigns", parent) },
    });
    const store = {
      records: new Map([row("a", "b"), row("b", "a")].map((item) => [item.id, item])),
      nextId: 1n,
    } as FixtureModuleStore;
    const [tree = []] = cascadeTrees(new Map([["Campaigns", store]]), "Campaigns", [row("a", "b")]);
    expect(tree.map((item) => item.record.id)).toEqual(["a", "b"]);
  });

  it("keeps a child deleted earlier apart and lets it return without a purged parent", async () => {
    const service = make();
    const { account, contact } = await accountTree(service);
    await service.delete("Contacts", [contact.id]);
    await service.delete("Accounts", [account.id]);
    const entries = await bin(service);
    const id = (module: string) => entries.find((entry) => entry.module === module)?.id ?? "";
    await expect(service.recycleBin.restore([id("Contacts")])).rejects.toBeInstanceOf(
      ValidationError,
    );
    await service.recycleBin.purge([id("Accounts")]);
    await service.recycleBin.restore([id("Contacts")]);
    expect((await service.get("Contacts", contact.id)).fields.Last_Name).toBe("Contact");
  });

  it("restores a record whose merely linked record is in the bin", async () => {
    const service = make();
    const { contact, deal } = await accountTree(service);
    await service.delete("Contacts", [contact.id]);
    await service.delete("Deals", [deal.id]);
    const entry = (await bin(service)).find((row) => row.module === "Deals");
    await service.recycleBin.restore([entry?.id ?? ""]);
    expect((await service.get("Deals", deal.id)).id).toBe(deal.id);
  });

  it("changes nothing when a related record deep in the tree awaits approval", async () => {
    let waiting = "";
    const service = make({
      writeObserver: {
        assertEditable: async ({ ids }) => {
          if (ids.includes(waiting)) throw new RecordLockedForApprovalError();
        },
        afterWrite: async () => {},
      },
    });
    const tree = await accountTree(service);
    waiting = tree.issue.id;
    const refused = service.delete("Accounts", [tree.account.id]);
    await expect(refused).rejects.toMatchObject({ messageKey: "relatedAwaitsApproval" });
    expect((await service.previewDelete("Accounts", [tree.account.id])).refusal?.key).toBe(
      "relatedAwaitsApproval",
    );
    for (const [name, row] of [
      ["Accounts", tree.account],
      ["Contacts", tree.contact],
      ["Cases", tree.issue],
    ] as const)
      expect((await service.get(name, row.id)).id).toBe(row.id);
    expect(await bin(service)).toEqual([]);
  });

  it("names a locked related record and refuses", async () => {
    const service = make();
    const tasks = await service.list("Tasks", { viewId: "all-tasks", page: 1, perPage: 100 });
    const locked = tasks.records.find(
      ({ fields }) => fields.Locked__s === true && (fields.What_Id ?? fields.Who_Id),
    );
    const parent = (locked?.fields.What_Id ?? locked?.fields.Who_Id) as {
      module: string;
      id: string;
    };
    const refused = service.delete(parent.module, [parent.id]);
    await expect(refused).rejects.toBeInstanceOf(RecordLockedError);
    await expect(refused).rejects.toMatchObject({ messageKey: "relatedLocked" });
  });
});
