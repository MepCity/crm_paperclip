import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../access";
import { addTestFields, fieldBase } from "../customization/test-fields";
import { ForbiddenError } from "../errors";
import type { RecordData } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { subformRows } from "../records/subform";
import type { OrgContext } from "../tenancy/types";
import { serializeCsv } from "./csv";
import { createTransferService } from "./service";
import type {
  DependentMapping,
  ImportSettings,
  TransferDependencies,
  TransferModule,
} from "./types";

function setup(options: Partial<TransferDependencies> = {}, context: Partial<OrgContext> = {}) {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "example",
    orgName: "Example",
    userId: "importer",
    role: "admin",
    ...context,
  };
  const records = createFixtureRecordService(ctx);
  const transfer = createTransferService({
    records: (who) => createFixtureRecordService(who),
    authorize: async () => {},
    listActors: async (who) => [{ id: who.userId, name: "Importer" }],
    ...options,
  });
  const preview = (
    module: TransferModule,
    headers: string[],
    rows: string[][],
    dependentField?: string,
  ) =>
    transfer.previewImport(ctx, module, {
      name: dependentField ? `${dependentField}.csv` : "main.csv",
      bytes: new TextEncoder().encode(serializeCsv(headers, rows)),
      charset: "UTF-8",
      ...(dependentField ? { dependentField } : {}),
    });
  const start = async (
    module: TransferModule,
    headers: string[],
    rows: string[][],
    lists: { field: string; headers: string[]; rows: string[][]; mainColumn?: number | null }[],
    overrides: Partial<ImportSettings> = {},
  ) => {
    const main = await preview(module, headers, rows);
    const dependents: DependentMapping[] = [];
    for (const list of lists) {
      const file = await preview(module, list.headers, list.rows, list.field);
      expect(file.parentColumn).toBe(0);
      dependents.push({
        uploadId: file.uploadId,
        parentColumn: 0,
        mainColumn: list.mainColumn === undefined ? 0 : list.mainColumn,
        mapping: file.suggestedMapping,
      });
    }
    const defaults = main.fields
      .filter(
        ({ required, apiName }) =>
          required && !main.suggestedMapping.some(({ field }) => field === apiName),
      )
      .flatMap(({ apiName }) =>
        apiName === "Account_Name" ? [{ field: apiName, value: "500000000000000000" }] : [],
      );
    return () =>
      transfer.runImport(ctx, module, main.uploadId, {
        mode: "add",
        matchField: null,
        ignoreEmptyOnUpdate: true,
        mapping: main.suggestedMapping,
        defaults,
        dependents,
        ...overrides,
      });
  };
  const product = () =>
    records.create("Products", {
      Product_Name: "Widget",
      Product_Code: "W-1",
      Unit_Price: 100,
      Taxable: true,
      Tax: ["Vat", "Sales Tax"],
    });
  const quoteLines = (headers: string[], rows: string[][], mainColumn?: number | null) => [
    {
      field: "Quoted_Items",
      headers: ["Parent ID", ...headers],
      rows,
      ...(mainColumn === undefined ? {} : { mainColumn }),
    },
  ];
  const bySubject = async (module: string, subject: string) => {
    const view = (await records.listViews(module)).find(
      ({ id }) => id === `all-${module.toLowerCase().replaceAll("_", "-")}`,
    );
    const result = await records.list(module, {
      viewId: view?.id ?? "",
      page: 1,
      perPage: 100,
      filters: { field: "Subject", comparator: "equal", value: subject },
    });
    return result.records[0];
  };
  return { ctx, records, transfer, preview, start, product, quoteLines, bySubject };
}

const rowValues = (record: RecordData | undefined, field = "Quoted_Items") =>
  subformRows(record?.fields[field]);

