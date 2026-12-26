import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { addTestFields, fieldBase } from "../customization/test-fields";
import {
  invoicesRecordServiceContractModule,
  purchaseOrdersRecordServiceContractModule,
  quotesRecordServiceContractModule,
  salesOrdersRecordServiceContractModule,
} from "./contract-suite-module";
import { createFixtureRecordService } from "./fixture";
import { type SubformRow, subformRows } from "./subform";

const context = () => ({
  orgId: randomUUID(),
  orgSlug: "records",
  orgName: "Example organization",
  userId: "editor",
  role: "admin" as const,
});

function twoRows(rows: readonly SubformRow[]): [SubformRow, SubformRow] {
  const [first, second] = rows;
  if (!first || !second || rows.length !== 2) throw new Error("Expected two rows.");
  return [first, second];
}

const documents = [
  [quotesRecordServiceContractModule, "Quoted_Items"],
  [salesOrdersRecordServiceContractModule, "Ordered_Items"],
  [purchaseOrdersRecordServiceContractModule, "Purchase_Items"],
  [invoicesRecordServiceContractModule, "Invoiced_Items"],
] as const;

describe.each(documents)("document %s", (definition, field) => {
  const module = definition.apiName;
  const ctx = context();
  const first = createFixtureRecordService(ctx);
  const second = createFixtureRecordService({ ...ctx, userId: "second-editor" });
  const line = (quantity: number) => ({
    Product_Name: { module: "Products", id: "310000000000000001" },
    List_Price: 100,
    Quantity: quantity,
  });
  async function document() {
    const saved = await first.create(
      module,
      definition.buildMinimalValidInput({ [field]: [line(2), line(3)] }),
    );
    const rows = twoRows(subformRows(saved.fields[field]));
    const seen = { [field]: rows };
    return { id: saved.id, rows, seen };
  }

  it("combines edits to different rows and recomputes exact totals", async () => {
    const { id, rows, seen } = await document();
    const [a, b] = rows;
    await first.update(module, id, { [field]: [{ ...a, Quantity: 5 }, b] }, { seen });
    const result = await second.update(
      module,
      id,
      {
        [field]: [
          { ...a, Net_Total: 1 },
          { ...b, Quantity: 7, Net_Total: 2 },
        ],
      },
      { seen },
    );
    expect(result.fields).toMatchObject({ Sub_Total: 1200, Tax: 0, Grand_Total: 1200 });
    expect(result.fields[field]).toMatchObject([
      { id: a.id, Net_Total: 500 },
      { id: b.id, Net_Total: 700 },
    ]);
  });

  it("keeps a deletion while editing a different row", async () => {
    const { id, rows, seen } = await document();
    const [a, b] = rows;
    await first.update(module, id, { [field]: [b] }, { seen });
    const result = await second.update(
      module,
      id,
      { [field]: [a, { ...b, Quantity: 7 }] },
      { seen },
    );
    expect(result.fields.Grand_Total).toBe(700);
    expect(result.fields[field]).toMatchObject([{ id: b.id, Net_Total: 700 }]);
  });

  it("keeps both added rows in the writer's order followed by the other addition", async () => {
    const { id, rows, seen } = await document();
    await first.update(module, id, { [field]: [...rows, line(5)] }, { seen });
    const result = await second.update(module, id, { [field]: [...rows, line(7)] }, { seen });
    expect(result.fields.Grand_Total).toBe(1700);
    expect(subformRows(result.fields[field]).map((row) => row.Quantity)).toEqual([2, 3, 7, 5]);
  });

  it("refuses different edits to the same row without writing other fields", async () => {
    const { id, rows, seen } = await document();
    const [a, b] = rows;
    await first.update(module, id, { [field]: [{ ...a, Quantity: 5 }, b] }, { seen });
    const current = await first.get(module, id);
    await expect(
      second.update(
        module,
        id,
        {
          [field]: [{ ...a, Quantity: 7 }, b],
          Subject: "Must stay unchanged",
        },
        { seen: { ...seen, Subject: current.fields.Subject ?? null } },
      ),
    ).rejects.toMatchObject({
      code: "record_changed",
      current: { [field]: current.fields[field] },
      modifiedBy: current.fields.Modified_By,
      modifiedTime: current.fields.Modified_Time,
    });
    expect((await first.get(module, id)).fields).toEqual(current.fields);
    expect(current.fields.Grand_Total).toBe(800);
  });

  it.each([true, false])(
    "refuses deletion versus edit from either side (%s)",
    async (deleteFirst) => {
      const { id, rows, seen } = await document();
      const [a, b] = rows;
      const deleted = [b];
      const edited = [{ ...a, Quantity: 5 }, b];
      await first.update(module, id, { [field]: deleteFirst ? deleted : edited }, { seen });
      await expect(
        second.update(module, id, { [field]: deleteFirst ? edited : deleted }, { seen }),
      ).rejects.toMatchObject({ code: "record_changed" });
      expect((await first.get(module, id)).fields.Grand_Total).toBe(deleteFirst ? 300 : 800);
    },
  );
});

