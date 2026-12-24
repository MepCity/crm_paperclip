import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type AccessData, buildAccessSnapshot, standardPermissions } from "../../../access";
import type { RecordInput } from "../../contract";
import type { RecordSet, RecordWriteEvent } from "../../write-observer";
import { CurrencyService } from "../currency-service";
import { createFixtureRecordService, type FixtureRecordServiceOptions } from "../index";
import { PipelineService } from "../pipeline-service";

const [ADMIN, SELLER, HELPER] = ["admin", "seller", "helper"];
const PEOPLE = [ADMIN, SELLER, HELPER] as string[];
let org = "";
beforeEach(() => {
  org = randomUUID();
});
const ctx = (userId = "admin") => ({
  ...{ orgId: org, orgSlug: "merges", orgName: "Merges", userId, timeZone: "Europe/Istanbul" },
  role: userId === ADMIN ? ("admin" as const) : ("member" as const),
});
const listMemberIds = async () => PEOPLE;
const system = (options: FixtureRecordServiceOptions = {}) =>
  createFixtureRecordService(ctx(), { system: true, listMemberIds, ...options });

const account = async () => (await system().create("Accounts", { Account_Name: "Port" })).id;
const contact = async (Last_Name: string) => (await system().create("Contacts", { Last_Name })).id;
const deal = async (extra: RecordInput = {}) =>
  (
    await system().create("Deals", {
      ...{ Deal_Name: "Harbour", Stage: "Qualification", Closing_Date: "2027-01-01" },
      ...{ Account_Name: { module: "Accounts", id: await account() }, Amount: 1000 },
      ...extra,
    })
  ).id;
const fields = async (id: string) => (await system().get("Deals", id)).fields;
const rows = async (module: string, field: string, id: string) =>
  (
    await system().list(module, {
      ...{ viewId: (await system().listViews(module))[0]?.id ?? "", page: 1, perPage: 100 },
      filters: { field, comparator: "equal", value: id },
    })
  ).records;
const ref = (module: string, id: string) => ({ module, id });