describe("dependent files", () => {
  it.each([
    ["Quotes", "Quoted_Items"],
    ["Sales_Orders", "Ordered_Items"],
    ["Purchase_Orders", "Purchase_Items"],
    ["Invoices", "Invoiced_Items"],
  ] as const)(
    "creates %s with exact totals, file-order lines and ordinary undo",
    async (module, field) => {
      const { ctx, records, transfer, start, product, bySubject } = setup();
      await records.saveTaxes([
        { name: "Vat", percentage: 20 },
        { name: "Sales Tax", percentage: 0 },
      ]);
      const part = await product();
      const book = await records.create("Price_Books", {
        Price_Book_Name: "Standard",
        Active: true,
      });
      const vendor =
        module === "Purchase_Orders"
          ? await records.create("Vendors", { Vendor_Name: "Supplier" })
          : undefined;
      const run = await start(
        module,
        ["Key", "Subject", ...(vendor ? ["Vendor_Name"] : [])],
        [
          ["X", "Import first", ...(vendor ? [vendor.id] : [])],
          ["Y", "Import second", ...(vendor ? [vendor.id] : [])],
        ],
        [
          {
            field,
            headers: [
              "Parent ID",
              "Product Name",
              "Quantity",
              "List Price",
              "Discount",
              "Discount Percentage",
              "Tax",
              "Description",
              "Price Book Name",
            ],
            rows: [
              ["X", part.id, "2", "50", "10", "", "Vat - 20.0 %; Sales Tax", "First"],
              [" Y ", "W-1", "3", "30", "", "%25", "", "Second"],
              ["X", "Widget", "", "", "", "", "", "Third"],
              ["Y", "Widget", "2", "", "", "", "", "Fourth", book.id],
            ],
          },
        ],
      );
      const result = await run();
      expect(result.counts).toEqual({ created: 2, updated: 0, skipped: 0, errors: 0 });
      const first = await bySubject(module, "Import first");
      const second = await bySubject(module, "Import second");
      expect(first?.fields.Grand_Total).toBe(208);
      expect(second?.fields.Grand_Total).toBe(267.5);
      expect(rowValues(first, field)).toMatchObject([
        { Description: "First", Quantity: 2, List_Price: 50, Net_Total: 108 },
        { Description: "Third", Quantity: 1, List_Price: 100, Net_Total: 100 },
      ]);
      expect(rowValues(second, field)).toMatchObject([
        { Description: "Second", Discount_Percentage: 25 },
        { Description: "Fourth", Price_Book_Name: { id: book.id } },
      ]);
      expect((await transfer.getImport(ctx, result.id)).counts).toEqual(result.counts);
      expect((await transfer.undoImport(ctx, result.id)).status).toBe("undone");
      expect(await bySubject(module, "Import first")).toBeUndefined();
      expect(await bySubject(module, "Import second")).toBeUndefined();
    },
  );

  it("brings documents of one source back together after the undo of their import", async () => {
    const { ctx, records, transfer, start, product, bySubject } = setup();
    const part = await product();
    const lines = [
      { Product_Name: { module: "Products", id: part.id }, Quantity: 1, List_Price: 5 },
    ];
    const quote = await records.create("Quotes", {
      Subject: "Agreed",
      Account_Name: { module: "Accounts", id: "500000000000000000" },
      Quoted_Items: lines,
    });
    const run = await start(
      "Sales_Orders",
      ["Key", "Subject", "Quote_Name", "Status"],
      [
        ["X", "First", quote.id, "Created"],
        ["Y", "Second", quote.id, "Approved"],
      ],
      [
        {
          field: "Ordered_Items",
          headers: ["Parent ID", "Product Name"],
          rows: [
            ["X", part.id],
            ["Y", part.id],
          ],
        },
      ],
    );
    const result = await run();
    expect(result.counts).toMatchObject({ created: 2, errors: 0 });
    expect((await bySubject("Sales_Orders", "First"))?.fields.Quote_Name).toMatchObject({
      id: quote.id,
    });
    const demand = async () => (await records.get("Products", part.id)).fields.Qty_in_Demand;
    expect(await demand()).toBe(2);
    await transfer.undoImport(ctx, result.id);
    expect(await demand()).toBe(0);
    const { entries } = await records.recycleBin.list({ module: "Sales_Orders" });
    expect(entries).toHaveLength(2);
    await records.recycleBin.restore(entries.map(({ id }) => id));
    for (const subject of ["First", "Second"])
      expect(await bySubject("Sales_Orders", subject)).toBeDefined();
    expect(await demand()).toBe(2);
  });

  it("supports update by matched record ID and both mode without replacing unlisted lines", async () => {
    const { start, product, quoteLines, bySubject } = setup();
    const part = await product();
    await (
      await start(
        "Quotes",
        ["Subject"],
        [["Original"]],
        quoteLines(
          ["Product Name", "Quantity"],
          [
            ["Original", part.id, "2"],
            ["Original", part.id, "3"],
          ],
        ),
      )
    )();
    const original = await bySubject("Quotes", "Original");
    const [first, second] = rowValues(original);
    const updated = await (
      await start(
        "Quotes",
        ["Subject"],
        [["Original"]],
        quoteLines(
          ["Line ID", "Product Name", "Discount Percentage"],
          [
            [original?.id ?? "", first?.id ?? "", "", "50"],
            [original?.id ?? "", "", part.id, ""],
          ],
          null,
        ),
        { mode: "update", matchField: "Subject" },
      )
    )();
    expect(updated.counts.updated).toBe(1);
    const changed = await bySubject("Quotes", "Original");
    expect(changed?.fields.Grand_Total).toBe(500);
    expect(rowValues(changed)).toMatchObject([
      { id: first?.id, Net_Total: 100 },
      { id: second?.id, Net_Total: 300 },
      { Quantity: 1, Net_Total: 100 },
    ]);
    const both = await (
      await start(
        "Quotes",
        ["Subject"],
        [["Original"], ["New"]],
        quoteLines(
          ["Product Name"],
          [
            ["Original", part.id],
            ["New", part.id],
          ],
        ),
        { mode: "both", matchField: "Subject" },
      )
    )();
    expect(both.counts).toMatchObject({ created: 1, updated: 1, errors: 0 });
    expect(rowValues(await bySubject("Quotes", "Original"))).toHaveLength(4);
    expect(rowValues(await bySubject("Quotes", "New"))).toHaveLength(1);
  });

  it("rejects repeated trimmed parent keys before starting any write", async () => {
    const { ctx, transfer, start, quoteLines, bySubject } = setup();
    const run = await start(
      "Quotes",
      ["Key", "Subject"],
      [
        [" A ", "First"],
        ["A", "Second"],
      ],
      quoteLines(["Product Name"], [["A", "Widget"]]),
    );
    await expect(run()).rejects.toMatchObject({
      code: "duplicate_parent",
      messageValues: { file: "main.csv", first: 2, row: 3 },
    });
    expect(await transfer.listImports(ctx)).toEqual([]);
    expect(await bySubject("Quotes", "First")).toBeUndefined();
  });

  it("reports orphan rows exactly and refuses new documents without a matching group", async () => {
    const { start, quoteLines, product, bySubject } = setup();
    const part = await product();
    const result = await (
      await start(
        "Quotes",
        ["Key", "Subject"],
        [
          ["A", "Good"],
          ["B", "Missing lines"],
        ],
        quoteLines(
          ["Product Name", "Description"],
          [
            [" A ", part.id, "first\nline"],
            ["a", part.id],
            ["", part.id],
          ],
        ),
      )
    )();
    expect(result.counts).toMatchObject({ created: 1, errors: 3 });
    expect(result.rows).toMatchObject([
      { row: 3, code: "parent_not_found", fileName: "Quoted_Items.csv" },
      { row: 4, code: "parent_not_found", fileName: "Quoted_Items.csv" },
      { row: 3, code: "missing_dependent_rows" },
    ]);
    expect(await bySubject("Quotes", "Missing lines")).toBeUndefined();
  });

  it.each([
    ["Absent", "1", "", "not_found", "Product_Name"],
    ["DUP", "1", "", "multiple_matches", "Product_Name"],
    ["Widget", "bogus", "", "invalid_value", "Quantity"],
    ["Widget", "-1", "", "invalid_value", "Quantity"],
    ["Widget", "1", "Unknown Tax", "tax_not_found", "Line_Tax"],
    ["Widget", "1", "Vat - 20.0 %", "tax_rate_mismatch", "Line_Tax"],
  ])(
    "refuses the entire document when a line names %s, quantity %s, tax %s",
    async (name, quantity, tax, code, field) => {
      const { ctx, transfer, records, start, quoteLines, product, bySubject } = setup();
      const part = await product();
      await records.create("Products", { Product_Name: "Duplicate One", Product_Code: "DUP" });
      await records.create("Products", { Product_Name: "Duplicate Two", Product_Code: "DUP" });
      const result = await (
        await start(
          "Quotes",
          ["Subject"],
          [["Bad"], ["Good"]],
          quoteLines(
            ["Product Name", "Quantity", "Tax"],
            [
              ["Bad", part.id, "2"],
              ["Bad", name, quantity, tax],
              ["Good", part.id, "1"],
            ],
          ),
        )
      )();
      expect(result.counts).toMatchObject({ created: 1, errors: 1 });
      expect(result.rows).toMatchObject([
        { row: 3, parentRow: 2, fileName: "Quoted_Items.csv", outcome: "error", code, field },
      ]);
      expect((await transfer.refusedRows(ctx, result.id)).rows).toEqual([
        { row: 2, cells: ["Bad"] },
      ]);
      expect(await bySubject("Quotes", "Bad")).toBeUndefined();
      expect((await bySubject("Quotes", "Good"))?.fields.Grand_Total).toBe(100);
    },
  );

  it("refuses foreign line IDs, repeated IDs, and edits to locked records", async () => {
    const { records, start, quoteLines, product, bySubject } = setup();
    const part = await product();
    await (
      await start(
        "Quotes",
        ["Subject"],
        [["A"], ["B"]],
        quoteLines(
          ["Product Name"],
          [
            ["A", part.id],
            ["B", part.id],
          ],
        ),
      )
    )();
    const a = await bySubject("Quotes", "A");
    const b = await bySubject("Quotes", "B");
    if (!a) throw new Error("Missing quote.");
    const ownId = rowValues(a)[0]?.id ?? "";
    const otherId = rowValues(b)[0]?.id ?? "";
    const update = async (rows: string[][]) =>
      (
        await start(
          "Quotes",
          ["Subject"],
          [["A"]],
          quoteLines(["Line ID", "Quantity", "Product Name"], rows),
          { mode: "update", matchField: "Subject" },
        )
      )();
    expect((await update([["A", otherId, "2", ""]])).rows).toMatchObject([
      { code: "line_id_not_found" },
    ]);
    expect(
      (
        await update([
          ["A", ownId, "2", ""],
          ["A", ownId, "3", ""],
        ])
      ).rows,
    ).toMatchObject([{ code: "duplicate_line_id" }]);
    await records.locking.configure("Quotes", {
      manual: true,
      automatic: false,
      rules: [],
      exemptProfiles: [],
      restrictedActions: ["edit"],
      editableFields: [],
    });
    await records.locking.lock("Quotes", a.id, "Final");
    expect((await update([["A", "", "2", part.id]])).rows).toMatchObject([
      { code: "record_locked" },
    ]);
    expect(rowValues(await bySubject("Quotes", "A"))).toEqual(rowValues(a));
  });

  it("treats a product hidden from the importer as missing", async () => {
    const { ctx, product, start, quoteLines } = setup({
      records: (ctx) =>
        createFixtureRecordService(ctx, {
          access: async () =>
            buildAccessSnapshot({
              orgId: ctx.orgId,
              userId: ctx.userId,
              version: 1,
              profile: { id: "standard", kind: "standard", permissions: standardPermissions() },
              fieldRows: [],
              roles: [{ id: "staff", name: "Staff", parentRoleId: null, shareWithPeers: false }],
              members: [
                { userId: ctx.userId, roleId: "staff", profileId: "standard" },
                { userId: "owner", roleId: "staff", profileId: "standard" },
              ],
              groupMembers: [],
              defaults: [{ module: "Products", level: "private" }],
              rules: [],
            }),
        }),
    });
    const part = await product();
    const admin = createFixtureRecordService({ ...ctx, userId: "owner" });
    await admin.update("Products", part.id, { Owner: "owner" });
    const result = await (
      await start(
        "Quotes",
        ["Subject"],
        [["Private line"]],
        quoteLines(["Product Name"], [["Private line", part.id]]),
      )
    )();
    expect(result.rows).toMatchObject([{ code: "not_found", field: "Product_Name", row: 2 }]);
    expect(result.counts.created).toBe(0);
  });

  it("prevents both preview and execution when the corresponding import action is denied", async () => {
    let mayImport = true;
    const { ctx, transfer, product, start, quoteLines, bySubject } = setup({
      authorize: async () => {
        if (!mayImport) throw new ForbiddenError();
      },
    });
    const item = await product();
    const run = await start(
      "Quotes",
      ["Subject"],
      [["Forbidden"]],
      quoteLines(["Product Name"], [["Forbidden", item.id]]),
    );
    mayImport = false;
    await expect(run()).rejects.toMatchObject({ code: "forbidden" });
    expect(await transfer.listImports(ctx)).toEqual([]);
    expect(await bySubject("Quotes", "Forbidden")).toBeUndefined();
  });

  it("ignores source line IDs on new records", async () => {
    const { product, start, quoteLines, bySubject } = setup();
    const item = await product();
    const job = await (
      await start(
        "Quotes",
        ["Subject"],
        [["New"]],
        quoteLines(["Line ID", "Product Name"], [["New", "external-row", item.id]]),
      )
    )();
    expect(job.counts.created).toBe(1);
    expect(rowValues(await bySubject("Quotes", "New"))[0]?.id).not.toBe("external-row");
  });

  it("imports price book ranges through the same dependent file mapping", async () => {
    const { records, start } = setup();
    const result = await (
      await start(
        "Price_Books",
        ["Price Book Name", "Pricing Model"],
        [["Imported range", "Flat"]],
        [
          {
            field: "Pricing_Details",
            headers: ["Parent ID", "From Range", "To Range", "Discount"],
            rows: [
              ["Imported range", "1", "5", "10"],
              ["Imported range", "6", "20", "20"],
            ],
          },
        ],
      )
    )();
    expect(result.counts.created).toBe(1);
    const view = (await records.listViews("Price_Books"))[0];
    const {
      records: [book],
    } = await records.list("Price_Books", {
      viewId: view?.id ?? "",
      page: 1,
      perPage: 100,
      filters: { field: "Price_Book_Name", comparator: "equal", value: "Imported range" },
    });
    expect(rowValues(book, "Pricing_Details")).toMatchObject([
      { From_Range: 1, To_Range: 5, Discount: 10 },
      { From_Range: 6, To_Range: 20, Discount: 20 },
    ]);
  });

  it("binds previews to the module, caller and organization", async () => {
    const { ctx, preview, transfer } = setup();
    const main = await preview("Quotes", ["Subject"], [["Scoped"]]);
    const lines = await preview(
      "Quotes",
      ["Parent ID", "Product Name"],
      [["Scoped", "Widget"]],
      "Quoted_Items",
    );
    const mapping = {
      mode: "add",
      ignoreEmptyOnUpdate: false,
      defaults: [],
      mapping: main.suggestedMapping,
    } as const;
    const settings: ImportSettings = {
      ...mapping,
      defaults: [],
      dependents: [
        {
          uploadId: lines.uploadId,
          parentColumn: 0,
          mainColumn: 0,
          mapping: lines.suggestedMapping,
        },
      ],
    };
    await expect(
      transfer.runImport({ ...ctx, orgId: randomUUID() }, "Quotes", main.uploadId, settings),
    ).rejects.toMatchObject({ code: "upload_expired" });
    await expect(
      transfer.runImport({ ...ctx, userId: "other" }, "Quotes", main.uploadId, settings),
    ).rejects.toMatchObject({ code: "upload_expired" });
    await expect(transfer.runImport(ctx, "Quotes", lines.uploadId, settings)).rejects.toMatchObject(
      { code: "upload_expired" },
    );
  });

  it("imports two own subform files and calculates formula cells", async () => {
    const { ctx, records, start } = setup();
    await addTestFields(
      ctx,
      "Accounts",
      ["Work", "Travel"].map((name) => ({
        ...fieldBase,
        apiName: name,
        label: name,
        dataType: "subform",
        massUpdate: false,
        acceptsJsonArray: true,
        subform: {
          type: "standard",
          reorder: true,
          maxRows: 10,
          columns: [
            { apiName: "Hours", label: "Hours", dataType: "integer", required: true },
            {
              apiName: "Total",
              label: "Total",
              dataType: "currency",
              formula: { expression: `\${Hours} * 2`, blank: "empty" },
            },
          ],
        },
      })),
    );
    const result = await (
      await start(
        "Accounts",
        ["Account Name"],
        [["Own lists"]],
        [
          {
            field: "Work",
            headers: ["Parent ID", "Hours", "Total"],
            rows: [
              ["Own lists", "5", "100"],
              ["Own lists", "7", "0"],
            ],
          },
          { field: "Travel", headers: ["Parent ID", "Hours"], rows: [["Own lists", "3"]] },
        ],
      )
    )();
    expect(result.counts.created).toBe(1);
    const {
      records: [found],
    } = await records.list("Accounts", {
      page: 1,
      perPage: 100,
      viewId: "all-accounts",
      filters: { field: "Account_Name", comparator: "equal", value: "Own lists" },
    });
    expect(rowValues(found, "Work")).toMatchObject([
      { Hours: 5, Total: 10 },
      { Hours: 7, Total: 14 },
    ]);
    expect(rowValues(found, "Travel")).toMatchObject([{ Hours: 3, Total: 6 }]);
  });
});

