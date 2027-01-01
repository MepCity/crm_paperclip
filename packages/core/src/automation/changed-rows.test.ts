import { expect, it } from "vitest";
import {
  addTestFields,
  fieldBase,
  fieldOptions,
  type NewField,
} from "../customization/test-fields";
import type { FieldDefinition, FieldValue, RecordInput } from "../records/contract";
import { createFixtureRecordHistoryService, createFixtureRecordService } from "../records/fixture";
import type { SubformRow } from "../records/subform";
import type { RecordWriteEvent } from "../records/write-observer";
import type { OrgContext } from "../tenancy/types";
import { changedFields, wouldChange } from "./records";

const column = (apiName: string, dataType: string, more = {}) => ({
  ...{ apiName, label: apiName, dataType },
  ...more,
});
const list = (apiName: string, subform: object): NewField =>
  ({
    ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true },
    ...{ apiName, label: apiName, dataType: "subform", subform },
  }) as NewField;

let organizations = 0;
async function setup() {
  const ctx: OrgContext = {
    ...{ orgId: `changed-rows-${++organizations}`, orgSlug: "rows", orgName: "Rows" },
    ...{ userId: "user-1", role: "admin" },
  };
  const events: RecordWriteEvent[] = [];
  const records = createFixtureRecordService(ctx, {
    system: true,
    writeObserver: {
      assertEditable: async () => {},
      afterWrite: async (event) => void events.push(event),
    },
  });
  /** What one edit changed. */
  const edit = async (module: string, id: string, input: RecordInput) => {
    events.length = 0;
    await records.update(module, id, input);
    expect(events).toHaveLength(1);
    const [event] = events;
    const { fields } = await records.getModule(module);
    return [...changedFields(fields, event?.previous?.fields ?? {}, event?.record.fields ?? {})];
  };
  const rowsOf = async (module: string, id: string, field: string) =>
    (await records.get(module, id)).fields[field] as unknown as SubformRow[];
  return { ctx, records, edit, rowsOf, events };
}

it.each([
  ["Quotes", "Quoted_Items", "Account_Name"],
  ["Sales_Orders", "Ordered_Items", "Account_Name"],
  ["Purchase_Orders", "Purchase_Items", "Vendor_Name"],
  ["Invoices", "Invoiced_Items", "Account_Name"],
] as const)("counts a change of the product lines of %s", async (module, field, party) => {
  const { records, edit, rowsOf } = await setup();
  const made = async (of: string, values: RecordInput) => ({
    module: of,
    id: (await records.create(of, values)).id,
  });
  const product = await made("Products", { Product_Name: "One", Unit_Price: 100 });
  const other = await made("Products", { Product_Name: "Two", Unit_Price: 100 });
  const line = { Product_Name: product, Quantity: 1, List_Price: 100, Description: "First" };
  const { id } = await records.create(module, {
    Subject: "Document",
    [party]: await (party === "Vendor_Name"
      ? made("Vendors", { Vendor_Name: "Shop" })
      : made("Accounts", { Account_Name: "Co" })),
    [field]: [line],
  });
  const change = async (next: (rows: SubformRow[]) => unknown[]) =>
    edit(module, id, { [field]: next(await rowsOf(module, id, field)) as FieldValue });
  const first = (values: object) => (rows: SubformRow[]) => [{ ...rows[0], ...values }];

  expect(await change((rows) => rows)).toEqual([]);
  // The same lines sent anew, without the ids and totals they were given.
  expect(await change(() => [line])).toEqual([]);
  expect(await change(first({ Description: "Second" }))).toEqual([field]);
  expect(await change(first({ Product_Name: other }))).toEqual([field]);
  expect(await change(first({ Quantity: 2, List_Price: 50 }))).toEqual([field]);
  expect(
    await change((rows) => [
      { ...rows[0], Quantity: 1 },
      { ...line, List_Price: 50 },
    ]),
  ).toEqual([field]);
  // Another order alone is no change of what the lines say.
  expect(await change((rows) => [...rows].reverse())).toEqual([]);
  expect(await change((rows) => rows)).toEqual([]);
  expect(await edit(module, id, { Subject: "Document" })).toEqual([]);
  expect(await edit(module, id, { Subject: "Other" })).toEqual(["Subject"]);
  expect([...(await change(first({ Quantity: 7 })))].sort()).toEqual(
    ["Grand_Total", "Sub_Total", field].sort(),
  );
});

it("counts a change of the rows of an own subform, but not of what they work out", async () => {
  const { ctx, records, edit, rowsOf } = await setup();
  const old = (await records.create("Leads", { Last_Name: "Old", Company: "Acme" })).id;
  await addTestFields(ctx, "Leads", [
    list("Lines", {
      ...{ type: "standard", maxRows: 5, reorder: true },
      columns: [
        column("Text", "text"),
        column("Done", "boolean"),
        column("Hours", "double", { decimalPlaces: 2 }),
        column("Double", "double", {
          ...{ decimalPlaces: 2, formula: { expression: `\${Hours} * 2`, blank: "zero" } },
        }),
      ],
    }),
    list("Plan", {
      ...{ type: "fixed", maxRows: 2, reorder: false },
      columns: [
        column("Part", "picklist", { given: true, picklist: fieldOptions("A", "B") }),
        column("Target", "text"),
      ],
      rows: [
        { id: "r1", values: { Part: "A" } },
        { id: "r2", values: { Part: "B" } },
      ],
    }),
  ]);
  expect(await edit("Leads", old, { Company: "Acme" })).toEqual([]);
  expect(await edit("Leads", old, { Lines: [] })).toEqual([]);
  expect(await edit("Leads", old, { Lines: [{ Text: "A", Hours: 1 }] })).toEqual(["Lines"]);
  const change = async (next: (rows: SubformRow[]) => unknown[]) =>
    edit("Leads", old, { Lines: next(await rowsOf("Leads", old, "Lines")) as FieldValue });
  expect(await change((rows) => rows)).toEqual([]);
  expect(await change(() => [{ Text: "A", Done: false, Hours: 1, Double: 9 }])).toEqual([]);
  expect(await change((rows) => [{ ...rows[0], Done: true }])).toEqual(["Lines"]);
  expect(await change((rows) => [...rows, { Text: "B" }])).toEqual(["Lines"]);
  expect(await change((rows) => [...rows].reverse())).toEqual([]);
  expect(await change((rows) => rows.slice(1))).toEqual(["Lines"]);
  expect(await change(() => [])).toEqual(["Lines"]);
  // A fixed row is another one than the next with the same content.
  expect(await edit("Leads", old, { Plan: [{ id: "r1", Target: "x" }] })).toEqual(["Plan"]);
  expect(await edit("Leads", old, { Plan: [{ id: "r2", Target: "x" }] })).toEqual(["Plan"]);
});

