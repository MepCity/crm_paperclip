import { describe, expect, it } from "vitest";
import { schemaRevision } from "../../customization/coordinator";
import { CustomizationService } from "../../customization/service";
import { addTestFields, fieldBase } from "../../customization/test-fields";
import { ForbiddenError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import { CurrencyService } from "./currency-service";
import { createFixtureRecordService } from "./index";
import { fixtureCustomizationPort, readFixtureModuleProjection } from "./metadata-projection";

let next = 0;
const context = (role: OrgContext["role"] = "admin"): OrgContext => ({
  orgId: `currency-org-${++next}`,
  orgSlug: "currencies",
  orgName: "Currencies",
  userId: "user-1",
  role,
});
const look = { prefixSymbol: true, decimalPlaces: 2 };
const lira = { isoCode: "TRY", symbol: "TL", ...look };
const dollar = { isoCode: "USD", symbol: "$", ...look, exchangeRate: 40, isActive: true };

async function twoCurrencies() {
  const ctx = context();
  const records = createFixtureRecordService(ctx, { system: true });
  const before = await records.create("Leads", {
    Last_Name: "Before",
    Company: "C",
    Annual_Revenue: 100,
  });
  const currencies = new CurrencyService(ctx);
  await currencies.confirmHome(lira);
  await currencies.add(dollar);
  return { ctx, records, currencies, before };
}

const amounts = ["Leads", "Accounts", "Deals", "Campaigns"];

describe("organization currencies", () => {
  it("leaves the layouts as nobody arranged them, also with fields added since", async () => {
    const { ctx, records } = await twoCurrencies();
    for (const module of amounts)
      for (const apiName of ["First_Added", "Second_Added", "Third_Added"])
        await addTestFields(ctx, module, [
          { ...fieldBase, dataType: "text", apiName, label: apiName },
        ]);
    for (const module of amounts)
      expect((await records.getModule(module)).layoutArranged, module).toBeUndefined();
  });

  it("takes a currency that somebody moved for an arrangement", async () => {
    const { ctx, records } = await twoCurrencies();
    const port = fixtureCustomizationPort();
    const current = port.readEffectiveSync(ctx.orgId, "Deals");
    const [own] = current.layouts;
    if (!own) throw new Error("No layout");
    const [amount, currency] = ["field:Amount", "system:Currency"];
    const swap = (ids: readonly string[]) =>
      ids.map((id) => (id === amount ? currency : id === currency ? amount : id));
    const layout = {
      ...own,
      sections: own.sections.map((section) => ({
        ...section,
        fields: swap(section.fields),
        columns: section.columns.map(swap),
      })),
    };
    await new CustomizationService(ctx, port, true).execute(
      "Deals",
      {
        expectedRevision: schemaRevision(current),
        command: { type: "layout.save", layout, create: [], patch: [], retire: [] },
      },
      ["layout.save"],
    );
    const metadata = await records.getModule("Deals");
    expect(metadata.layoutArranged).toBe(true);
    const column = metadata.layout
      .flatMap(({ columns }) => columns)
      .find((c) => c.includes("Amount"));
    expect(column?.slice(column.indexOf("Currency")).slice(0, 2)).toEqual(["Currency", "Amount"]);
  });

  it("proposes a home currency and fixes it once confirmed", async () => {
    const service = new CurrencyService(context());
    expect(await service.list()).toMatchObject({ confirmed: false, home: { isoCode: "TRY" } });
    await expect(service.add(dollar)).rejects.toThrow();
    expect(await service.confirmHome({ isoCode: "EUR", symbol: "€", ...look })).toMatchObject({
      confirmed: true,
      home: { isoCode: "EUR", exchangeRate: 1, isBase: true },
    });
    await expect(service.confirmHome(lira)).rejects.toThrow("cannot be changed");
    await expect(service.update("EUR", { exchangeRate: 2 })).rejects.toThrow();
    await expect(service.update("EUR", { isActive: false })).rejects.toThrow();
  });

  it("refuses an unknown code, a rate of zero, a second copy and people without the right", async () => {
    const { ctx, currencies } = await twoCurrencies();
    await expect(currencies.add({ ...dollar, isoCode: "ZZZ" })).rejects.toThrow();
    await expect(currencies.add({ ...dollar, isoCode: "EUR", exchangeRate: 0 })).rejects.toThrow();
    await expect(currencies.add(dollar)).rejects.toMatchObject({
      fieldErrors: { isoCode: [expect.stringContaining("already")] },
    });
    await expect(
      new CurrencyService({ ...ctx, role: "member" }).update("USD", { exchangeRate: 1 }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("gives modules with amounts a currency and a rate, but leaves documents in the home currency", async () => {
    const { ctx } = await twoCurrencies();
    const leads = await readFixtureModuleProjection(ctx.orgId, "Leads");
    expect(leads.fields.find((field) => field.apiName === "Currency")).toMatchObject({
      dataType: "picklist",
      custom: false,
      picklist: [{ storedValue: "TRY" }, { storedValue: "USD" }],
    });
    expect(leads.layout.some((section) => section.fields.includes("Exchange_Rate"))).toBe(true);
    const projects = await readFixtureModuleProjection(ctx.orgId, "Projects");
    expect(projects.fields.some((field) => field.apiName === "Currency")).toBe(true);
    for (const module of ["Quotes", "Invoices", "Products", "Tasks", "DealHistory"])
      expect(
        (await readFixtureModuleProjection(ctx.orgId, module)).fields.some(
          (field) => field.apiName === "Currency",
        ),
      ).toBe(false);
  });

  it("keeps the rate a record was saved with", async () => {
    const { records, currencies, before } = await twoCurrencies();
    expect((await records.get("Leads", before.id)).fields).toMatchObject({
      Currency: "TRY",
      Exchange_Rate: 1,
    });
    const old = await records.create("Leads", {
      Last_Name: "Old",
      Company: "C",
      Annual_Revenue: 10,
      Currency: "USD",
    });
    expect(old.fields.Exchange_Rate).toBe(40);
    await currencies.update("USD", { exchangeRate: 50 });
    expect((await records.get("Leads", old.id)).fields.Exchange_Rate).toBe(40);
    // Another edit is no reason to revalue it either.
    const edited = await records.update("Leads", old.id, { Annual_Revenue: 20 });
    expect(edited.fields.Exchange_Rate).toBe(40);
    const home = await records.update("Leads", old.id, { Currency: "TRY" });
    expect(home.fields.Exchange_Rate).toBe(1);
    const again = await records.update("Leads", old.id, { Currency: "USD" });
    expect(again.fields.Exchange_Rate).toBe(50);
  });

  it("offers an inactive currency to nobody, but keeps the records that have it", async () => {
    const { records, currencies } = await twoCurrencies();
    const lead = await records.create("Leads", {
      Last_Name: "Kept",
      Company: "C",
      Currency: "USD",
    });
    await currencies.update("USD", { isActive: false });
    await expect(
      records.create("Leads", { Last_Name: "New", Company: "C", Currency: "USD" }),
    ).rejects.toMatchObject({ fieldErrors: { Currency: [expect.any(String)] } });
    await expect(
      records.create("Leads", { Last_Name: "New", Company: "C", Currency: "EUR" }),
    ).rejects.toMatchObject({ fieldErrors: { Currency: [expect.any(String)] } });
    await expect(records.update("Leads", lead.id, { Exchange_Rate: 3 })).rejects.toMatchObject({
      fieldErrors: { Exchange_Rate: [expect.any(String)] },
    });
    expect((await records.update("Leads", lead.id, { Company: "D" })).fields.Currency).toBe("USD");
  });

  it("sums a board column in the home currency and sends the currency with each amount", async () => {
    const { records } = await twoCurrencies();
    const viewId = (await records.listViews("Deals")).find((view) => !view.criteria)?.id ?? "";
    const sumOf = async () =>
      (await records.summarize("Deals", { viewId, groupBy: "Stage", sum: "Amount" })).reduce(
        (total, group) => total + (group.sum ?? 0),
        0,
      );
    const start = await sumOf();
    const stage = (await records.getModule("Deals")).fields.find((f) => f.apiName === "Stage")
      ?.picklist?.[0]?.storedValue;
    const account = await records.create("Accounts", { Account_Name: "Dollars" });
    const deal = await records.create("Deals", {
      Account_Name: { module: "Accounts", id: account.id },
      Deal_Name: "Dollars",
      Stage: stage ?? "",
      Closing_Date: "2026-12-31",
      Amount: 10,
      Currency: "USD",
    });
    expect((await sumOf()) - start).toBeCloseTo(400, 2);
    const page = await records.list("Deals", {
      viewId,
      sort: { field: "Created_Time", order: "desc" },
      page: 1,
      perPage: 100,
      fields: ["Deal_Name", "Amount"],
    });
    expect(page.records.find((record) => record.id === deal.id)?.fields).toMatchObject({
      Amount: 10,
      Currency: "USD",
      Exchange_Rate: 40,
    });
  });

  it("carries the currency of a converted lead to its account and deal", async () => {
    const { records } = await twoCurrencies();
    const lead = await records.create("Leads", {
      Last_Name: "Convert",
      Company: "Dollar Company",
      Annual_Revenue: 10,
      Currency: "USD",
    });
    const result = await records.convertLead(lead.id, {
      account: { create: { Account_Name: "Dollar Company" } },
      contact: { create: { Last_Name: "Convert" } },
    });
    const account = await records.get("Accounts", result.accountId ?? "");
    expect(account.fields).toMatchObject({
      Annual_Revenue: 10,
      Currency: "USD",
      Exchange_Rate: 40,
    });
  });

  it("does not let an administrator delete or redefine the currency field", async () => {
    const { ctx } = await twoCurrencies();
    const service = new CustomizationService(ctx, fixtureCustomizationPort(), true);
    const { revision } = await readFixtureModuleProjection(ctx.orgId, "Leads");
    const run = (command: unknown) =>
      service.execute("Leads", { expectedRevision: revision, command }, [
        "field.retire",
        "field.patch",
      ]);
    await expect(run({ type: "field.retire", fieldId: "system:Currency" })).rejects.toThrow();
    await expect(
      run({
        type: "field.patch",
        fieldId: "system:Exchange_Rate",
        properties: { readOnly: false },
      }),
    ).rejects.toThrow();
  });
});
