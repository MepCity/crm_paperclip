import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { AccessData, DefaultAccess } from "../access";
import { buildAccessSnapshot, standardPermissions } from "../access";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { createFixtureRecordService } from "./fixture";
import { createSeedState } from "./fixture/seed-state";
import { decodeValue, encodeValue } from "./persistence/codec";
import { restoreState, stateChanges } from "./persistence/state";

function organization() {
  const orgId = randomUUID();
  const ctx = (userId: string) => ({
    orgId,
    orgSlug: "links",
    orgName: "Links",
    userId,
    role: "admin" as const,
  });
  const owner = createFixtureRecordService(ctx("owner"));
  const viewer = (levels: Partial<Record<string, DefaultAccess>>) => {
    const data: AccessData = {
      orgId,
      userId: "viewer",
      version: 1,
      profile: { id: "p", kind: "standard", permissions: standardPermissions() },
      fieldRows: [],
      roles: [{ id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false }],
      members: [
        { userId: "viewer", roleId: "r", profileId: "p" },
        { userId: "owner", roleId: "r", profileId: "p" },
      ],
      groupMembers: [],
      defaults: Object.entries(levels).map(([module, level]) => ({
        module,
        level: level as DefaultAccess,
      })) as AccessData["defaults"],
      rules: [],
    };
    return createFixtureRecordService(ctx("viewer"), {
      access: async () => buildAccessSnapshot(data),
    });
  };
  return { owner, viewer };
}
const product = async (
  service: ReturnType<typeof organization>["owner"],
  Product_Name: string,
): Promise<string> => (await service.create("Products", { Product_Name })).id;
const contact = async (
  service: ReturnType<typeof organization>["owner"],
  Last_Name: string,
): Promise<string> => (await service.create("Contacts", { Last_Name })).id;
const ids = async (
  service: ReturnType<typeof organization>["owner"],
  module: string,
  id: string,
  related: string,
) => (await service.links.list(module, id, related)).records.map((record) => record.id);