describe("file tax rates", () => {
  it.each([
    [0, "", false],
    [0, " - 0.0 %", false],
    [0, " - 20.0 %", true],
    [20, "", false],
    [20, " - 20.0 %", false],
    [20, " - 0.0 %", true],
  ] as const)("compares rate against %s%% for 'Vat%s'", async (rate, suffix, mismatch) => {
    const { records, start, quoteLines, bySubject } = setup();
    await records.saveTaxes([
      { name: "Vat", percentage: rate },
      { name: "Sales Tax", percentage: 0 },
    ]);
    const value = `Vat${suffix}`;
    const products = await (
      await start("Products", ["Product Name", "Tax"], [["Parts", value]], [])
    )();
    const warning = {
      outcome: "warning",
      code: "tax_rate_mismatch",
      systemRate: rate,
      value,
      row: 2,
    };
    expect(products.rows).toEqual(mismatch ? [{ ...warning, field: "Tax" }] : []);
    const {
      records: [part],
    } = await records.list("Products", {
      viewId: "all-products",
      page: 1,
      perPage: 100,
      filters: { field: "Product_Name", comparator: "equal", value: "Parts" },
    });
    if (!part) throw new Error("Missing product.");
    expect(part.fields.Tax ?? []).toEqual(mismatch ? [] : ["Vat"]);
    await records.update("Products", part.id, { Unit_Price: 100, Taxable: true, Tax: ["Vat"] });
    const quote = await (
      await start(
        "Quotes",
        ["Subject"],
        [["Taxed"]],
        quoteLines(["Product Name", "Tax"], [["Taxed", part.id, value]]),
      )
    )();
    expect(quote.counts.created).toBe(mismatch ? 0 : 1);
    if (mismatch)
      expect(quote.rows).toMatchObject([{ ...warning, outcome: "error", field: "Line_Tax" }]);
    else expect((await bySubject("Quotes", "Taxed"))?.fields.Grand_Total).toBe(100 + rate);
  });

  it("refreshes an explicitly mapped tax on an edited line and keeps historical rates on other lines", async () => {
    const { start, product, quoteLines, bySubject, records } = setup();
    const part = await product();
    await (
      await start(
        "Quotes",
        ["Subject"],
        [["Historical"]],
        quoteLines(
          ["Product Name", "Tax"],
          [
            ["Historical", part.id, "Vat - 0.0 %"],
            ["Historical", part.id, "Vat - 0.0 %"],
          ],
        ),
      )
    )();
    const stored = await bySubject("Quotes", "Historical");
    await records.saveTaxes([
      { name: "Vat", percentage: 20 },
      { name: "Sales Tax", percentage: 0 },
    ]);
    const changed = await (
      await start(
        "Quotes",
        ["Subject"],
        [["Historical"]],
        quoteLines(
          ["Line ID", "Tax"],
          [["Historical", rowValues(stored)[0]?.id ?? "", "Vat - 20.0 %"]],
        ),
        { mode: "update", matchField: "Subject" },
      )
    )();
    expect(changed.counts.updated).toBe(1);
    const updated = await bySubject("Quotes", "Historical");
    expect(updated?.fields.Grand_Total).toBe(220);
    expect(rowValues(updated)).toMatchObject([
      { Line_Tax: [{ name: "Vat", percentage: 20 }] },
      { Line_Tax: [{ name: "Vat", percentage: 0 }] },
    ]);
  });

  it("keeps a product tax on update when the file asserts a different rate", async () => {
    const { start, product, records } = setup();
    const part = await product();
    const job = await (
      await start("Products", ["Record ID", "Tax"], [[part.id, "Vat - 20.0 %"]], [], {
        mode: "update",
        matchField: "id",
      })
    )();
    expect(job.counts).toMatchObject({ updated: 1, warnings: 1 });
    expect(job.rows).toMatchObject([
      { code: "tax_rate_mismatch", value: "Vat - 20.0 %", systemRate: 0 },
    ]);
    expect((await records.get("Products", part.id)).fields.Tax).toEqual(["Vat", "Sales Tax"]);
  });

  it("reports the file value for a tax unknown to the organization", async () => {
    const { start } = setup();
    const job = await (
      await start("Products", ["Product Name", "Tax"], [["Part", "Absent - 15.0 %"]], [])
    )();
    expect(job.counts).toMatchObject({ created: 1, warnings: 1, errors: 0 });
    expect(job.rows).toMatchObject([{ code: "tax_not_found", value: "Absent - 15.0 %" }]);
  });
});

it.each(["Leads", "Contacts"] as const)(
  "recognizes the former stored Campaigns value on %s",
  async (module) => {
    const { records, start } = setup();
    const job = await (
      await start(
        module,
        ["Last Name", "Company", "Unsubscribed_Mode"],
        [["Imported", "Example", "Legacy Campaigns"]],
        [],
      )
    )();
    expect(job.counts).toMatchObject({ created: 1, errors: 0 });
    expect(job.rows).toEqual([]);
    const view = (await records.listViews(module))[0];
    const found = await records.list(module, {
      viewId: view?.id ?? "",
      page: 1,
      perPage: 100,
      filters: { field: "Last_Name", comparator: "equal", value: "Imported" },
    });
    expect(found.records[0]?.fields.Unsubscribed_Mode).toBe("Campaigns");
  },
);
