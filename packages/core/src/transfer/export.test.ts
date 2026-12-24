import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppError, ValidationError } from "../errors";
import type { FieldDefinition, FieldValue } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { neutralizeCell, parseCsv, serializeCsv } from "./csv";
import { exportFields, exportRecords as exportFile, exportScope } from "./export";
import type { ExportRequest, TransferLimits } from "./types";

const limits: TransferLimits = {
  fileBytes: 100_000,
  columns: 500,
  importRows: 5000,
  exportRows: 5000,
  exportBytes: 1_000_000,
  selectedIds: 500,
  unpackedBytes: 1_000_000,
  characters: 1_000_000,
  partMs: 1_000,
  sharedPartMs: 250,
};
const request: ExportRequest = { module: "Accounts", fields: "all" };
const bytes = (body: string) => new TextEncoder().encode(body).byteLength;
const parse = (body: string) =>
  parseCsv(new TextEncoder().encode(body), {
    charset: "UTF-8",
    maxColumns: limits.columns,
    maxRows: limits.exportRows,
  });

/** The export with its file read back as text. */
async function exportRecords(...input: Parameters<typeof exportFile>) {
  const { file, ...rest } = await exportFile(...input);
  return { ...rest, body: await new Response(file.stream()).text() };
}

async function setup() {
  const orgId = randomUUID();
  const records = createFixtureRecordService({
    orgId,
    orgSlug: "export-test",
    orgName: "Example",
    userId: "example-user",
    role: "admin",
  });
  const metadata = await records.getModule("Accounts");
  const fields = exportFields(metadata.fields, {
    ...request,
    fields: { include: ["Account_Name"] },
  });
  const field = fields[0];
  if (!field) throw new Error("Account name metadata is required.");
  const view = (await records.listViews("Accounts")).find(
    (candidate) => candidate.name === "All Accounts",
  );
  if (!view) throw new Error("All Accounts fixture view is required.");
  const record = await records.create("Accounts", { Account_Name: "Export Example" });
  return { orgId, records, metadata, fields, field, record, view };
}

afterEach(() => vi.restoreAllMocks());

describe("exportFields", () => {
  it("keeps metadata order for all visible fields and omits the identifier", async () => {
    const { metadata } = await setup();
    const fields = exportFields(metadata.fields, request);
    expect(fields.length).toBeGreaterThan(1);
    expect(fields).toEqual(
      metadata.fields.filter((field) => field.apiName !== "id" && field.views.view),
    );
    expect(fields.some((field) => field.apiName === "id" || !field.views.view)).toBe(false);
  });

  it.each([{ include: ["Description", "id", "Account_Name"] }, { exclude: ["id", "Description"] }])(
    "selects fields in metadata order for %j",
    async (selection) => {
      const { metadata } = await setup();
      const allowed = metadata.fields.filter((field) => field.apiName !== "id" && field.views.view);
      const expected = allowed.filter((field) =>
        selection.include
          ? selection.include.includes(field.apiName)
          : !selection.exclude.includes(field.apiName),
      );
      expect(exportFields(metadata.fields, { ...request, fields: selection })).toEqual(expected);
      expect(expected.length).toBeGreaterThan(0);
    },
  );

  it("accepts an identifier-only inclusion without returning a metadata column", async () => {
    const { metadata } = await setup();
    expect(exportFields(metadata.fields, { ...request, fields: { include: ["id"] } })).toEqual([]);
  });

  it.each(["include", "exclude"] as const)(
    "rejects unknown and hidden names in %s with field_not_allowed",
    async (mode) => {
      const { metadata, field } = await setup();
      const hidden: FieldDefinition = {
        ...field,
        apiName: "Hidden_Field",
        views: { ...field.views, view: false },
      };
      const definitions = [...metadata.fields, hidden];
      expect(exportFields(definitions, request)).not.toContainEqual(hidden);
      for (const name of ["Unknown_Field", hidden.apiName]) {
        const selection = mode === "include" ? { include: [name] } : { exclude: [name] };
        const run = () => exportFields(definitions, { ...request, fields: selection });
        expect(run).toThrow(AppError);
        expect(run).toThrow(expect.objectContaining({ code: "field_not_allowed" }));
      }
    },
  );
});

