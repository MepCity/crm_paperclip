import { expect, it } from "vitest";
import { systemFiltersOf, withSystemRows } from "./system-filter-rows";

const COMMON = "Untouched Records, Touched Records, Record Action, Locked, Related Records Action";
it.each([
  ["Leads", `Activities, Campaigns, Cadences, Latest Email Status, ${COMMON}`],
  ["Contacts", `Activities, Campaigns, Cadences, Latest Email Status, ${COMMON}`],
  ["Accounts", `Cadences, ${COMMON}`],
  ["Deals", `Activities, Cadences, Latest Email Status, ${COMMON}`],
  ["Campaigns", COMMON.replace(" Locked,", "")],
  ["Tasks", COMMON],
  ["Events", COMMON.replace(" Locked,", "")],
  ["Calls", COMMON.replace(" Locked,", "")],
  ["Products", COMMON],
  ["Quotes", `Cadences, ${COMMON}`],
  ["Sales_Orders", COMMON],
  ["Purchase_Orders", COMMON],
  ["Invoices", COMMON],
  ["Vendors", `Cadences, Latest Email Status, ${COMMON}`],
  ["Price_Books", COMMON],
  ["Cases", `Latest Email Status, ${COMMON}`],
  ["Solutions", COMMON],
  ["Services__s", COMMON],
  ["CustomModule2", `Activities, Cadences, Latest Email Status, ${COMMON}`],
])("%s offers the system filters of the reference", (module, rows) => {
  expect(systemFiltersOf(module).join(", ")).toBe(rows);
});

it("keeps the ids saved filters use, adds missing rows and closes what cannot be answered", () => {
  const editor = { systemEditor: "touched" } as const;
  const [system, fields] = withSystemRows("Vendors", [
    {
      id: "system",
      label: "",
      items: [
        { id: "system-3", label: "Touched Records", ...editor },
        { id: "system-9", label: "Campaigns", systemEditor: "campaigns" },
      ],
    },
    { id: "fields", label: "", items: [{ id: "Email", label: "Email" }] },
  ]);
  const row = (label: string) => system?.items.find((item) => item.label === label);
  expect(row("Touched Records")?.id).toBe("system-3");
  expect(row("Campaigns")).toBeUndefined();
  expect(row("Locked")?.systemEditor).toBe("locked");
  expect(row("Cadences")).toMatchObject({ id: "system-cadences", laterModule: "M10" });
  expect(fields?.items).toHaveLength(1);
});
