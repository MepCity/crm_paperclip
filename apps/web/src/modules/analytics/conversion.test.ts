import type { DashboardComponent } from "@crm/core/dashboards";
import { describe, expect, it } from "vitest";
import { componentRecords } from "./compute";
import { conversionRate } from "./conversion-rate";
import { base, NOW, setup, sumOfAmount, without } from "./fixtures";
import type { ComponentResult } from "./port";
import { GALLERY } from "./ready-made";

type Setup = ReturnType<typeof setup>;
function as<S extends ComponentResult["state"]>(result: ComponentResult, state: S) {
  if (result.state !== state) throw new Error(JSON.stringify(result));
  return result as Extract<ComponentResult, { state: S }>;
}
const listed = async (
  { service, options }: Setup,
  component: Partial<DashboardComponent>,
  request: object,
  extra = {},
) =>
  (
    await componentRecords(
      service,
      { ...base, ...component },
      { component: "c", ...request },
      { ...options, ...extra },
    )
  )?.rowCount;

const link = (module: string, id: string) => ({ module, id });
const funnel = GALLERY.flatMap(({ components }) => components).find(
  ({ id }) => id === "salesFunnel",
) as DashboardComponent;
/** Four leads: two become contacts, and one of those buys something twice. */
async function sales() {
  const test = setup();
  const { writer, show } = test;
  const lead = (name: string, source: string, at = NOW) =>
    test.lead(at, { Last_Name: name, Lead_Source: source });
  const one = await lead("One", "Partner");
  const two = await lead("Two", "Partner");
  await lead("Three", "Partner");
  await lead("Four", "Trade Show");
  await lead("Old", "Partner", "2025-06-01T09:00:00Z");
  const contacts: string[] = [];
  for (const id of [one, two]) {
    const { contactId } = await writer.convertLead(id, {
      account: { create: { Account_Name: "Account" } },
      contact: { create: { Last_Name: "Contact" } },
    });
    if (!contactId) throw new Error("No contact");
    show(contactId);
    contacts.push(contactId);
  }
  const sold = { Stage: "Closed Won", Contact_Name: link("Contacts", contacts[0] as string) };
  await test.deal("first", sold);
  const second = await test.deal("second", sold);
  await test.deal("open", { Contact_Name: link("Contacts", contacts[1] as string) });
  return { ...test, second, contacts };
}

describe("funnel over several modules", () => {
  it("follows the same leads to contacts and to deals won", async () => {
    const test = await sales();
    const result = as(await test.run(funnel), "conversion");
    expect(result.totals).toEqual([4, 2, 1]);
    expect(result.rows.map(({ key, counts }) => [key, ...counts]).sort()).toEqual([
      ["Partner", 3, 2, 1],
      ["Trade Show", 1, 0, 0],
    ]);
    expect(await listed(test, funnel, { row: 1 })).toBe(2);
    expect(await listed(test, funnel, { row: 2, group: "Partner" })).toBe(1);
    expect(await listed(test, funnel, { row: 1, group: "Trade Show" })).toBe(0);
    expect(await listed(test, funnel, { row: 7 })).toBeUndefined();
    const whole = as(await test.run({ ...funnel, grouping: null }), "conversion");
    expect(whole.rows).toEqual([{ key: null, value: null, counts: [4, 2, 1] }]);
    const merged = as(
      await test.run({
        ...funnel,
        categories: [{ name: "All", values: ["Partner", "Trade Show"] }],
      }),
      "conversion",
    );
    expect(merged.rows).toMatchObject([{ key: "category:0", counts: [4, 2, 1] }]);
    expect(await listed(test, { ...funnel, grouping: null }, { row: 0 })).toBe(4);
  });

  it("counts nothing a person may not see", async () => {
    const test = await sales();
    // Without the contact the way ends there.
    test.hide(test.contacts[0] as string);
    expect(as(await test.run(funnel), "conversion").totals).toEqual([4, 1, 0]);
    for (const module of ["Leads", "Contacts", "Deals"]) {
      const canViewModule = (name: string) => name !== module;
      expect(await test.run(funnel, { canViewModule })).toMatchObject({ reason: "forbidden" });
      expect(await listed(test, funnel, { row: 0 }, { canViewModule })).toBeUndefined();
    }
    for (const field of ["Converted_Contact", "Contact_Name", "Stage", "Lead_Source"])
      expect(await test.run(funnel, {}, without(test.service, field))).toMatchObject({
        reason: "restricted",
      });
  });

  it("has a rate only where there is something to divide", () => {
    expect([conversionRate(1, 3), conversionRate(0, 5), conversionRate(0, 0)]).toEqual([
      33.33,
      0,
      null,
    ]);
  });
});