it("does not count the rows a fixed subform shows before anybody filled it in", async () => {
  const { ctx, records, edit } = await setup();
  const { id } = await records.create("Leads", { Last_Name: "Old", Company: "Acme" });
  await addTestFields(ctx, "Leads", [
    list("Plan", {
      ...{ type: "fixed", maxRows: 2, reorder: false },
      columns: [
        column("Part", "picklist", { given: true, picklist: fieldOptions("A", "B") }),
        column("Target", "text"),
      ],
      rows: [
        { id: "r1", values: { Part: "A" } },
        { id: "r2", values: { Part: "B" } },
      ],
    }),
  ]);
  const made = (await records.create("Leads", { Last_Name: "New", Company: "Acme" })).id;
  for (const lead of [id, made]) {
    expect(await edit("Leads", lead, { Company: "Acme" })).toEqual([]);
    expect(await edit("Leads", lead, { Plan: [{ id: "r1", Target: "x" }] })).toEqual(["Plan"]);
  }
});

it("reads a row with a column named like a part of a link as a row", async () => {
  const { ctx, records, edit, rowsOf } = await setup();
  await addTestFields(ctx, "Leads", [
    list("Lines", {
      ...{ type: "standard", maxRows: 5, reorder: true },
      columns: [column("module", "text"), column("Hours", "double", { decimalPlaces: 2 })],
    }),
  ]);
  const { id } = await records.create("Leads", {
    ...{ Last_Name: "Old", Company: "Acme" },
    Lines: [{ module: "A", Hours: 2 }] as unknown as FieldValue,
  });
  const before = await records.get("Leads", id);
  const [row] = await rowsOf("Leads", id, "Lines");
  const Lines = [{ ...row, Hours: 5 }] as FieldValue;
  expect(wouldChange(before, { Lines })).toBe(true);
  expect(wouldChange(before, { Lines: [row] as FieldValue })).toBe(false);
  expect(await edit("Leads", id, { Lines })).toEqual(["Lines"]);
  const { events } = await createFixtureRecordHistoryService(ctx).list("Leads", id, {
    perPage: 10,
  });
  expect(events.flatMap(({ changes }) => changes)).toContainEqual(
    expect.objectContaining({ apiName: "Lines" }),
  );
});

it("does not count a link to a deleted record that an edit left alone", async () => {
  const { ctx, records, edit } = await setup();
  const lookup = { lookup: { module: "Products" } };
  await addTestFields(ctx, "Leads", [
    list("Lines", {
      ...{ type: "standard", maxRows: 5, reorder: true },
      columns: [column("Text", "text"), column("Product", "lookup", lookup)],
    }),
    { ...fieldBase, apiName: "Best", label: "Best", dataType: "lookup", ...lookup } as NewField,
  ]);
  const { id } = await records.create("Products", { Product_Name: "Gone" });
  const Product = { module: "Products", id };
  const lead = await records.create("Leads", {
    ...{ Last_Name: "Old", Company: "Acme", Best: Product },
    Lines: [{ Text: "A", Product }] as unknown as FieldValue,
  });
  await records.delete("Products", [id]);
  expect(await edit("Leads", lead.id, { Company: "Acme" })).toEqual([]);
  expect(await edit("Leads", lead.id, { Company: "Other" })).toEqual(["Company"]);
});

it("counts a link that a merge takes away with the record it names", async () => {
  const { records, events } = await setup();
  const parent = await records.create("Accounts", { Account_Name: "B" });
  const { id } = await records.create("Accounts", {
    Account_Name: "A",
    Parent_Account: { module: "Accounts", id: parent.id },
  });
  events.length = 0;
  await records.merge("Accounts", { masterId: id, duplicateIds: [parent.id], values: {} });
  const event = events.find(({ record }) => record.id === id);
  const { fields } = await records.getModule("Accounts");
  const changed = changedFields(fields, event?.previous?.fields ?? {}, event?.record.fields ?? {});
  expect([...changed]).toContain("Parent_Account");
});

it("leaves rows nobody enters in the record out", () => {
  const team = {
    ...{ ...fieldBase, apiName: "Deal_Team", label: "Deal Team", dataType: "subform" },
    ...{ readOnly: true, custom: false },
    subform: { type: "standard", maxRows: 5, reorder: false, columns: [column("Role", "text")] },
  } as unknown as FieldDefinition;
  expect(
    changedFields([team], { Deal_Team: [{ Role: "a" }] }, { Deal_Team: [{ Role: "b" }] }).size,
  ).toBe(0);
});
