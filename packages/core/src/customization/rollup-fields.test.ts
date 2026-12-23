// biome-ignore-all lint/suspicious/noTemplateCurlyInString: a formula names its fields this way
import { describe, expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../access";
import type { FieldDefinition, RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { CurrencyService } from "../records/fixture/currency-service";
import type { RollupFormat } from "../records/rollup";
import type { OrgContext } from "../tenancy/types";
import { addTestFields, fieldBase, type NewField, retireTestField } from "./test-fields";

const org = (orgId: string): OrgContext => ({
  ...{ orgId, orgName: "R", orgSlug: orgId, userId: "rep", role: "admin" },
});
const calculated = { ...fieldBase, readOnly: true, massUpdate: false };
const rollup = (
  apiName: string,
  dataType: FieldDefinition["dataType"],
  format: Partial<RollupFormat> & Pick<RollupFormat, "function">,
): NewField =>
  ({
    ...{ ...calculated, apiName, label: apiName, dataType },
    rollup: { module: "Deals", field: "Account_Name", ...format },
  }) as NewField;
const amount = (name: string, fn: RollupFormat["function"], more = {}) =>
  rollup(name, "currency", { function: fn, aggregate: "Amount", ...more });
const formula = (apiName: string, expression: string): NewField =>
  ({
    ...{ ...calculated, apiName, label: apiName, dataType: "double" },
    formula: { expression, blank: "empty" },
  }) as NewField;

const at = "2026-12-23T09:00:00.000Z";
const records = (ctx: OrgContext, more = {}) =>
  createFixtureRecordService(ctx, { now: () => new Date(at), ...more });
type Records = ReturnType<typeof records>;
const account = (service: Records, name: string) =>
  service.create("Accounts", { Account_Name: name });
const deal = (service: Records, accountId: string, more: RecordInput = {}) =>
  service.create("Deals", {
    ...{ Deal_Name: "Deal", Stage: "Qualification", Closing_Date: "2026-12-30" },
    Account_Name: { module: "Accounts", id: accountId },
    ...more,
  } as RecordInput);
const shown = async (service: Records, id: string) => (await service.get("Accounts", id)).fields;

describe("a rollup summary", () => {
  it("fits after every kind of write to the other module", async () => {
    const ctx = org("rollup-writes");
    const service = records(ctx);
    const [first, second] = [await account(service, "A"), await account(service, "B")];
    const early = await deal(service, first.id, { Amount: 100 });
    await addTestFields(ctx, "Accounts", [
      rollup("Deals", "integer", { function: "count" }),
      amount("Total", "sum"),
      amount("Mean", "average"),
      amount("Largest", "maximum"),
      amount("Smallest", "minimum"),
      formula("Double", "${Total} * 2"),
    ]);
    expect(await shown(service, first.id)).toMatchObject({ Deals: 1, Total: 100, Double: 200 });
    expect(await shown(service, second.id)).toMatchObject({ Deals: 0, Total: 0, Mean: null });
    const late = await deal(service, first.id, { Amount: 50.5 });
    expect(await shown(service, first.id)).toMatchObject({
      ...{ Deals: 2, Total: 150.5, Mean: 75.25, Largest: 100, Smallest: 50.5, Double: 301 },
    });
    await service.update("Deals", early.id, { Amount: 10 });
    expect((await shown(service, first.id)).Total).toBe(60.5);
    await service.update("Deals", late.id, {
      Account_Name: { module: "Accounts", id: second.id },
    } as RecordInput);
    expect((await shown(service, first.id)).Total).toBe(10);
    expect((await shown(service, second.id)).Total).toBe(50.5);
    await service.delete("Deals", [late.id]);
    expect((await shown(service, second.id)).Deals).toBe(0);
    const [entry] = (await service.recycleBin.list({ module: "Deals" })).entries;
    await service.recycleBin.restore([entry?.id ?? ""]);
    expect((await shown(service, second.id)).Total).toBe(50.5);
    const merged = await service.merge("Accounts", {
      ...{ masterId: first.id, duplicateIds: [second.id], values: {} },
    });
    expect(merged.fields).toMatchObject({ Deals: 2, Total: 60.5, Double: 121 });
    const renamed = await service.update("Accounts", first.id, { Account_Name: "C" });
    expect(renamed.fields).toMatchObject({ Deals: 2, Total: 60.5 });
  });

  it("counts only what its conditions ask for and knows the days", async () => {
    const ctx = org("rollup-days");
    const service = records(ctx);
    const { id } = await account(service, "A");
    for (const [Closing_Date, Stage] of [
      ["2026-11-01", "Qualification"],
      ["2026-12-20", "Closed Won"],
      ["2027-01-05", "Qualification"],
      ["2027-03-01", "Closed Won"],
    ] as const)
      await deal(service, id, { Closing_Date, Stage, Amount: 1 });
    const day = (name: RollupFormat["function"]) =>
      rollup(name, "date", { function: name, aggregate: "Closing_Date" });
    const won = { field: "Stage", comparator: "equal", value: "Closed Won" } as const;
    await addTestFields(ctx, "Accounts", [
      ...(["earliest", "latest", "recent", "upcoming"] as const).map(day),
      rollup("Won", "integer", { function: "count", criteria: won }),
    ]);
    expect(await shown(service, id)).toMatchObject({
      ...{ earliest: "2026-11-01", latest: "2027-03-01" },
      ...{ recent: "2026-12-20", upcoming: "2027-01-05", Won: 2 },
    });
  });

  it("filters, sorts and is refused as an entry", async () => {
    const ctx = org("rollup-list");
    const service = records(ctx);
    await addTestFields(ctx, "Accounts", [amount("Total", "sum")]);
    for (const Amount of [5, 30, 20])
      await deal(service, (await account(service, `Rolled ${Amount}`)).id, { Amount });
    const query = () =>
      service.list("Accounts", {
        ...{ viewId: "all-accounts", page: 1, perPage: 10, fields: ["Total"] },
        filters: {
          groupOperator: "and",
          group: [
            { field: "Total", comparator: "greater_than", value: 4 },
            { field: "Account_Name", comparator: "starts_with", value: "Rolled" },
          ],
        },
        sort: { field: "Total", order: "desc" },
      });
    const { records: found } = await query();
    expect(found.map((record) => record.fields.Total)).toEqual([30, 20, 5]);
    // The order is not kept from before a deal changed.
    await deal(service, found[2]?.id ?? "", { Amount: 100 });
    expect((await query()).records.map((record) => record.fields.Total)).toEqual([105, 30, 20]);
    await expect(service.create("Accounts", { Account_Name: "X", Total: 1 })).rejects.toThrow();
  });

  it("adds currencies up in the home currency and shows the record's own", async () => {
    const ctx = org("rollup-money");
    const service = records(ctx);
    const currencies = new CurrencyService(ctx);
    const look = { prefixSymbol: true, decimalPlaces: 2 };
    await currencies.confirmHome({ isoCode: "TRY", symbol: "TL", ...look });
    await currencies.add({
      ...{ isoCode: "USD", symbol: "$", ...look, exchangeRate: 40, isActive: true },
    });
    await addTestFields(ctx, "Accounts", [amount("Total", "sum")]);
    const home = await account(service, "A");
    const abroad = await service.create("Accounts", { Account_Name: "B", Currency: "USD" });
    for (const { id } of [home, abroad]) {
      await deal(service, id, { Amount: 100 });
      await deal(service, id, { Amount: 10, Currency: "USD" });
    }
    expect((await shown(service, home.id)).Total).toBe(500);
    expect((await shown(service, abroad.id)).Total).toBe(12.5);
  });

  it("tells a member nothing about records or fields they may not see", async () => {
    const ctx = org("rollup-hidden");
    const service = records(ctx);
    await addTestFields(ctx, "Accounts", [
      rollup("Deals", "integer", { function: "count" }),
      amount("Total", "sum"),
      formula("Double", "${Total} * 2"),
    ]);
    const { id } = await account(service, "A");
    await deal(service, id, { Amount: 100 });
    const member = { ...ctx, userId: "member", role: "member" as const };
    const own = records(member);
    const access = (hideAmount: boolean, level: "private" | "public_read") =>
      buildAccessSnapshot({
        ...{ orgId: ctx.orgId, userId: "member", version: 1, groupMembers: [], rules: [] },
        profile: { id: "p", kind: "standard", permissions: standardPermissions() },
        fieldRows: hideAmount ? [{ module: "Deals", field: "Amount", access: "hidden" }] : [],
        roles: [{ id: "r", name: "Sales", parentRoleId: null, shareWithPeers: false }],
        members: [{ userId: "member", roleId: "r", profileId: "p" }],
        defaults: [
          { module: "Accounts", level: "public_read_write_delete" },
          { module: "Deals", level },
        ],
      });
    await deal(own, id, { Amount: 7 });
    const as = (snapshot: ReturnType<typeof access>) =>
      records(member, { access: async () => snapshot });
    expect(await shown(as(access(false, "private")), id)).toMatchObject({ Deals: 1, Total: 7 });
    expect(await shown(as(access(false, "public_read")), id)).toMatchObject({ Total: 107 });
    const blind = await shown(as(access(true, "public_read")), id);
    expect(blind).toMatchObject({ Deals: 2 });
    for (const name of ["Total", "Double"]) expect(blind).not.toHaveProperty(name);
    expect((await shown(service, id)).Total).toBe(107);
  });

  it("refuses what does not fit and the deletion of a field it uses", async () => {
    const ctx = org("rollup-refusals");
    await addTestFields(ctx, "Deals", [
      { ...fieldBase, apiName: "Weight", label: "Weight", dataType: "double" },
    ]);
    const add = (...fields: NewField[]) => addTestFields(ctx, "Accounts", fields);
    for (const wrong of [
      amount("Bad", "sum", { field: "Contact_Name" }),
      amount("Bad", "sum", { aggregate: "Nope" }),
      amount("Bad", "sum", { aggregate: "Closing_Date" }),
      amount("Bad", "count"),
      amount("Bad", "sum", { module: "Notes" }),
      rollup("Bad", "double", { function: "sum", aggregate: "Amount" }),
    ])
      await expect(add(wrong)).rejects.toThrow("does not fit");
    await expect(
      add(amount("Bad", "sum", { criteria: { field: "Nope", comparator: "equal", value: "a" } })),
    ).rejects.toThrow("does not fit");
    await expect(
      add(
        amount("Bad", "sum", { criteria: { field: "Amount", comparator: "contains", value: "a" } }),
      ),
    ).rejects.toThrow("conditions");
    await expect(
      addTestFields(ctx, "Tasks", [rollup("Bad", "integer", { function: "count" })]),
    ).rejects.toThrow();
    await add(rollup("Weights", "double", { function: "sum", aggregate: "Weight" }));
    await expect(retireTestField(ctx, "Deals", "Weight")).rejects.toThrow('"Weights"');
    // Neither a rollup nor a formula on one can be summed up again.
    await add(formula("Heavy", "${Weights} * 2"));
    await expect(
      add({
        ...rollup("Circle", "double", { function: "sum", aggregate: "Heavy" }),
        rollup: {
          ...{ module: "Accounts", field: "Parent_Account" },
          ...{ function: "sum", aggregate: "Heavy" },
        },
      } as NewField),
    ).rejects.toThrow("Circle");
    await retireTestField(ctx, "Accounts", "Heavy");
    await retireTestField(ctx, "Accounts", "Weights");
    await retireTestField(ctx, "Deals", "Weight");
  });

  it("allows ten in a module", async () => {
    const ctx = org("rollup-limit");
    const count = (name: string) => rollup(name, "integer", { function: "count" });
    await addTestFields(
      ctx,
      "Accounts",
      Array.from({ length: 10 }, (_, index) => count(`Count_${index}`)),
    );
    await expect(addTestFields(ctx, "Accounts", [count("More")])).rejects.toThrow("at most 10");
  });
});