describe("record links", () => {
  it("lists, searches and pages the same links from both sides, newest first", async () => {
    const { owner } = organization();
    const c = await contact(owner, "Linked");
    const products: string[] = [];
    for (let index = 0; index < 12; index++) products.push(await product(owner, `Pump ${index}x`));
    expect(await owner.links.add("Contacts", c, "Products", products)).toBe(12);
    // Adding again is no error and no second link.
    expect(await owner.links.add("Contacts", c, "Products", [products[0] ?? ""])).toBe(0);

    const second = await owner.links.list("Contacts", c, "Products", { page: 2, perPage: 10 });
    expect(second).toMatchObject({ total: 12, moreRecords: false });
    expect(second.records.map((record) => record.id)).toEqual([products[1], products[0]]);
    const found = await owner.links.list("Contacts", c, "Products", { search: "pump 11x" });
    expect(found.records.map((record) => record.id)).toEqual([products[11]]);
    expect(await ids(owner, "Products", products[3] ?? "", "Contacts")).toEqual([c]);

    await owner.links.remove("Products", products[3] ?? "", "Contacts", [c]);
    expect((await owner.links.list("Contacts", c, "Products")).total).toBe(11);
    await expect(owner.links.list("Contacts", c, "Cases")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("writes both timelines and names the other record", async () => {
    const { owner } = organization();
    const c = await contact(owner, "Timeline");
    const p = await product(owner, "Valve");
    await owner.links.add("Products", p, "Contacts", [c]);
    await owner.links.remove("Contacts", c, "Products", [p]);
    const history = await owner.history.list("Contacts", c, { perPage: 10 });
    expect(history.events.slice(0, 2)).toMatchObject([
      { kind: "related_record_removed", subject: { module: "Products", name: "Valve" } },
      { kind: "related_record_added", subject: { module: "Products", name: "Valve" } },
    ]);
    const other = await owner.history.list("Products", p, { perPage: 10 });
    expect(other.events[1]).toMatchObject({ subject: { module: "Contacts", name: "Timeline" } });
  });

  it("hides a deleted record's links and brings them back in any restore order", async () => {
    const { owner } = organization();
    const c = await contact(owner, "Deleted");
    const p = await product(owner, "Fan");
    await owner.links.add("Contacts", c, "Products", [p]);
    await owner.delete("Contacts", [c]);
    await owner.delete("Products", [p]);
    const bin = async (module: string) =>
      (await owner.recycleBin.list({ module })).entries.map((entry) => entry.id);
    await owner.recycleBin.restore(await bin("Contacts"));
    expect(await ids(owner, "Contacts", c, "Products")).toEqual([]);
    await owner.recycleBin.restore(await bin("Products"));
    expect(await ids(owner, "Contacts", c, "Products")).toEqual([p]);
    expect(await ids(owner, "Products", p, "Contacts")).toEqual([c]);
  });

  it("gives merged records' links to the master once", async () => {
    const { owner } = organization();
    const [master, duplicate] = [await contact(owner, "Master"), await contact(owner, "Copy")];
    const [shared, extra] = [await product(owner, "Shared"), await product(owner, "Extra")];
    await owner.links.add("Contacts", master, "Products", [shared]);
    await owner.links.add("Contacts", duplicate, "Products", [shared, extra]);
    await owner.merge("Contacts", { masterId: master, duplicateIds: [duplicate], values: {} });
    expect((await ids(owner, "Contacts", master, "Products")).sort()).toEqual(
      [shared, extra].sort(),
    );
    expect(await ids(owner, "Products", shared, "Contacts")).toEqual([master]);
  });

  it("carries a lead's products to everything it converts into", async () => {
    const { owner } = organization();
    const lead = await owner.create("Leads", { Last_Name: "Convert", Company: "Convert Co" });
    const p = await product(owner, "Boiler");
    await owner.links.add("Leads", lead.id, "Products", [p]);
    const result = await owner.convertLead(lead.id, {
      account: { create: {} },
      contact: { create: {} },
      deal: {
        create: { Deal_Name: "Boiler deal", Stage: "Qualification", Closing_Date: "2027-01-31" },
      },
    });
    expect(await ids(owner, "Accounts", result.accountId ?? "", "Products")).toEqual([p]);
    expect(await ids(owner, "Contacts", result.contactId ?? "", "Products")).toEqual([p]);
    expect(await ids(owner, "Deals", result.dealId ?? "", "Products")).toEqual([p]);
    expect(await ids(owner, "Products", p, "Leads")).toEqual([]);
    await expect(owner.links.add("Leads", lead.id, "Products", [p])).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("treats a hidden record on either end as missing", async () => {
    const { owner, viewer } = organization();
    const c = await contact(owner, "Private");
    const p = await product(owner, "Public");
    await owner.links.add("Contacts", c, "Products", [p]);

    const noContacts = viewer({ Contacts: "private", Products: "public_read_write_delete" });
    expect(await noContacts.links.list("Products", p, "Contacts")).toMatchObject({
      records: [],
      total: 0,
    });
    await expect(noContacts.links.list("Contacts", c, "Products")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    for (const change of ["add", "remove"] as const)
      await expect(noContacts.links[change]("Products", p, "Contacts", [c])).rejects.toBeInstanceOf(
        NotFoundError,
      );

    // The holder needs edit access from both sides; the product only has to be readable.
    const reader = viewer({ Contacts: "public_read", Products: "public_read" });
    expect(await ids(reader, "Contacts", c, "Products")).toEqual([p]);
    for (const [module, id, related, other] of [
      ["Contacts", c, "Products", p],
      ["Products", p, "Contacts", c],
    ] as const)
      await expect(reader.links.remove(module, id, related, [other])).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    const editor = viewer({ Contacts: "public_read_write", Products: "public_read" });
    await editor.links.remove("Contacts", c, "Products", [p]);
    expect(await ids(editor, "Contacts", c, "Products")).toEqual([]);
  });

  it("survives the durable form of the state and leaves with a purged record", async () => {
    const state = createSeedState("owner", new Date(), false);
    const link = {
      holder: { module: "Contacts", id: "1" },
      item: { module: "Products", id: "2" },
      createdBy: "owner",
      createdTime: "2026-12-22T00:00:00.000Z",
    };
    const next = { ...state, links: new Map([["k", link]]) };
    const { upserts } = stateChanges(state, next);
    expect(upserts).toHaveLength(1);
    const [entry] = upserts;
    const restored = restoreState(
      upserts.map(({ kind, module, key }) => ({ kind, module, key, data: encoded(link) })),
    );
    expect(entry?.kind).toBe("link");
    expect(restored.links.get("k")).toEqual(link);

    const { owner } = organization();
    const c = await contact(owner, "Purged");
    const p = await product(owner, "Left");
    await owner.links.add("Contacts", c, "Products", [p]);
    await owner.delete("Contacts", [c]);
    await owner.recycleBin.empty();
    expect(await ids(owner, "Products", p, "Contacts")).toEqual([]);
  });
});

/** What the database hands back for a stored value. */
function encoded(value: unknown): unknown {
  const json: unknown = encodeValue(value);
  const data: unknown = typeof json === "string" ? JSON.parse(json) : json;
  expect(decodeValue(data as never)).toEqual(value);
  return data;
}