describe("exportRecords", () => {
  it("reads a long view once and writes every row in its order", async () => {
    const { orgId, records, fields } = await setup();
    await records.atomically(async () => {
      for (let index = 0; index < 230; index++)
        await records.create("Accounts", { Account_Name: `Long ${index}` });
    });
    const view = (await records.listViews("Accounts"))[0];
    if (!view) throw new Error("A view is required.");
    const expected: string[] = [];
    for (let page = 1; ; page++) {
      const result = await records.list("Accounts", { viewId: view.id, page, perPage: 100 });
      expected.push(...result.records.map((record) => record.id));
      if (!result.moreRecords) break;
    }
    // Another service, as another request has it.
    const fresh = createFixtureRecordService({
      orgId,
      orgSlug: "export-test",
      orgName: "Example",
      userId: "example-user",
      role: "admin",
    });
    const [id = ""] = expected;
    const walked = vi.spyOn(Map.prototype, "values");
    const { body, rowCount } = await exportRecords(
      fresh,
      { ...request, viewId: view.id },
      fields,
      limits,
    );
    const reads = walked.mock.contexts.filter((map) => (map as Map<unknown, unknown>).has(id));
    walked.mockRestore();
    expect(reads).toHaveLength(1);
    expect(rowCount).toBe(expected.length);
    expect(parse(body).rows.map((row) => row[0])).toEqual(expected);
  });

  it("keeps the rows of the moment it began", async () => {
    const { records } = await setup();
    await records.atomically(async () => {
      for (let index = 0; index < 300; index++)
        await records.create("Accounts", { Account_Name: `Fixed ${index}` });
    });
    const view = (await records.listViews("Accounts"))[0];
    if (!view) throw new Error("A view is required.");
    const rows = await records.openView("Accounts", { viewId: view.id });
    const seen: string[] = [];
    for await (const row of rows) {
      if (!seen.length) {
        const list = await records.list("Accounts", { viewId: view.id, page: 2, perPage: 100 });
        await records.delete("Accounts", [list.records[0]?.id ?? ""]);
        await records.create("Accounts", { Account_Name: "Arrived later" });
      }
      seen.push(row.id);
    }
    expect(new Set(seen).size).toBe(rows.total);
    expect(rows.total).toBe(await records.count("Accounts", { viewId: view.id }));
  });

  it("lets other work of the process in between the rows", async () => {
    const { records, view } = await setup();
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => {
      clock += 100;
      return clock;
    });
    const waiting = new Promise<number>((resolve) => {
      setTimeout(() => resolve(seen), 0);
    });
    let seen = 0;
    const rows = await records.openView("Accounts", { viewId: view.id });
    for await (const _ of rows) seen++;
    expect(await waiting).toBeLessThan(rows.total);
  });

  it("rejects simultaneous selected IDs and view scope before reading records", async () => {
    const { records, fields, record } = await setup();
    const get = vi.spyOn(records, "get");
    const getView = vi.spyOn(records, "getView");
    const result = exportRecords(
      records,
      { ...request, ids: [record.id], viewId: "conflicting-view" },
      fields,
      limits,
    );
    await expect(result).rejects.toBeInstanceOf(ValidationError);
    await expect(result).rejects.toMatchObject({
      code: "validation",
      fieldErrors: { scope: [expect.any(String)] },
    });
    expect(get).not.toHaveBeenCalled();
    expect(getView).not.toHaveBeenCalled();
  });

  it("rejects IDs above the selection budget, including duplicate IDs", async () => {
    const { records, fields, record } = await setup();
    const get = vi.spyOn(records, "get");
    await expect(
      exportRecords(records, { ...request, ids: [record.id, record.id] }, fields, {
        ...limits,
        selectedIds: 1,
      }),
    ).rejects.toMatchObject({ code: "export_too_large" });
    expect(get).not.toHaveBeenCalled();
  });

  it.each(["=Formula", "+Formula", "-Formula", "@Formula", "\tFormula"])(
    "puts Record Id before field labels and neutralizes the label %j",
    async (label) => {
      const { records, field, record } = await setup();
      const definitions = [
        { ...field, label },
        { ...field, label: "Plain label" },
      ];
      const result = await exportRecords(
        records,
        { ...request, ids: [record.id] },
        definitions,
        limits,
      );
      expect(result.body.split("\r\n")[0]).toBe(
        serializeCsv(["Record Id", neutralizeCell(label), "Plain label"], []).trimEnd(),
      );
      expect(parse(result.body).headers).toEqual([
        "Record Id",
        neutralizeCell(label),
        "Plain label",
      ]);
    },
  );

  it("serializes empty, lookup, JSON, numeric and boolean values", async () => {
    const { records, field, record } = await setup();
    const object = { note: 'comma, quote" and\nnewline', nested: { active: true } };
    const values: Record<string, FieldValue> = {
      Null: null,
      Lookup: { id: "example-parent", module: "Accounts", name: "Ignored display name" },
      Object: object,
      Array: ["example", 2],
      Zero: 0,
      Negative: -20,
      Decimal: 1.5,
      True: true,
      False: false,
    };
    // Opaque JSON is not an Accounts input; isolate serialization at the read boundary.
    vi.spyOn(records, "get").mockResolvedValue({ ...record, fields: values });
    const definitions = [...Object.keys(values), "Missing"].map((apiName) => ({
      ...field,
      apiName,
      label: apiName,
    }));
    const result = await exportRecords(
      records,
      { ...request, ids: [record.id] },
      definitions,
      limits,
    );
    expect(parse(result.body).rows).toEqual([
      [
        record.id,
        "",
        "example-parent",
        JSON.stringify(object),
        JSON.stringify(values.Array),
        "0",
        "-20",
        "1.5",
        "true",
        "false",
        "",
      ],
    ]);
  });

  it("counts unique selected records and accepts the exact row and ID budgets", async () => {
    const { records, fields, record } = await setup();
    const second = await records.create("Accounts", { Account_Name: "Second Example" });
    const result = await exportRecords(
      records,
      { ...request, ids: [record.id, second.id, record.id] },
      fields,
      { ...limits, selectedIds: 3, exportRows: 2 },
    );
    expect(result).toMatchObject({ rowCount: 2 });
    expect(parse(result.body).rows.map((row) => row[0])).toEqual([record.id, second.id]);
    expect(
      await exportScope(
        records,
        { module: "Accounts", ids: [record.id, second.id, record.id] },
        await records.getModule("Accounts"),
      ),
    ).toEqual({ kind: "selected", count: 2 });
  });

  it.each(["selected", "view", "all"] as const)(
    "enforces the row budget for %s scope",
    async (scope) => {
      const { records, fields, record, view } = await setup();
      const scoped = {
        ...request,
        ...(scope === "selected"
          ? { ids: [record.id] }
          : scope === "view"
            ? { viewId: view.id }
            : {}),
      };
      await expect(
        exportRecords(records, scoped, fields, { ...limits, exportRows: 0 }),
      ).rejects.toMatchObject({ code: "export_too_large" });
    },
  );

  it.each(["view", "all"] as const)(
    "returns the matching scope and all rows across pages for %s",
    async (scope) => {
      const { records, fields, view } = await setup();
      const metadata = await records.getModule("Accounts");
      expect(
        await exportScope(
          records,
          { module: "Accounts", ...(scope === "view" ? { viewId: view.id } : {}) },
          metadata,
        ),
      ).toEqual({
        kind: "view",
        id: view.id,
        name: "All Accounts",
        systemDefined: true,
        plural: "Accounts",
      });
      const count = await records.count("Accounts", { viewId: view.id });
      expect(count).toBeGreaterThan(100);
      const result = await exportRecords(
        records,
        { ...request, ...(scope === "view" ? { viewId: view.id } : {}) },
        fields,
        { ...limits, exportRows: count },
      );
      expect(result).toMatchObject({ rowCount: count });
      expect(parse(result.body).rows).toHaveLength(count);
      expect(new Set(parse(result.body).rows.map((row) => row[0])).size).toBe(count);
      await expect(
        exportRecords(
          records,
          { ...request, ...(scope === "view" ? { viewId: view.id } : {}) },
          fields,
          { ...limits, exportRows: count - 1 },
        ),
      ).rejects.toMatchObject({ code: "export_too_large" });
    },
  );

  it("uses the requested filtered view rather than the all-records view", async () => {
    const { records, fields, record } = await setup();
    const view = (await records.listViews("Accounts")).find(
      (candidate) => candidate.name === "All Locked Accounts",
    );
    if (!view) throw new Error("Locked Accounts fixture view is required.");
    const expected = await records.list("Accounts", { viewId: view.id, page: 1, perPage: 100 });
    expect(expected.records.length).toBeGreaterThan(0);
    expect(expected.moreRecords).toBe(false);
    const result = await exportRecords(records, { ...request, viewId: view.id }, fields, limits);
    expect(result).toMatchObject({ rowCount: expected.records.length });
    expect(
      await exportScope(
        records,
        { module: "Accounts", viewId: view.id },
        await records.getModule("Accounts"),
      ),
    ).toMatchObject({ kind: "view", name: "All Locked Accounts" });
    const ids = parse(result.body).rows.map((row) => row[0]);
    expect(ids).toEqual(expected.records.map((row) => row.id));
    expect(ids).not.toContain(record.id);
  });

  it("enforces the UTF-8 byte budget at the exact serialized row boundary", async () => {
    const { records, fields, field } = await setup();
    const record = await records.create("Accounts", { Account_Name: 'Örnek, "例"' });
    const scoped = { ...request, ids: [record.id] };
    const body = serializeCsv(["Record Id", field.label], [[record.id, 'Örnek, "例"']]);
    expect(bytes(body)).toBeGreaterThan(body.length);
    const result = await exportRecords(records, scoped, fields, {
      ...limits,
      exportBytes: bytes(body),
    });
    expect(result).toEqual({ body, rowCount: 1 });
    await expect(
      exportRecords(records, scoped, fields, { ...limits, exportBytes: bytes(body) - 1 }),
    ).rejects.toMatchObject({ code: "export_too_large" });
  });

  it("counts the header against the byte budget even without records", async () => {
    const { records, fields } = await setup();
    const scoped = { ...request, ids: [] };
    const body = serializeCsv(["Record Id", ...fields.map((field) => field.label)], []);
    await expect(
      exportRecords(records, scoped, fields, { ...limits, exportBytes: bytes(body) - 1 }),
    ).rejects.toMatchObject({ code: "export_too_large" });
    await expect(
      exportRecords(records, scoped, fields, {
        ...limits,
        exportBytes: bytes(body),
        exportRows: 0,
      }),
    ).resolves.toEqual({ body, rowCount: 0 });
  });

  it("excludes subform line items from Quotes and Invoices export fields", async () => {
    const records = createFixtureRecordService({
      orgId: randomUUID(),
      orgSlug: "export-test",
      orgName: "Example",
      userId: "example-user",
      role: "admin",
    });
    const quotesMeta = await records.getModule("Quotes");
    const quoteFields = exportFields(quotesMeta.fields, { module: "Quotes", fields: "all" });
    expect(quoteFields.some((f) => f.apiName === "Quoted_Items")).toBe(false);

    const invoicesMeta = await records.getModule("Invoices");
    const invoiceFields = exportFields(invoicesMeta.fields, { module: "Invoices", fields: "all" });
    expect(invoiceFields.some((f) => f.apiName === "Invoiced_Items")).toBe(false);
  });
});