describe("two groupings and joined records", () => {
  it("sets two groupings against each other and lists every cell", async () => {
    const test = setup();
    await test.deal("a", { Lead_Source: "Partner", Amount: 10, Closing_Date: "2026-03-02" });
    await test.deal("b", { Lead_Source: "Partner", Amount: 5, Closing_Date: "2026-04-02" });
    await test.deal("c", { Amount: 1, Closing_Date: "2026-04-30" });
    const map = {
      type: "heatmap",
      measure: sumOfAmount,
      grouping: { field: "Lead_Source", direction: "asc" },
      breakdown: { field: "Closing_Date", direction: "asc", unit: "month" },
    } satisfies Partial<DashboardComponent>;
    for (const type of ["heatmap", "column", "bar"] as const) {
      const result = as(await test.run({ ...map, type }), "cohort");
      expect(result.columns.map(({ key }) => key)).toEqual(["2026-03-01", "2026-04-01"]);
      expect(
        result.rows.map((row) => [row.key, row.amount, ...row.cells.map((c) => c?.amount)]),
      ).toEqual([
        ["Partner", 15, 10, 5],
        [null, 1, undefined, 1],
      ]);
    }
    expect(await listed(test, map, { group: "Partner", breakdown: "2026-04-01" })).toBe(1);
    // Two dates by month stay months here, unlike in a cohort.
    const dates = as(
      await test.run({ ...map, grouping: { ...map.breakdown, field: "Created_Time" } }),
      "cohort",
    );
    expect(dates.columns.every(({ offset }) => offset === undefined)).toBe(true);
  });

  it("compares every row of a table with the period before", async () => {
    const test = setup();
    await test.deal("now", { Amount: 30, Stage: "Closed Won", Closing_Date: "2026-01-02" });
    await test.deal("then", { Amount: 20, Stage: "Closed Won", Closing_Date: "2025-12-31" });
    await test.deal("new", { Amount: 7, Closing_Date: "2026-12-31" });
    const result = await test.ready({
      type: "table",
      measure: sumOfAmount,
      grouping: { field: "Stage", direction: "asc" },
      dateField: "Closing_Date",
      period: "this_year",
      compare: true,
    });
    const before = result.points.map((point, index) => [point.key, result.before?.[index]]);
    expect(before).toEqual([
      ["Qualification", 0],
      ["Closed Won", 20],
    ]);
  });

  it("counts leads by campaign, with those in none as a group of their own", async () => {
    const test = setup();
    const [one, two] = [await test.lead(NOW), await test.lead(NOW)];
    const campaign = await test.writer.create("Campaigns", {
      Campaign_Name: "Spring",
      Type: "Conference",
    });
    const member = await test.writer.create("Campaign_Members", {
      Campaign: link("Campaigns", campaign.id),
      Lead: link("Leads", one),
      Member_Status: "Planned",
    });
    test.show(campaign.id);
    test.show(member.id);
    expect(two).toBeTruthy();
    const component = GALLERY.flatMap(({ components }) => components).find(
      ({ id }) => id === "campaignsByLeads",
    ) as DashboardComponent;
    const result = await test.ready(component);
    expect(result.points.map(({ key, count }) => [key === null, count]).sort()).toEqual([
      [false, 1],
      [true, 1],
    ]);
    expect(
      await test.run(component, { canViewModule: (name) => name !== "Campaign_Members" }),
    ).toMatchObject({ reason: "forbidden" });
  });

  it("says that something is not recorded yet instead of showing zero", async () => {
    const result = await setup().run({ pending: true });
    expect(result).toMatchObject({ state: "unavailable", reason: "notYet" });
  });
});