describe("merging deals", () => {
  it("moves notes, attachments, roles, activities and documents, each contact once", async () => {
    const [master, other] = [await deal(), await deal({ Deal_Name: "Pier" })];
    const [ada, can] = [await contact("Ada"), await contact("Can")];
    const role = (to: string, who: string, Contact_Role: string) =>
      system().create("Contact_Roles", {
        ...{ Deal: ref("Deals", to), Contact: ref("Contacts", who) },
        Contact_Role,
      });
    await role(master, ada, "Evaluator");
    await role(other, ada, "Purchasing");
    await role(other, can, "Purchasing");
    const parent = { Parent_Id: ref("Deals", other) };
    await system().create("Notes", { ...parent, Note_Content: "Call back" });
    await system().create("Attachments", {
      ...parent,
      $type: "link",
      $link_url: "https://a.test",
      Size: "0",
      File_Name: "https://a.test",
    });
    const task = await system().create("Tasks", { Subject: "Visit", What_Id: ref("Deals", other) });
    const product = (await system().create("Products", { Product_Name: "Crane" })).id;
    const quote = await system().create("Quotes", {
      ...{ Subject: "Offer", Deal_Name: ref("Deals", other) },
      Account_Name: ref("Accounts", await account()),
      Quoted_Items: [{ Product_Name: ref("Products", product), Quantity: 2, List_Price: 5 }],
    } as never);
    const lines = quote.fields.Quoted_Items;

    await system().merge("Deals", { masterId: master, duplicateIds: [other], values: {} });

    const roles = await rows("Contact_Roles", "Deal", master);
    expect(
      roles
        .map((row) => [(row.fields.Contact as { id: string }).id, row.fields.Contact_Role])
        .sort(),
    ).toEqual(
      [
        [ada, "Evaluator"],
        [can, "Purchasing"],
      ].sort(),
    );
    expect(await rows("Notes", "Parent_Id", master)).toHaveLength(1);
    expect(await rows("Attachments", "Parent_Id", master)).toHaveLength(1);
    expect((await system().get("Tasks", task.id)).fields.What_Id).toMatchObject({ id: master });
    const moved = await system().get("Quotes", quote.id);
    expect(moved.fields.Deal_Name).toMatchObject({ id: master });
    expect(moved.fields.Quoted_Items).toEqual(lines);
    await expect(system().get("Deals", other)).rejects.toMatchObject({
      name: "RecordDeletedError",
    });
  });

  it("keeps the stage history of the master only", async () => {
    const [master, other] = [await deal(), await deal()];
    await system().update("Deals", other, { Stage: "Needs Analysis" });
    await system().merge("Deals", { masterId: master, duplicateIds: [other], values: {} });
    const history = await rows("DealHistory", "Potential_Name", master);
    expect(history.map((row) => row.fields.Stage)).toEqual(["Qualification"]);
    expect(await rows("DealHistory", "Potential_Name", other)).toEqual([]);
  });

  it("keeps stage, closing date and probability of the master, and works the revenue out", async () => {
    const master = await deal({ Probability: 40 });
    const other = await deal({ Stage: "Needs Analysis", Closing_Date: "2027-05-05", Amount: 300 });
    const merge = (more: object) =>
      system().merge("Deals", { masterId: master, duplicateIds: [other], values: {}, ...more });
    for (const name of ["Stage", "Closing_Date", "Probability", "Expected_Revenue"])
      await expect(merge({ sources: { [name]: other } })).rejects.toMatchObject({
        name: "ValidationError",
      });
    await merge({ sources: { Amount: other } });
    expect(await fields(master)).toMatchObject({
      ...{ Stage: "Qualification", Closing_Date: "2027-01-01", Probability: 40 },
      ...{ Amount: 300, Expected_Revenue: 120 },
    });
  });

  it("takes the stage along with the pipeline", async () => {
    const master = await deal({ Probability: 15 });
    const service = new PipelineService(ctx());
    const { revision } = await service.read();
    await service.savePipeline(revision, {
      ...{ name: "Renewals", isDefault: false },
      stages: ["Needs Analysis", "Negotiation/Review", "Closed Won", "Closed Lost"],
    });
    const other = await deal({ Pipeline: "Renewals", Stage: "Negotiation/Review" });
    await system().merge("Deals", {
      ...{ masterId: master, duplicateIds: [other], values: {} },
      sources: { Pipeline: other },
    });
    expect(await fields(master)).toMatchObject({
      ...{ Pipeline: "Renewals", Stage: "Negotiation/Review", Probability: 15 },
    });
  });

  it("keeps the stage of the master when both deals are in one pipeline", async () => {
    const master = await deal();
    const service = new PipelineService(ctx());
    await service.savePipeline((await service.read()).revision, {
      ...{ name: "Renewals", isDefault: false },
      stages: ["Needs Analysis", "Closed Won", "Closed Lost"],
    });
    const other = await deal({ Stage: "Needs Analysis" });
    const { Pipeline } = await fields(other);
    expect(Pipeline).toBeTruthy();
    await system().merge("Deals", {
      ...{ masterId: master, duplicateIds: [other], values: {} },
      sources: { Pipeline: other },
    });
    expect(await fields(master)).toMatchObject({ Stage: "Qualification", Pipeline });
  });

  it("takes the currency along with the amount, and never on its own", async () => {
    const currencies = new CurrencyService(ctx());
    const look = { prefixSymbol: true, decimalPlaces: 2 };
    await currencies.confirmHome({ isoCode: "TRY", symbol: "TL", ...look });
    await currencies.add({
      ...{ isoCode: "USD", symbol: "$", ...look, exchangeRate: 40, isActive: true },
    });
    const master = await deal({ Probability: 50 });
    const merge = async (sources: (other: string) => Record<string, string>) => {
      const other = await deal({ Amount: 300, Currency: "USD" });
      return system().merge("Deals", {
        ...{ masterId: master, duplicateIds: [other], values: {}, sources: sources(other) },
      });
    };
    await expect(merge((other) => ({ Currency: other }))).rejects.toMatchObject({
      name: "ValidationError",
    });
    await merge(() => ({}));
    expect(await fields(master)).toMatchObject({ Amount: 1000, Currency: "TRY" });
    await merge((other) => ({ Amount: other }));
    expect(await fields(master)).toMatchObject({
      ...{ Amount: 300, Currency: "USD", Exchange_Rate: 40, Expected_Revenue: 150 },
    });
  });

  it("tells the observers once, keeps each product once, and comes back from the bin", async () => {
    const [master, one, two] = [await deal(), await deal(), await deal()];
    const product = (await system().create("Products", { Product_Name: "Crane" })).id;
    for (const id of [master, one, two])
      await system().links.add("Deals", id, "Products", [product]);
    const afterWrite = vi.fn(async (_event: RecordWriteEvent) => {});
    const afterDelete = vi.fn(async (_set: RecordSet) => {});
    const writeObserver = { assertEditable: async () => {}, afterWrite, afterDelete };
    await system({ writeObserver }).merge("Deals", {
      ...{ masterId: master, duplicateIds: [one, two], values: {} },
    });
    expect(
      afterWrite.mock.calls.map(([{ kind, record, merged }]) => [kind, record.id, merged]),
    ).toEqual([["edit", master, [one, two]]]);
    expect(afterDelete.mock.calls.map(([{ module, ids }]) => [module, ids])).toEqual([
      ["Deals", [one, two]],
    ]);
    const linked = await system().links.list("Deals", master, "Products", { page: 1, perPage: 10 });
    expect(linked.records.map(({ id }) => id)).toEqual([product]);
    const entries = (await system().recycleBin.list({ page: 1, perPage: 50 })).entries;
    const entry = entries.find(({ recordId }) => recordId === one);
    await system().recycleBin.restore([entry?.id as string]);
    expect((await fields(one)).Deal_Name).toBe("Harbour");
  });

  it("lets only one of two people merge the same deals", async () => {
    const [first, second] = [await deal(), await deal()];
    const answers = await Promise.allSettled([
      system().merge("Deals", { masterId: first, duplicateIds: [second], values: {} }),
      system().merge("Deals", { masterId: second, duplicateIds: [first], values: {} }),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    const left = await Promise.allSettled([fields(first), fields(second)]);
    expect(left.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("leaves closed deals alone, as master, as duplicate and in the search", async () => {
    const [open, twin] = [await deal({ Deal_Name: "Twin" }), await deal({ Deal_Name: "Twin" })];
    const won = await deal({ Deal_Name: "Twin", Stage: "Closed Won" });
    for (const [masterId, duplicate] of [
      [open, won],
      [won, open],
    ] as const)
      await expect(
        system().merge("Deals", { masterId, duplicateIds: [duplicate], values: {} }),
      ).rejects.toMatchObject({ name: "ValidationError" });
    const groups = await system().findDuplicateGroups("Deals", ["Deal_Name"]);
    const group = groups.find(({ records }) => records.some(({ id }) => id === open));
    expect(group?.records.map(({ id }) => id).sort()).toEqual([open, twin].sort());
  });

  it("needs the tool, edit on the master and delete on the others", async () => {
    const mine = { Owner: SELLER as string };
    const [master, other, foreign] = [await deal(mine), await deal(mine), await deal()];
    const as = (tool: boolean) => {
      const permissions = standardPermissions();
      permissions.tools.findAndMerge = tool ? ["Deals"] : [];
      const data: AccessData = {
        ...{ orgId: org, userId: SELLER as string, version: 1, fieldRows: [], groupMembers: [] },
        rules: [],
        profile: { id: "p", kind: "standard", permissions },
        roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
        members: PEOPLE.map((userId) => ({ userId, roleId: "r", profileId: "p" })),
        defaults: [{ module: "Deals", level: "public_read" }],
      };
      return createFixtureRecordService(ctx(SELLER), {
        access: async () => buildAccessSnapshot(data),
        listMemberIds,
      });
    };
    const merge = (tool: boolean, masterId: string, duplicate: string) =>
      as(tool).merge("Deals", { masterId, duplicateIds: [duplicate], values: {} });
    await expect(merge(false, master, other)).rejects.toMatchObject({ code: "permission_denied" });
    for (const [one, two] of [
      [master, foreign],
      [foreign, master],
    ] as const)
      await expect(merge(true, one, two)).rejects.toMatchObject({ name: "ForbiddenError" });
    expect((await merge(true, master, other)).id).toBe(master);
  });
});