it("compares blanks and lookup IDs and permits an idempotent update", async () => {
  const service = createFixtureRecordService(context());
  const account = await service.create("Accounts", { Account_Name: "Example" });
  const reference = { module: "Accounts", id: account.id };
  const contact = await service.create("Contacts", {
    Last_Name: "Example",
    Account_Name: reference,
  });
  await service.update("Accounts", account.id, { Account_Name: "Renamed" });
  await service.update(
    "Contacts",
    contact.id,
    { Account_Name: reference, Phone: "12345" },
    {
      seen: { Account_Name: { ...reference, name: "Example" }, Phone: "" },
    },
  );
  await expect(
    service.update(
      "Contacts",
      contact.id,
      { Phone: "12345" },
      {
        seen: { Phone: null },
      },
    ),
  ).resolves.toMatchObject({ fields: { Phone: "12345" } });
  await expect(
    service.update(
      "Contacts",
      contact.id,
      { Phone: "54321" },
      {
        seen: { Phone: null },
      },
    ),
  ).rejects.toMatchObject({ code: "record_changed", current: { Phone: "12345" } });
  await expect(service.update("Contacts", contact.id, { Phone: "54321" })).resolves.toMatchObject({
    fields: { Phone: "54321" },
  });
});

it("merges custom subform rows by ID and compares their values by field type", async () => {
  const ctx = context();
  await addTestFields(ctx, "Accounts", [
    {
      ...fieldBase,
      massUpdate: false,
      acceptsJsonArray: true,
      apiName: "Work",
      label: "Work",
      dataType: "subform",
      subform: {
        type: "standard",
        maxRows: 5,
        reorder: true,
        columns: [
          { apiName: "Hours", label: "Hours", dataType: "integer" },
          { apiName: "Due", label: "Due", dataType: "datetime" },
          {
            apiName: "Topics",
            label: "Topics",
            dataType: "multiselectpicklist",
            picklist: [
              { storedValue: "A", displayValue: "A" },
              { storedValue: "B", displayValue: "B" },
            ],
          },
        ],
      },
    },
  ]);
  const service = createFixtureRecordService(ctx);
  const record = await service.create("Accounts", {
    Account_Name: "Example",
    Work: [{ Hours: 2, Due: "2026-10-04T12:00:00Z", Topics: ["A", "B"] }, { Hours: 3 }],
  });
  const rows = twoRows(subformRows(record.fields.Work));
  const [a, b] = rows;
  await service.update(
    "Accounts",
    record.id,
    { Work: [{ ...a, Hours: 5 }, b] },
    { seen: { Work: rows } },
  );
  const saved = await service.update(
    "Accounts",
    record.id,
    {
      Work: [
        { ...a, Topics: ["B", "A"], Due: "2026-10-04T15:00:00+03:00" },
        { ...b, Hours: 7 },
      ],
    },
    { seen: { Work: rows } },
  );
  expect(saved.fields.Work).toMatchObject([
    { id: a.id, Hours: 5 },
    { id: b.id, Hours: 7 },
  ]);
});

it("treats the document discount as a single input", async () => {
  const service = createFixtureRecordService(context());
  const { id, fields } = await service.create(
    "Quotes",
    quotesRecordServiceContractModule.buildMinimalValidInput({
      Discount_Percentage: 10,
    }),
  );
  const seen = { Discount: fields.Discount ?? null, Discount_Percentage: 10 };
  const rows = subformRows(fields.Quoted_Items);
  await service.update("Quotes", id, {
    Quoted_Items: rows.map((row) => ({ ...row, Quantity: 5 })),
  });
  await service.update("Quotes", id, { Discount: 0, Discount_Percentage: 20 }, { seen });
  await expect(
    service.update("Quotes", id, { Discount: 1, Discount_Percentage: null }, { seen }),
  ).rejects.toMatchObject({ code: "record_changed", current: { Discount_Percentage: 20 } });
});

it("keeps a restricted product lookup after its row changes position", async () => {
  const ctx = context();
  const system = createFixtureRecordService(ctx);
  const product = await system.create("Products", { Product_Name: "Restricted product" });
  const line = {
    Product_Name: { module: "Products", id: product.id },
    List_Price: 100,
    Quantity: 2,
  };
  const record = await system.create(
    "Quotes",
    quotesRecordServiceContractModule.buildMinimalValidInput({
      Quoted_Items: [line, line],
    }),
  );
  const editor = createFixtureRecordService(ctx, {
    canReadRecord: (module, id) => module !== "Products" || id !== product.id,
  });
  const [first, second] = twoRows(
    subformRows((await editor.get("Quotes", record.id)).fields.Quoted_Items),
  );
  expect(second.Product_Name).toMatchObject({ id: "restricted:1" });
  const raw = twoRows(subformRows(record.fields.Quoted_Items));
  await system.update("Quotes", record.id, { Quoted_Items: [raw[1]] });
  await expect(
    editor.update(
      "Quotes",
      record.id,
      {
        Quoted_Items: [first, { ...second, Quantity: 7 }],
      },
      { seen: { Quoted_Items: [first, second] } },
    ),
  ).resolves.toMatchObject({
    fields: { Grand_Total: 700 },
  });
  expect((await system.get("Quotes", record.id)).fields.Quoted_Items).toMatchObject([
    { id: second.id, Product_Name: { id: product.id }, Quantity: 7 },
  ]);
});
