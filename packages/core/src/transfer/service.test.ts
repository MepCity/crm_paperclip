import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { CustomizationService } from "../customization";
import { addTestFields, everyField, fieldBase } from "../customization/test-fields";
import { ForbiddenError } from "../errors";
import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "../format";
import type { RecordService } from "../records/contract";
import { createFixtureRecordHistoryService, createFixtureRecordService } from "../records/fixture";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import type { OrgContext } from "../tenancy/types";
import { parseCsv, serializeCsv } from "./csv";
import { createMemoryExportFiles } from "./export-file";
import { createTransferService, DEFAULT_TRANSFER_LIMITS, TRANSFER_LEASE_MS } from "./service";
import { createMemoryTransferStore, type TransferStore } from "./store";
import {
  type ExportRequest,
  englishLocale,
  type ImportSettings,
  type TransferDependencies,
  type TransferLocale,
  type TransferModule,
} from "./types";

function setup(options: Partial<TransferDependencies> = {}) {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "transfer-test",
    orgName: "Example",
    userId: "example-user",
    role: "admin",
  };
  const records = createFixtureRecordService(ctx);
  const authorize = vi.fn(async () => {});
  const deps: TransferDependencies = {
    records: (context) =>
      context.orgId === ctx.orgId ? records : createFixtureRecordService(context),
    authorize,
    listActors: async (context) => [{ id: context.userId, name: "Example User" }],
    ...options,
  };
  const service = createTransferService(deps);
  const preview = (module: TransferModule, headers: string[], rows: string[][]) =>
    service.previewImport(ctx, module, {
      name: "example.csv",
      bytes: new TextEncoder().encode(serializeCsv(headers, rows)),
      charset: "UTF-8",
    });
  const run = async (
    module: TransferModule,
    values: Record<string, string>[],
    settings: Partial<ImportSettings> = {},
  ) => {
    const headers = Object.keys(values[0] ?? {});
    const upload = await preview(
      module,
      headers,
      values.map((value) => headers.map((header) => value[header] ?? "")),
    );
    return service.runImport(ctx, module, upload.uploadId, {
      mode: "add",
      ignoreEmptyOnUpdate: false,
      mapping: headers.map((field, column) => ({ field, column })),
      defaults: [],
      ...settings,
    });
  };
  return { ctx, records, service, authorize, deps, preview, run };
}
const csvBytes = async (body: ReadableStream<Uint8Array>) =>
  new Uint8Array(await new Response(body).arrayBuffer());
async function data(
  records: RecordService,
  module: TransferModule,
  key: string,
): Promise<Record<string, string>> {
  if (module === "Leads") return { Last_Name: "Example", Company: "Example", Email: key };
  if (module === "Contacts") return { Last_Name: "Example", Email: key };
  if (module === "Accounts") return { Account_Name: key };
  const account = await records.create("Accounts", { Account_Name: "Import Parent" });
  return {
    Deal_Name: key,
    Closing_Date: "2026-12-01",
    Stage: "Qualification",
    Account_Name: account.id,
  };
}
const modules = ["Leads", "Contacts", "Accounts", "Deals"] as const;
const match = { Leads: "Email", Contacts: "Email", Accounts: "Account_Name", Deals: "Deal_Name" };

it("imports uploaded images with source times and warns about rejected image IDs", async () => {
  const picture = { id: `file-${randomUUID()}`, name: "picture.png", type: "image/png", size: 32 };
  const photo = { ...picture, id: `file-${randomUUID()}`, name: "photo.png" };
  const document = {
    id: `file-${randomUUID()}`,
    name: "text.pdf",
    type: "application/pdf",
    size: 32,
  };
  const uploads = [picture, photo, document];
  const s = setup({
    records: (ctx) =>
      createFixtureRecordService(ctx, {
        uploadedFiles: async (ids) => uploads.filter(({ id }) => ids.includes(id)),
      }),
  });
  await addTestFields(
    s.ctx,
    "Leads",
    everyField.filter(({ apiName }) => apiName === "Photos"),
  );
  const fields = ["Last_Name", "Company", "Record_Image", "Photos", "Created_Time"];
  const time = "2020-09-01T09:00:00+03:00";
  const preview = await s.preview("Leads", fields, [
    ["First", "Example", picture.id, photo.id, time],
    ["Reused", "Example", picture.id, "", time],
    ["Foreign", "Example", `file-${randomUUID()}`, "", time],
    ["Document", "Example", document.id, "", time],
    ["Invalid", "Example", "picture.png", "", time],
  ]);
  expect(preview.fields.map(({ apiName }) => apiName)).not.toContain("Record_Image");
  expect(preview.fields.map(({ apiName }) => apiName)).not.toContain("Photos");
  expect(preview.suggestedMapping.slice(2, 4).map(({ field }) => field)).toEqual([null, null]);
  const job = await s.service.runImport(s.ctx, "Leads", preview.uploadId, {
    mode: "add",
    matchField: null,
    mapping: fields.map((field, column) => ({ column, field })),
    defaults: [],
    ignoreEmptyOnUpdate: true,
  });
  expect(job.counts).toMatchObject({ created: 5, warnings: 4, errors: 0 });
  expect(job.rows).toEqual(
    [3, 4, 5, 6].map((row) => ({
      row,
      field: "Record_Image",
      outcome: "warning",
      code: "image_not_imported",
    })),
  );
  const query = {
    viewId: "all-leads",
    page: 1,
    perPage: 100,
    filters: { field: "Company", comparator: "equal", value: "Example" } as const,
  };
  const { records } = await s.records.list("Leads", query);
  expect(records.find(({ fields }) => fields.Last_Name === "First")?.fields).toMatchObject({
    Record_Image: [picture],
    Photos: [photo],
    Created_Time: "2020-09-01T06:00:00.000Z",
  });
  expect(records.filter(({ fields }) => fields.Record_Image != null)).toHaveLength(1);
  expect((await s.service.undoImport(s.ctx, job.id)).status).toBe("undone");
  expect((await s.records.list("Leads", query)).records).toEqual([]);
});

it("writes a row without its mapped image when the uploaded image cannot be found", async () => {
  const s = setup();
  const photos = everyField.filter(({ apiName }) => apiName === "Photos");
  await addTestFields(
    s.ctx,
    "Leads",
    photos.map((field) => ({ ...field, required: true })),
  );
  const job = await s.run("Leads", [
    { Last_Name: "Without Image", Company: "Example", Photos: `file-${randomUUID()}` },
  ]);
  expect(job.counts).toMatchObject({ created: 1, warnings: 1, errors: 0 });
  expect(job.rows).toEqual([
    { row: 2, field: "Photos", outcome: "warning", code: "image_not_imported" },
  ]);
});

describe("notes", () => {
  it("adds notes to the records of the module they were opened from, by id or name", async () => {
    const s = setup();
    const vendor = await s.records.create("Vendors", { Vendor_Name: "Note vendor" });
    const task = await s.records.create("Tasks", { Subject: "Note task" });
    const defaults = [{ field: "$se_module", value: "Vendors" }];
    const job = await s.run(
      "Notes",
      [
        { Note_Title: "By id", Note_Content: "One", Parent_Id: vendor.id },
        { Note_Title: "By name", Note_Content: "<script>x</script>Two", Parent_Id: "note VENDOR" },
        { Note_Title: "Elsewhere", Note_Content: "Three", Parent_Id: "Note task" },
        { Note_Title: "No parent", Note_Content: "Four", Parent_Id: "" },
      ],
      { defaults },
    );
    expect(job.counts).toMatchObject({ created: 2, errors: 2 });
    expect(job.rows).toEqual([
      { row: 4, outcome: "error", code: "not_found", field: "Parent_Id" },
      { row: 5, outcome: "error", code: "required_missing", field: "Parent_Id" },
    ]);
    const list = async () => {
      const view = (await s.records.listViews("Notes"))[0];
      return (
        await s.records.list("Notes", { viewId: view?.id ?? "", page: 1, perPage: 100 })
      ).records.filter((note) => ["By id", "By name"].includes(String(note.fields.Note_Title)));
    };
    const notes = await list();
    expect(notes.map((note) => note.fields.Parent_Id)).toMatchObject([
      { module: "Vendors", id: vendor.id },
      { module: "Vendors", id: vendor.id },
    ]);
    expect(notes.map((note) => note.fields.Note_Content).join()).not.toContain("script");

    // The file may name the parent's module itself.
    const named = await s.run("Notes", [
      { Note_Content: "Five", Parent_Id: "Note task", $se_module: "Tasks" },
    ]);
    expect(named.counts.created).toBe(1);
    expect((await s.records.get("Tasks", task.id)).id).toBe(task.id);

    await s.service.undoImport(s.ctx, job.id);
    expect(await list()).toEqual([]);
  });

  it("offers a sample file and refuses an export", async () => {
    const s = setup();
    const sample = await s.service.sampleCsv(s.ctx, "Notes");
    expect(sample.body.split("\r\n")[0]).toBe("Note Title,Note Content,Parent ID");
    await expect(
      s.service.runExport(s.ctx, { module: "Notes", fields: "all" }),
    ).rejects.toMatchObject({ code: "validation" });
  });
});

describe("transfer record-service integration", () => {
  for (const module of modules) {
    it(`${module}: Add, Update and Both preserve writes and undo only additions`, async () => {
      const s = setup();
      const input = await data(s.records, module, `new-${module}@example.test`);
      const added = await s.run(module, [input]);
      expect(added.counts).toEqual({ created: 1, updated: 0, skipped: 0, errors: 0 });
      expect(added.rows).toEqual([]);
      const updated = await s.run(
        module,
        [{ [match[module]]: input[match[module]] ?? "", Description: "Changed" }],
        { mode: "update" },
      );
      expect(updated.counts.updated).toBe(1);
      const second = {
        ...input,
        [match[module]]: `second-${module}@example.test`,
        Description: "Mixed",
      };
      const both = await s.run(module, [{ ...input, Description: "Kept" }, second], {
        mode: "both",
      });
      expect(both.counts).toEqual({ created: 1, updated: 1, skipped: 0, errors: 0 });
      expect((await s.service.undoImport(s.ctx, both.id)).status).toBe("undone");
      await expect(s.service.undoImport(s.ctx, both.id)).rejects.toMatchObject({
        code: "not_undoable",
      });
      const original = (
        await s.records.list(module, {
          viewId: (await s.records.listViews(module)).find((view) => view.isDefault)?.id ?? "",
          page: 1,
          perPage: 100,
          filters: { field: match[module], comparator: "equal", value: input[match[module]] ?? "" },
        })
      ).records;
      expect(original[0]?.fields.Description).toBe("Kept");
      await expect(s.service.undoImport(s.ctx, updated.id)).rejects.toMatchObject({
        code: "not_undoable",
      });
    });
  }
  it("refuses a row that breaks a validation rule instead of dropping its value", async () => {
    const s = setup();
    const port = fixtureCustomizationPort();
    await new CustomizationService(s.ctx, port, true).execute(
      "Contacts",
      {
        expectedRevision: port.revision(s.ctx.orgId, "Contacts"),
        command: {
          type: "validationRule.save",
          rule: {
            field: "field:Department",
            criteria: { field: "field:Department", comparator: "equal", value: "None" },
            message: "Name a department",
            executesOn: "create_edit",
            active: true,
          },
        },
      },
      ["validationRule.save"],
    );
    const job = await s.run("Contacts", [
      { Last_Name: "Refused", Department: "None" },
      { Last_Name: "Kept", Department: "Sales" },
    ]);
    expect(job.counts).toMatchObject({ created: 1, errors: 1 });
    expect(job.rows).toEqual([
      {
        row: 2,
        outcome: "error",
        code: "validation_rule",
        field: "Department",
        message: "Name a department",
      },
    ]);
  });
  it("returns safe row errors and partial counts; first valid duplicate wins", async () => {
    const s = setup();
    const job = await s.run("Contacts", [
      { Last_Name: "", Email: "repeat@example.test", Lead_Source: "" },
      { Last_Name: "Valid", Email: "repeat@example.test", Lead_Source: "" },
      { Last_Name: "Duplicate", Email: "REPEAT@example.test", Lead_Source: "" },
      { Last_Name: "Bad option", Email: "bad@example.test", Lead_Source: "Not a listed option" },
    ]);
    expect(job.status).toBe("completed_with_errors");
    expect(job.counts).toEqual({ created: 2, updated: 0, skipped: 1, errors: 1, warnings: 1 });
    expect(job.rows).toEqual([
      { row: 2, outcome: "error", code: "required_missing", field: "Last_Name" },
      { row: 4, outcome: "skipped", code: "duplicate_in_file", field: "Email" },
      { row: 5, outcome: "warning", code: "value_cleared", field: "Lead_Source" },
    ]);
    expect(JSON.stringify(job.rows)).not.toContain("@example.test");
  });
  it("handles missing, multiple and existing matches without merging records", async () => {
    const s = setup();
    await s.records.create("Leads", {
      Last_Name: "One",
      Company: "Example",
      Email: "multiple@example.test",
    });
    await s.records.create("Leads", {
      Last_Name: "Two",
      Company: "Example",
      Email: "multiple@example.test",
    });
    expect(
      (await s.run("Leads", [{ Email: "multiple@example.test" }], { mode: "update" })).rows[0]
        ?.code,
    ).toBe("multiple_matches");
    expect(
      (await s.run("Leads", [{ Email: "missing@example.test" }], { mode: "update" })).rows[0]?.code,
    ).toBe("not_found");
    await s.run("Contacts", [{ Last_Name: "Example", Email: "exists@example.test" }]);
    expect(
      (await s.run("Contacts", [{ Last_Name: "Example", Email: "exists@example.test" }])).rows[0]
        ?.code,
    ).toBe("already_exists");
  });
  it("matches opaque IDs, ignores empty updates and applies replacements/defaults", async () => {
    const s = setup();
    const record = await s.records.create("Contacts", {
      Last_Name: "Original",
      Email: "original@example.test",
      Description: "Keep",
    });
    const update = vi.spyOn(s.records, "update");
    const job = await s.run("Contacts", [{ id: record.id, Last_Name: "", Description: "" }], {
      mode: "update",
      matchField: "id",
      ignoreEmptyOnUpdate: true,
    });
    expect(job.counts.updated).toBe(1);
    expect(update).toHaveBeenCalledWith("Contacts", record.id, {}, undefined);
    expect((await s.records.get("Contacts", record.id)).fields).toMatchObject({
      Last_Name: "Original",
      Description: "Keep",
    });
    const replaced = await s.run("Contacts", [{ Last_Name: "", Email: "replaced@example.test" }], {
      mapping: [
        { column: 0, field: "Last_Name", replaceEmptyWith: "Replacement" },
        { column: 1, field: "Email" },
      ],
      defaults: [{ field: "Description", value: "Default" }],
    });
    expect(replaced.counts.created).toBe(1);
  });
  it("resolves tenant-local owners and lookups and rejects ambiguous/missing names", async () => {
    const s = setup();
    await s.records.create("Accounts", { Account_Name: "Ambiguous" });
    await s.records.create("Accounts", { Account_Name: "Ambiguous" });
    const job = await s.run("Contacts", [
      { Last_Name: "Valid", Email: "lookup@example.test", Account_Name: "", Owner: "Example User" },
      {
        Last_Name: "Missing",
        Email: "missing@example.test",
        Account_Name: "Missing",
        Owner: "Example User",
      },
      {
        Last_Name: "Ambiguous",
        Email: "ambiguous@example.test",
        Account_Name: "Ambiguous",
        Owner: "Example User",
      },
      { Last_Name: "Owner", Email: "owner@example.test", Account_Name: "", Owner: "Other member" },
    ]);
    // Unresolved lookups are left empty and an unknown owner becomes the importing user.
    expect(job.counts).toMatchObject({ created: 4, errors: 0, warnings: 3 });
    expect(job.rows.map((row) => [row.outcome, row.code, row.field])).toEqual([
      ["warning", "not_found", "Account_Name"],
      ["warning", "multiple_matches", "Account_Name"],
      ["warning", "owner_defaulted", "Owner"],
    ]);
    expect((await contactByEmail(s.records, "owner@example.test")).Owner).toBe(s.ctx.userId);
  });
  it("converts numeric and boolean fields and leaves an unusable optional value empty", async () => {
    const s = setup();
    const job = await s.run("Leads", [
      {
        Last_Name: "Number",
        Company: "Example",
        Email: "number@example.test",
        No_of_Employees: "12",
        Email_Opt_Out: "true",
      },
      {
        Last_Name: "Bad",
        Company: "Example",
        Email: "bad@example.test",
        No_of_Employees: "1.5",
        Email_Opt_Out: "false",
      },
    ]);
    expect(job.counts).toMatchObject({ created: 2, errors: 0, warnings: 1 });
    expect(job.rows[0]).toMatchObject({
      outcome: "warning",
      field: "No_of_Employees",
      code: "value_cleared",
    });
  });
});

describe("transfer preflight and isolation", () => {
  it("suggests metadata labels/API names and excludes system fields", async () => {
    const s = setup();
    const preview = await s.preview(
      "Contacts",
      [" last NAME ", "EMAIL", "unknown", "Record Id"],
      [["Example", "example@example.test", "", ""]],
    );
    expect(preview.suggestedMapping.map((item) => item.field)).toEqual([
      "Last_Name",
      "Email",
      null,
      "id",
    ]);
    expect(preview.fields.some((field) => field.apiName === "Locked__s")).toBe(false);
    expect(preview.fields.some((field) => field.apiName === "Created_Time")).toBe(true);
    expect(preview.matchFields.map((field) => field.field)).toEqual(["id", "Email"]);
  });
  it.each([
    [
      "mapping_duplicate_field",
      {
        mapping: [
          { column: 0, field: "Last_Name" },
          { column: 1, field: "Last_Name" },
        ],
      },
    ],
    ["mapping_missing_required", { mapping: [{ column: 0, field: "Email" }] }],
    ["mapping_system_field", { mapping: [{ column: 0, field: "Locked__s" }] }],
    ["mapping_system_field", { defaults: [{ field: "Modified_By", value: "Example" }] }],
    ["match_field_required", { mode: "update", mapping: [{ column: 0, field: "Last_Name" }] }],
    ["invalid_match_field", { matchField: "Description" }],
  ] as const)("rejects %s before writes", async (code, overrides) => {
    const s = setup();
    const upload = await s.preview(
      "Contacts",
      ["Last_Name", "Email"],
      [["Example", "example@example.test"]],
    );
    const create = vi.spyOn(s.records, "create");
    await expect(
      s.service.runImport(s.ctx, "Contacts", upload.uploadId, {
        mode: "add",
        ignoreEmptyOnUpdate: false,
        mapping: [{ column: 0, field: "Last_Name" }],
        defaults: [],
        ...structuredClone(overrides),
      } as ImportSettings),
    ).rejects.toMatchObject({ code });
    expect(create).not.toHaveBeenCalled();
  });
  it("scopes uploads to user/module, consumes once and evicts the oldest org upload", async () => {
    const s = setup();
    const first = await s.preview("Contacts", ["Last_Name"], [["Example"]]);
    const settings: ImportSettings = {
      mode: "add",
      mapping: [{ column: 0, field: "Last_Name" }],
      defaults: [],
      ignoreEmptyOnUpdate: false,
    };
    await expect(
      s.service.runImport({ ...s.ctx, userId: "other" }, "Contacts", first.uploadId, settings),
    ).rejects.toMatchObject({ code: "upload_expired" });
    await expect(
      s.service.runImport(s.ctx, "Leads", first.uploadId, settings),
    ).rejects.toMatchObject({ code: "upload_expired" });
    for (let index = 0; index < 5; index++)
      await s.preview("Contacts", ["Last_Name"], [["Example"]]);
    await expect(
      s.service.runImport(s.ctx, "Contacts", first.uploadId, settings),
    ).rejects.toMatchObject({ code: "upload_expired" });
    const upload = await s.preview("Contacts", ["Last_Name"], [["Example"]]);
    const results = await Promise.allSettled([
      s.service.runImport(s.ctx, "Contacts", upload.uploadId, settings),
      s.service.runImport(s.ctx, "Contacts", upload.uploadId, settings),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  });
  it("isolates history, returns defensive copies and expires uploads/history exactly at TTL", async () => {
    let time = new Date("2026-10-01T00:00:00Z");
    const s = setup({ now: () => time });
    const upload = await s.preview("Contacts", ["Last_Name"], [["Example"]]);
    time = new Date(time.getTime() + 30 * 60 * 1000);
    await expect(
      s.service.runImport(s.ctx, "Contacts", upload.uploadId, {
        mode: "add",
        ignoreEmptyOnUpdate: false,
        mapping: [{ column: 0, field: "Last_Name" }],
        defaults: [],
      }),
    ).rejects.toMatchObject({ code: "upload_expired" });
    const job = await s.run("Contacts", [{ Last_Name: "Example" }]);
    const other = { ...s.ctx, orgId: randomUUID() };
    expect(await s.service.listImports(other)).toEqual([]);
    await expect(s.service.getImport(other, job.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(s.service.undoImport(other, job.id)).rejects.toMatchObject({ code: "not_found" });
    job.counts.created = 999;
    expect((await s.service.getImport(s.ctx, job.id)).counts.created).toBe(1);
    time = new Date(time.getTime() + 7 * 24 * 60 * 60 * 1000);
    expect(await s.service.listImports(s.ctx)).toEqual([]);
  });
  it("undoes nothing when the right to delete went while the undo waited for its turn", async () => {
    const s = setup();
    const job = await s.run("Contacts", [{ Last_Name: "Example" }]);
    s.authorize.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ForbiddenError());
    await expect(s.service.undoImport(s.ctx, job.id)).rejects.toMatchObject({ code: "forbidden" });
    expect(await s.service.getImport(s.ctx, job.id)).toMatchObject({ undoable: true });
    expect((await s.service.undoImport(s.ctx, job.id)).status).toBe("undone");
  });
  it("rejects permissions before writes and rechecks undo/download rights", async () => {
    const s = setup();
    const job = await s.run("Contacts", [{ Last_Name: "Example" }]);
    const exported = await s.service.runExport(s.ctx, {
      module: "Contacts",
      ids: [],
      fields: "all",
    });
    s.authorize.mockImplementation(async () => {
      throw new ForbiddenError();
    });
    await expect(s.run("Contacts", [{ Last_Name: "Example" }])).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(s.service.undoImport(s.ctx, job.id)).rejects.toMatchObject({ code: "forbidden" });
    await expect(s.service.downloadExport(s.ctx, exported.id)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(
      s.service.runExport(s.ctx, { module: "Contacts", fields: "all" }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect((await s.service.getImport(s.ctx, job.id)).undoable).toBe(true);
  });
  it("rejects nonmembers from history and skips already removed additions on undo", async () => {
    const s = setup();
    const deleted: string[] = [];
    const create = s.records.create.bind(s.records);
    vi.spyOn(s.records, "create").mockImplementation(async (module, input) => {
      const record = await create(module, input);
      deleted.push(record.id);
      return record;
    });
    const job = await s.run("Contacts", [{ Last_Name: "Example" }]);
    await s.records.delete("Contacts", deleted);
    expect((await s.service.undoImport(s.ctx, job.id)).status).toBe("undone");
    const other = createTransferService({ ...s.deps, listActors: async () => [] });
    await expect(other.listImports(s.ctx)).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("CSV export", () => {
  it("supports include/exclude, view scope, safe text, exact IDs and filenames", async () => {
    const s = setup();
    const record = await s.records.create("Accounts", {
      Account_Name: "=FORMULA()",
      Description: 'line,quote"\nnext',
      Annual_Revenue: -20,
    });
    const job = await s.service.runExport(s.ctx, {
      module: "Accounts",
      ids: [record.id],
      fields: { include: ["Account_Name", "Description", "Annual_Revenue"] },
    });
    expect(job).toMatchObject({
      rowCount: 1,
      status: "completed",
      scope: { kind: "selected", count: 1 },
    });
    expect(job.fileName).toMatch(/^Accounts_\d{4}-\d{2}-\d{2}\.csv$/);
    const downloaded = await s.service.downloadExport(s.ctx, job.id);
    const parsed = parseCsv(await csvBytes(downloaded.body), {
      charset: "UTF-8",
      maxColumns: 500,
      maxRows: 5000,
    });
    expect(parsed.headers[0]).toBe("Record Id");
    expect(parsed.rows[0]?.[0]).toBe(record.id);
    expect(parsed.rows[0]).toContain("'=FORMULA()");
    expect(parsed.rows[0]).toContain('line,quote"\nnext');
    const excluded = await s.service.runExport(s.ctx, {
      module: "Accounts",
      ids: [record.id],
      fields: { exclude: ["Description"] },
    });
    expect((await s.service.downloadExport(s.ctx, excluded.id)).body).not.toContain("Description");
    expect(
      (
        await s.service.runExport(s.ctx, {
          module: "Accounts",
          fields: { include: ["Account_Name"] },
        })
      ).scope,
    ).toMatchObject({ kind: "view", name: "All Accounts", systemDefined: true });
  });
  it.each([
    "all",
    { include: ["id", "Account_Name"] },
    { exclude: ["id"] },
  ] as ExportRequest["fields"][])(
    "emits the record identifier exactly once for %j",
    async (fields) => {
      const s = setup();
      const record = await s.records.create("Accounts", { Account_Name: "Identifier Example" });
      const job = await s.service.runExport(s.ctx, {
        module: "Accounts",
        ids: [record.id],
        fields: structuredClone(fields),
      });
      const downloaded = await s.service.downloadExport(s.ctx, job.id);
      const parsed = parseCsv(await csvBytes(downloaded.body), {
        charset: "UTF-8",
        maxColumns: 500,
        maxRows: 1,
      });
      expect(parsed.headers.filter((header) => header === "Record Id")).toHaveLength(1);
      expect(parsed.rows[0]?.[0]).toBe(record.id);
    },
  );
  it("rejects hidden fields including exclusions and rechecks visibility at download", async () => {
    const s = setup();
    await expect(
      s.service.runExport(s.ctx, { module: "Leads", fields: { include: ["Converted_Account"] } }),
    ).rejects.toMatchObject({ code: "field_not_allowed" });
    await expect(
      s.service.runExport(s.ctx, { module: "Leads", fields: { exclude: ["Converted_Account"] } }),
    ).rejects.toMatchObject({ code: "field_not_allowed" });
    const job = await s.service.runExport(s.ctx, {
      module: "Accounts",
      ids: [],
      fields: { include: ["Account_Name"] },
    });
    const metadata = await s.records.getModule("Accounts");
    vi.spyOn(s.records, "getModule").mockResolvedValue({
      ...metadata,
      fields: metadata.fields.map((field) => ({
        ...field,
        views: { ...field.views, view: false },
      })),
    });
    await expect(s.service.downloadExport(s.ctx, job.id)).rejects.toMatchObject({
      code: "field_not_allowed",
    });
    const other = { ...s.ctx, orgId: randomUUID() };
    expect(await s.service.listExports(other)).toEqual([]);
    await expect(s.service.downloadExport(other, job.id)).rejects.toMatchObject({
      code: "not_found",
    });
  });
  it("writes a whole view and produces neutral samples for every module", async () => {
    const s = setup();
    const job = await s.service.runExport(s.ctx, { module: "Leads", fields: "all" });
    expect(job.rowCount).toBeGreaterThan(100);
    for (const module of modules) {
      const sample = await s.service.sampleCsv(s.ctx, module);
      expect(sample.fileName).toBe(`${module}_Sample.csv`);
      expect(
        parseCsv(new TextEncoder().encode(sample.body), {
          charset: "UTF-8",
          maxColumns: 500,
          maxRows: 1,
        }).rows,
      ).toHaveLength(1);
    }
  });
});

describe("transfer budgets", () => {
  it("accepts exact input bytes/columns/rows and rejects one over before writes", async () => {
    const body = serializeCsv(["Last_Name", "Email"], [["Example", "example@example.test"]]);
    const s = setup({
      limits: { fileBytes: body.length, columns: 2, importRows: 1 },
    });
    const file = {
      name: "example.csv",
      charset: "UTF-8" as const,
      bytes: new TextEncoder().encode(body),
    };
    expect((await s.service.previewImport(s.ctx, "Contacts", file)).rowCount).toBe(1);
    await expect(
      s.service.previewImport(s.ctx, "Contacts", {
        ...file,
        bytes: new TextEncoder().encode(`${body} `),
      }),
    ).rejects.toMatchObject({ code: "file_too_large" });
    const columns = setup({ limits: { columns: 2 } });
    await expect(
      columns.preview("Contacts", ["a", "b", "c"], [["a", "b", "c"]]),
    ).rejects.toMatchObject({ code: "too_many_columns" });
    const rows = setup({ limits: { importRows: 1 } });
    expect((await rows.preview("Contacts", ["a"], [["a"]])).rowCount).toBe(1);
    await expect(rows.preview("Contacts", ["a"], [["a"], ["b"]])).rejects.toMatchObject({
      code: "too_many_rows",
    });
  });
  it("persists failed oversized exports with no downloadable file at exact row/ID boundaries", async () => {
    const s = setup({ limits: { selectedIds: 1, exportRows: 1 } });
    const first = await s.records.create("Accounts", { Account_Name: "One" });
    const second = await s.records.create("Accounts", { Account_Name: "Two" });
    expect(
      (await s.service.runExport(s.ctx, { module: "Accounts", ids: [first.id], fields: "all" }))
        .status,
    ).toBe("completed");
    const oversizedIds = await s.service.runExport(s.ctx, {
      module: "Accounts",
      ids: [first.id, second.id],
      fields: "all",
    });
    expect(oversizedIds).toMatchObject({ status: "failed", code: "export_too_large" });
    const oversizedRows = await s.service.runExport(s.ctx, { module: "Accounts", fields: "all" });
    expect(oversizedRows).toMatchObject({
      status: "failed",
      code: "export_too_large",
      rowCount: 0,
    });
    await expect(s.service.downloadExport(s.ctx, oversizedRows.id)).rejects.toMatchObject({
      code: "not_found",
    });
    expect((await s.service.listExports(s.ctx))[0]?.id).toBe(oversizedRows.id);
  });
  it("allows 200,000 rows of a view and 500 selected records unless told otherwise", () => {
    expect(DEFAULT_TRANSFER_LIMITS).toMatchObject({ exportRows: 200_000, selectedIds: 500 });
  });
  it("accepts exactly the serialized byte budget and rejects one byte less", async () => {
    const s = setup();
    const record = await s.records.create("Accounts", { Account_Name: "Byte Example" });
    const request = {
      module: "Accounts" as const,
      ids: [record.id],
      fields: { include: ["Account_Name"] },
    };
    const reference = await s.service.runExport(s.ctx, request);
    const size = (await csvBytes((await s.service.downloadExport(s.ctx, reference.id)).body))
      .length;
    const exact = createTransferService({ ...s.deps, limits: { exportBytes: size } });
    expect((await exact.runExport(s.ctx, request)).status).toBe("completed");
    const over = createTransferService({ ...s.deps, limits: { exportBytes: size - 1 } });
    expect(await over.runExport(s.ctx, request)).toMatchObject({
      status: "failed",
      code: "export_too_large",
    });
  });
  it("preserves parser error codes as AppError", async () => {
    const s = setup();
    for (const [body, code] of [
      ["", "empty_file"],
      ['a\n"unterminated', "malformed_csv"],
    ]) {
      await expect(
        s.service.previewImport(s.ctx, "Contacts", {
          name: "bad.csv",
          charset: "UTF-8",
          bytes: new TextEncoder().encode(body),
        }),
      ).rejects.toMatchObject({ code, name: "AppError" });
    }
  });
});

const activityInputs = {
  Tasks: { Subject: "Transfer task", Due_Date: "2026-12-01" },
  Events: {
    Event_Title: "Transfer meeting",
    Start_DateTime: "2026-12-01T12:00:00.000Z",
    End_DateTime: "2026-12-01T13:00:00.000Z",
    Meeting_Venue__s: "Client location",
  },
  Calls: {
    Subject: "Transfer call",
    Call_Type: "Outbound",
    Call_Start_Time: "2026-12-01T12:00:00.000Z",
    Call_Duration: "05:00",
  },
} satisfies Record<string, Record<string, string>>;

async function idsOf(s: ReturnType<typeof setup>, module: TransferModule): Promise<string[]> {
  const view = (await s.records.listViews(module)).find((item) => item.isDefault);
  const list = await s.records.list(module, { viewId: view?.id ?? "", page: 1, perPage: 100 });
  return list.records.map((record) => record.id);
}

describe("activity transfers", () => {
  it.each(["Tasks", "Events", "Calls"] as const)(
    "%s imports, exports, updates by Record Id and undoes through generic delete",
    async (module) => {
      const s = setup();
      const parent = await s.records.create("Accounts", { Account_Name: "Transfer parent" });
      const person = await s.records.create("Contacts", { Last_Name: "Transfer person" });
      const input: Record<string, string> = {
        ...activityInputs[module],
        What_Id: parent.id,
        Who_Id: person.id,
        $se_module: "Accounts",
        ...(module === "Calls" ? {} : { Owner: s.ctx.userId }),
      };
      const preview = await s.preview(module, Object.keys(input), [Object.values(input)]);
      expect(preview.matchFields).toEqual([{ field: "id", label: "Record Id" }]);
      const job = await s.run(module, [input]);
      expect(job).toMatchObject({ module, status: "completed", counts: { created: 1, errors: 0 } });
      const exported = await s.service.runExport(s.ctx, { module, fields: "all" });
      const csv = parseCsv(
        await csvBytes((await s.service.downloadExport(s.ctx, exported.id)).body),
        {
          charset: "UTF-8",
          maxColumns: 500,
          maxRows: 5000,
        },
      );
      const metadata = await s.records.getModule(module);
      const title = module === "Events" ? "Event_Title" : "Subject";
      const label = metadata.fields.find((field) => field.apiName === title)?.label ?? "";
      const row = csv.rows.find((row) => row[csv.headers.indexOf(label)] === input[title]);
      expect(row).toBeDefined();
      const id = row?.[0] ?? "";
      for (const [key, value] of Object.entries(input)) {
        if (key === "$se_module") continue;
        const field = metadata.fields.find((field) => field.apiName === key);
        const reference = ["lookup", "ownerlookup", "multi_module_lookup"].includes(
          field?.dataType ?? "",
        );
        // References export a name column and a companion "<Field> Id" column.
        const header = reference ? `${field?.label} Id` : (field?.label ?? "");
        const cell = row?.[csv.headers.indexOf(header)] ?? "";
        // A date-time is written on the reader's clock with its offset: the same instant.
        if (field?.dataType === "datetime") {
          expect(cell).toMatch(/\+03:00$/);
          expect(new Date(cell).toISOString()).toBe(value);
        } else expect(cell).toBe(value);
      }
      const updated = await s.run(module, [{ id, [title]: "Updated transfer" }], {
        mode: "update",
      });
      expect(updated.counts.updated).toBe(1);
      expect((await s.records.get(module, id)).fields[title]).toBe("Updated transfer");
      expect(await s.service.listImports(s.ctx)).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: job.id, module })]),
      );
      expect(await s.service.listExports(s.ctx)).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: exported.id, module })]),
      );
      const remove = vi.spyOn(s.records, "delete");
      expect((await s.service.undoImport(s.ctx, job.id)).status).toBe("undone");
      expect(remove).toHaveBeenCalledWith(module, [id], { importJobId: job.id });
      await expect(s.records.get(module, id)).rejects.toMatchObject({ code: "not_found" });
    },
    15_000,
  );

  it.each(["Tasks", "Events", "Calls"] as const)(
    "%s enforces metadata required fields and rejects subject matching",
    async (module) => {
      const s = setup();
      const metadata = await s.records.getModule(module);
      const required = metadata.fields.find(
        (field) => field.required && field.views.create && !field.readOnly,
      );
      expect(required).toBeDefined();
      const input: Record<string, string> = { ...activityInputs[module] };
      delete input[required?.apiName ?? ""];
      await expect(s.run(module, [input])).rejects.toMatchObject({
        code: "mapping_missing_required",
      });
      await expect(
        s.run(module, [activityInputs[module]], {
          matchField: module === "Events" ? "Event_Title" : "Subject",
        }),
      ).rejects.toMatchObject({ code: "invalid_match_field" });
    },
  );

  it("takes the owner of a call, which its form does not offer", async () => {
    const s = setup();
    const job = await s.run("Calls", [{ ...activityInputs.Calls, Owner: s.ctx.userId }]);
    expect(job).toMatchObject({ status: "completed", counts: { created: 1 }, rows: [] });
    const nobody = await s.run("Calls", [{ ...activityInputs.Calls, Owner: "Nobody Here" }]);
    expect(nobody.rows).toMatchObject([{ field: "Owner", code: "owner_defaulted" }]);
  });

  it.each(["Tasks", "Events", "Calls"] as const)(
    "%s about a lead keep it, named as the related record",
    async (module) => {
      const s = setup();
      const lead = await s.records.create("Leads", { Last_Name: "Asked", Company: "Example" });
      const before = new Set(await idsOf(s, module));
      const job = await s.run(module, [
        { ...activityInputs[module], What_Id: lead.id, $se_module: "Leads" },
      ]);
      expect(job.rows).toEqual([]);
      const [id = ""] = (await idsOf(s, module)).filter((item) => !before.has(item));
      const { fields } = await s.records.get(module, id);
      expect(fields.Who_Id).toMatchObject({ module: "Leads", id: lead.id });
      expect(fields.What_Id ?? null).toBeNull();
    },
  );

  it.each([
    ["Calls", "Reminder", "2026-12-01T11:45:00.000Z", "15 mins"],
    ["Calls", "Reminder", "2026-12-01T12:00:00.000Z", "none"],
    ["Calls", "Reminder", "2026-12-01T11:53:00.000Z", null],
    [
      "Tasks",
      "Remind_At",
      "2026-11-30T08:30:00.000Z",
      { ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=DATE-TIME:2026-11-30T08:30:00.000Z" },
    ],
  ] as const)("%s read %s written as the time %s", async (module, field, time, stored) => {
    const s = setup();
    const before = new Set(await idsOf(s, module));
    const job = await s.run(module, [{ ...activityInputs[module], [field]: time }]);
    expect(job.rows.map(({ code }) => code)).toEqual(stored === null ? ["value_cleared"] : []);
    const [id = ""] = (await idsOf(s, module)).filter((item) => !before.has(item));
    expect((await s.records.get(module, id)).fields[field] ?? null).toEqual(stored);
  });

  it.each(["Tasks", "Events", "Calls"] as const)(
    "%s resolve related records by id or name and warn on unknown, ambiguous and unreadable ones",
    async (module) => {
      const s = setup();
      const parent = await s.records.create("Accounts", { Account_Name: "Named parent" });
      await s.records.create("Accounts", { Account_Name: "Twin parent" });
      await s.records.create("Accounts", { Account_Name: "Twin parent" });
      const get = s.records.get.bind(s.records);
      vi.spyOn(s.records, "get").mockImplementation(async (name, id) => {
        if (name === "Accounts" && id === parent.id) throw new ForbiddenError();
        return get(name, id);
      });
      for (const [value, code] of [
        ["missing-id", "not_found"],
        ["No such parent", "not_found"],
        ["Twin parent", "multiple_matches"],
        [parent.id, "permission_denied"],
      ]) {
        const job = await s.run(module, [
          { ...activityInputs[module], What_Id: value ?? "", $se_module: "Accounts" },
        ]);
        expect(job.counts).toMatchObject({ created: 1, errors: 0, warnings: 1 });
        expect(job.rows).toEqual([{ row: 2, outcome: "warning", code, field: "What_Id" }]);
      }
      vi.mocked(s.records.get).mockImplementation(get);
      for (const value of ["Named parent", "  named PARENT "]) {
        const before = await idsOf(s, module);
        const job = await s.run(module, [
          { ...activityInputs[module], What_Id: value, $se_module: "Accounts" },
        ]);
        expect(job.counts).toMatchObject({ created: 1, errors: 0 });
        expect(job.counts.warnings).toBeUndefined();
        const added = (await idsOf(s, module)).filter((id) => !before.includes(id));
        expect(added).toHaveLength(1);
        const saved = await s.records.get(module, added[0] ?? "");
        expect(saved.fields.What_Id).toMatchObject({ module: "Accounts", id: parent.id });
      }
      const person = await s.records.create("Contacts", { Last_Name: "Named person" });
      for (const [value, code] of [
        ["missing-person-id", "not_found"],
        ["Nobody Here", "not_found"],
        [person.id, "permission_denied"],
      ]) {
        vi.mocked(s.records.get).mockImplementation(async (name, id) => {
          if (name === "Contacts" && id === person.id) throw new ForbiddenError();
          return get(name, id);
        });
        const job = await s.run(module, [{ ...activityInputs[module], Who_Id: value ?? "" }]);
        expect(job.rows).toEqual([{ row: 2, outcome: "warning", code, field: "Who_Id" }]);
      }
      vi.mocked(s.records.get).mockImplementation(get);
      const before = await idsOf(s, module);
      const named = await s.run(module, [{ ...activityInputs[module], Who_Id: "named person" }]);
      expect(named.counts).toMatchObject({ created: 1, errors: 0 });
      expect(named.counts.warnings).toBeUndefined();
      const added = (await idsOf(s, module)).filter((id) => !before.includes(id));
      expect((await s.records.get(module, added[0] ?? "")).fields.Who_Id).toMatchObject({
        id: person.id,
      });
      const invalid = await s.run(module, [
        { ...activityInputs[module], What_Id: parent.id, $se_module: "Tasks" },
      ]);
      expect(invalid.rows).toEqual([
        { row: 2, outcome: "warning", code: "value_cleared", field: "What_Id" },
      ]);
    },
  );
});

describe("date-time import formats", () => {
  const fields = {
    Events: ["Start_DateTime", "End_DateTime"],
    Calls: ["Call_Start_Time"],
  } as const;
  const wall = [
    "2026-10-29 14:05:00",
    "2026-10-29 14:05",
    "2026-10-29T14:05:00",
    "29/10/2026 14:05",
    "29.10.2026 14:05:00",
  ];
  const zoned = [
    ["2026-10-29T11:05:00Z", "2026-10-29T11:05:00.000Z"],
    ["2026-10-29T14:05:00+03:00", "2026-10-29T11:05:00.000Z"],
    ["2026-10-29 14:05:00+0300", "2026-10-29T11:05:00.000Z"],
    ["2026-10-29T06:05:00-05:00", "2026-10-29T11:05:00.000Z"],
  ] as const;
  const read = async (s: ReturnType<typeof setup>, module: "Events" | "Calls", value: string) => {
    const before = await idsOf(s, module);
    const input: Record<string, string> = { ...activityInputs[module] };
    for (const name of fields[module]) input[name] = value;
    const job = await s.run(module, [input, { ...input, [fields[module][0]]: "not a date" }]);
    const added = (await idsOf(s, module)).filter((id) => !before.includes(id));
    return { job, saved: await Promise.all(added.map((id) => s.records.get(module, id))) };
  };
  it.each(["Events", "Calls"] as const)(
    "%s reads zone-less values in the importing user's zone and honours explicit offsets",
    async (module) => {
      for (const [zone, expected] of [
        [undefined, "2026-10-29T11:05:00.000Z"],
        ["UTC", "2026-10-29T14:05:00.000Z"],
        ["America/New_York", "2026-10-29T18:05:00.000Z"],
      ] as const) {
        const s = setup(zone ? { timeZone: () => zone } : {});
        for (const value of wall) {
          const { job, saved } = await read(s, module, value);
          expect(job.counts).toMatchObject({ created: 1, errors: 1 });
          const stored = saved.map((record) => record.fields[fields[module][0]]);
          expect(stored).toContain(expected);
        }
      }
      const s = setup({ timeZone: () => "Pacific/Auckland" });
      for (const [value, expected] of zoned) {
        const { saved } = await read(s, module, value);
        expect(saved.map((record) => record.fields[fields[module][0]])).toContain(expected);
      }
    },
    20_000,
  );
  it.each(["Events", "Calls"] as const)(
    "%s rejects an unreadable required date-time",
    async (module) => {
      const s = setup();
      const { job } = await read(s, module, "2026-10-29 14:05:00");
      expect(job.rows).toEqual([
        { row: 3, outcome: "error", code: "invalid_value", field: fields[module][0] },
      ]);
    },
  );
  it("reads Created Time and Modified Time in the importing user's zone", async () => {
    const s = setup({ timeZone: async () => "Europe/Berlin" });
    const job = await s.run("Contacts", [
      {
        Last_Name: "Zone Test",
        Email: "zone@example.test",
        Created_Time: "2026-07-15 09:00:00",
        Modified_Time: "2026-01-15T09:00:00",
      },
    ]);
    expect(job.counts).toMatchObject({ created: 1, errors: 0 });
    const saved = await contactByEmail(s.records, "zone@example.test");
    expect(saved.Created_Time).toBe("2026-07-15T07:00:00.000Z");
    expect(saved.Modified_Time).toBe("2026-01-15T08:00:00.000Z");
  });
});

describe.each(["Solutions", "Cases"] as const)("%s export and import", (module) => {
  it("exports selected metadata fields and records, history and tenant isolation", async () => {
    const s = setup();
    const field = module === "Solutions" ? "Solution_Title" : "Subject";
    const record = await s.records.create(module, {
      [field]: "Synthetic export record",
      ...(module === "Cases"
        ? { Status: "New", Case_Origin: "Phone" }
        : { Question: "Q", Answer: "A" }),
    });
    const job = await s.service.runExport(s.ctx, {
      module,
      ids: [record.id],
      fields: { include: [field] },
    });
    expect(job).toMatchObject({
      module,
      status: "completed",
      rowCount: 1,
      scope: { kind: "selected", count: 1 },
    });
    const file = await s.service.downloadExport(s.ctx, job.id);
    const csv = parseCsv(await csvBytes(file.body), {
      charset: "UTF-8",
      maxColumns: 500,
      maxRows: 30000,
    });
    expect(csv.headers).toEqual([
      "Record Id",
      module === "Solutions" ? "Solution Title" : "Subject",
    ]);
    expect(csv.rows).toEqual([[record.id, "Synthetic export record"]]);
    expect(await s.service.listExports(s.ctx)).toContainEqual(job);
    await expect(
      s.service.downloadExport({ ...s.ctx, orgId: randomUUID() }, job.id),
    ).rejects.toMatchObject({ code: "not_found" });
    const all = await s.service.runExport(s.ctx, { module, fields: "all" });
    expect(all.status).toBe("completed");
    expect(all.rowCount).toBeGreaterThanOrEqual(1);
    expect(s.authorize).toHaveBeenCalledWith(s.ctx, module, "export");
  });
  it("offers import preview, execution and a sample file", async () => {
    const s = setup();
    const title = module === "Solutions" ? "Solution_Title" : "Subject";
    const preview = await s.preview(module, [title], [["Example"]]);
    expect(preview.matchFields).toEqual([{ field: "id", label: "Record Id" }]);
    expect(preview.suggestedMapping).toEqual([{ column: 0, field: title }]);
    expect((await s.service.sampleCsv(s.ctx, module)).body).toContain(
      module === "Solutions" ? "Solution Title" : "Subject",
    );
  });
});

async function contactByEmail(records: RecordService, email: string) {
  const view = (await records.listViews("Contacts")).find((item) => item.isDefault);
  const found = await records.list("Contacts", {
    viewId: view?.id ?? "",
    page: 1,
    perPage: 10,
    filters: { field: "Email", comparator: "equal", value: email },
  });
  return found.records[0]?.fields ?? {};
}

describe("real-data import and export behaviour", () => {
  const turkish: TransferLocale = {
    language: "tr",
    fieldLabel: (_module, field) =>
      ({ Last_Name: "Soyadı", Email: "E-posta", Account_Name: "Firma Adı", Owner: "Kayıt Sahibi" })[
        field.apiName
      ] ?? field.label,
    fieldAliases: (_module, field) => (field.apiName === "Last_Name" ? ["Soyadı", "Soy Ad"] : []),
    optionLabels: () => [],
    recordIdLabel: "Kayıt Id",
    idColumnLabel: (label) => `${label} Id`,
  };

  it("previews a file that repeats a column name", async () => {
    const s = setup();
    const preview = await s.preview(
      "Contacts",
      ["Last_Name", "Email", "Email"],
      [["Örnek", "a@example.test", "b@example.test"]],
    );
    expect(preview.headers).toEqual(["Last_Name", "Email", "Email (2)"]);
    expect(preview.suggestedMapping.map((item) => item.field)).toEqual([
      "Last_Name",
      "Email",
      null,
    ]);
  });

  it("auto-maps Turkish headers and shows localized field labels", async () => {
    const s = setup({ locale: async () => turkish });
    const preview = await s.preview(
      "Contacts",
      ["Soyadı", "E-posta", "Kayıt Id", "Bilinmiyor"],
      [["Örnek", "a@example.test", "", "x"]],
    );
    expect(preview.suggestedMapping.map((item) => item.field)).toEqual([
      "Last_Name",
      "Email",
      "id",
      null,
    ]);
    expect(preview.fields.find((field) => field.apiName === "Last_Name")?.label).toBe("Soyadı");
    expect(preview.matchFields[0]).toEqual({ field: "id", label: "Kayıt Id" });
  });

  it("accepts picklist options by display label and ignores case and spacing", async () => {
    const s = setup();
    const job = await s.run("Contacts", [
      { Last_Name: "Örnek A", Email: "a@example.test", Lead_Source: "Online Store" },
      { Last_Name: "Örnek B", Email: "b@example.test", Lead_Source: "online-store" },
    ]);
    expect(job.counts).toMatchObject({ created: 2, errors: 0 });
    expect(job.counts.warnings).toBeUndefined();
    expect((await contactByEmail(s.records, "a@example.test")).Lead_Source).toBe("OnlineStore");
  });

  it("imports the row without an unusable optional value and records a warning", async () => {
    const s = setup();
    const job = await s.run("Contacts", [
      { Last_Name: "Örnek C", Email: "c@example.test", Lead_Source: "Nope" },
    ]);
    expect(job.status).toBe("completed_with_errors");
    expect(job.counts).toMatchObject({ created: 1, errors: 0, skipped: 0, warnings: 1 });
    expect(job.rows).toEqual([
      { row: 2, outcome: "warning", code: "value_cleared", field: "Lead_Source" },
    ]);
    expect((await contactByEmail(s.records, "c@example.test")).Lead_Source ?? "").toBe("");
  });

  it("resolves a lookup by name when the value is not an id", async () => {
    const s = setup();
    const account = await s.records.create("Accounts", { Account_Name: "Örnek Firma A" });
    const job = await s.run("Contacts", [
      { Last_Name: "Örnek D", Email: "d@example.test", Account_Name: "Örnek Firma A" },
    ]);
    expect(job.counts).toMatchObject({ created: 1, errors: 0 });
    expect((await contactByEmail(s.records, "d@example.test")).Account_Name).toMatchObject({
      id: account.id,
    });
  });

  it("exports owner and lookup names with a companion id column and localized headers", async () => {
    const s = setup({ locale: async () => turkish });
    const account = await s.records.create("Accounts", { Account_Name: "Örnek Firma B" });
    await s.records.create("Contacts", {
      Last_Name: "Örnek E",
      Email: "e@example.test",
      Account_Name: { module: "Accounts", id: account.id },
      Owner: s.ctx.userId,
    });
    const exported = await s.service.runExport(s.ctx, { module: "Contacts", fields: "all" });
    const csv = parseCsv(
      await csvBytes((await s.service.downloadExport(s.ctx, exported.id)).body),
      {
        charset: "UTF-8",
        maxColumns: 500,
        maxRows: 5000,
      },
    );
    expect(csv.headers[0]).toBe("Kayıt Id");
    const row = csv.rows.find((item) => item[csv.headers.indexOf("E-posta")] === "e@example.test");
    expect(row?.[csv.headers.indexOf("Firma Adı")]).toBe("Örnek Firma B");
    expect(row?.[csv.headers.indexOf("Firma Adı Id")]).toBe(account.id);
    expect(row?.[csv.headers.indexOf("Kayıt Sahibi")]).toBe("Example User");
    expect(row?.[csv.headers.indexOf("Kayıt Sahibi Id")]).toBe(s.ctx.userId);
  });

  it("re-imports an exported file; the name column wins over the id column", async () => {
    const s = setup();
    const account = await s.records.create("Accounts", { Account_Name: "Örnek Firma C" });
    await s.records.create("Contacts", {
      Last_Name: "Örnek F",
      Email: "f@example.test",
      Account_Name: { module: "Accounts", id: account.id },
    });
    const exported = await s.service.runExport(s.ctx, { module: "Contacts", fields: "all" });
    const body = await csvBytes((await s.service.downloadExport(s.ctx, exported.id)).body);
    const preview = await s.service.previewImport(s.ctx, "Contacts", {
      name: "again.csv",
      charset: "UTF-8",
      bytes: body,
    });
    const mapped = preview.suggestedMapping.map((item) => item.field);
    expect(mapped.filter((field) => field === "Account_Name")).toHaveLength(1);
    const header = preview.headers[mapped.indexOf("Account_Name")];
    // The name column is mapped; the id column of the same field stays unmapped.
    expect(header).toBe("Account Name");
  });
});

describe("imported system fields", () => {
  it("preserves the mapped activity date on create and update, and can undo after a parent touch", async () => {
    const s = setup();
    const email = "ıletişim@örnek.test";
    const added = await s.run("Contacts", [
      { Last_Name: "Imported", Email: email, Last_Activity_Time: "2026-03-20T09:00:00Z" },
    ]);
    expect(added.counts.created).toBe(1);
    const saved = await contactByEmail(s.records, email);
    expect(saved).toMatchObject({ Email: email, Last_Activity_Time: "2026-03-20T09:00:00.000Z" });
    const updated = await s.run(
      "Contacts",
      [
        {
          Email: email,
          Last_Activity_Time: "2026-02-20T09:00:00Z",
          Modified_Time: "2026-04-20T09:00:00Z",
        },
      ],
      { mode: "update" },
    );
    expect(updated.counts.updated).toBe(1);
    expect(await contactByEmail(s.records, email)).toMatchObject({
      Last_Activity_Time: "2026-02-20T09:00:00.000Z",
      Modified_Time: "2026-04-20T09:00:00.000Z",
    });

    const second = await s.run("Contacts", [{ Last_Name: "Parent", Email: "parent@example.test" }]);
    const parent = await contactByEmail(s.records, "parent@example.test");
    const task = await s.run("Tasks", [
      {
        Subject: "Historical task",
        Who_Id: String(parent.id),
        Created_Time: "2026-01-20T09:00:00Z",
        Modified_Time: "2026-05-20T09:00:00Z",
      },
      {
        Subject: "Older task",
        Who_Id: String(parent.id),
        Created_Time: "2026-04-20T09:00:00Z",
        Modified_Time: "",
      },
    ]);
    expect(task.counts).toMatchObject({ created: 2, errors: 0 });
    expect(await contactByEmail(s.records, "parent@example.test")).toMatchObject({
      Last_Activity_Time: "2026-05-20T09:00:00.000Z",
      Modified_Time: parent.Modified_Time,
      Modified_By: parent.Modified_By,
    });
    const listed = await s.records.list("Tasks", {
      viewId: "all-tasks",
      page: 1,
      perPage: 10,
      filters: { field: "Subject", comparator: "equal", value: "Historical task" },
    });
    const activity = listed.records[0];
    if (!activity) throw new Error("Missing imported task");
    const revised = await s.run(
      "Tasks",
      [{ id: activity.id, Subject: "Revised task", Created_Time: "2026-06-20T09:00:00Z" }],
      { mode: "update" },
    );
    expect(revised.counts.updated).toBe(1);
    expect((await s.records.get("Tasks", activity.id)).fields.Created_Time).toBe(
      activity.fields.Created_Time,
    );
    expect((await contactByEmail(s.records, "parent@example.test")).Last_Activity_Time).toBe(
      "2026-06-20T09:00:00.000Z",
    );
    // The imported tasks belong to the contact of another import, so they have to be confirmed.
    const { related, fingerprint } = await s.service.previewUndo(s.ctx, second.id);
    expect(related).toEqual([{ module: "Tasks", count: 2 }]);
    expect((await s.service.undoImport(s.ctx, second.id, fingerprint)).status).toBe("undone");
    expect(await contactByEmail(s.records, "parent@example.test")).toEqual({});
  });

  it("imports a manual lock, lets only its own import write through it, and undoes it", async () => {
    const s = setup();
    await s.records.locking.configure("Contacts", {
      manual: true,
      automatic: false,
      rules: [],
      exemptProfiles: [],
      restrictedActions: ["edit", "delete"],
      editableFields: [],
    });
    const preview = await s.preview("Contacts", ["Locked__s"], [["true"]]);
    expect(preview.suggestedMapping).toEqual([{ column: 0, field: "Locked__s" }]);
    const email = "locked@example.test";
    const job = await s.run(
      "Contacts",
      [
        { Last_Name: "Locked", Email: email, Locked__s: "true", Description: "" },
        { Last_Name: "Unlocked", Email: "unlocked@example.test", Locked__s: "false" },
        { Last_Name: "Empty", Email: "empty@example.test", Locked__s: "" },
      ],
      { mode: "both" },
    );
    expect(job.counts).toMatchObject({ created: 3, updated: 0, errors: 0 });
    const saved = await contactByEmail(s.records, email);
    const id = String(saved.id);
    expect(saved.Locked__s).toBe(true);
    await expect(
      s.records.update("Contacts", id, { Description: "Later row" }, { importJobId: job.id }),
    ).resolves.toMatchObject({ fields: { Locked__s: true, Description: "Later row" } });
    expect((await s.records.locking.info("Contacts", id)).lock).toMatchObject({
      by: s.ctx.userId,
      source: "manual",
    });
    await expect(s.records.update("Contacts", id, { Description: "Manual" })).rejects.toMatchObject(
      {
        code: "record_locked",
      },
    );
    await expect(s.records.delete("Contacts", [id])).rejects.toMatchObject({
      code: "record_locked",
    });
    const external = await s.run("Contacts", [{ Email: email, Description: "External import" }], {
      mode: "update",
    });
    expect(external.rows).toMatchObject([{ code: "record_locked" }]);
    for (const address of ["unlocked@example.test", "empty@example.test"])
      expect((await contactByEmail(s.records, address)).Locked__s).toBe(false);
    const update = await s.run(
      "Contacts",
      [{ Email: "unlocked@example.test", Locked__s: "true", Description: "Updated" }],
      { mode: "update" },
    );
    expect(update.counts.updated).toBe(1);
    expect(await contactByEmail(s.records, "unlocked@example.test")).toMatchObject({
      Locked__s: false,
      Description: "Updated",
    });
    expect((await s.service.undoImport(s.ctx, job.id)).status).toBe("undone");
    expect(await contactByEmail(s.records, email)).toEqual({});
  });
});

describe("source record actors", () => {
  it.each(["Contacts", "Notes", "Tasks", "Events", "Calls"] as const)(
    "offers and automatically maps both actor labels for %s",
    async (module) => {
      const s = setup();
      const preview = await s.preview(module, ["Created By", "Modified By"], [["A", "B"]]);
      expect(preview.suggestedMapping).toEqual([
        { column: 0, field: "Created_By" },
        { column: 1, field: "Modified_By" },
      ]);
    },
  );

  it("keeps source actors by name and ID and uses the importer for both histories and undo", async () => {
    const s = setup({
      listActors: async (ctx) => [
        { id: ctx.userId, name: "Importer" },
        { id: "current-member", name: "Current Member" },
      ],
      userNames: async () => new Map([["former-member", "Former Member"]]),
    });
    const job = await s.run("Contacts", [
      {
        Last_Name: "Imported",
        Email: "imported@example.test",
        Created_By: "former member",
        Modified_By: "current-member",
        Modified_Time: "2030-01-01T00:00:00Z",
      },
    ]);
    expect(job.createdBy.id).toBe(s.ctx.userId);
    expect(job.rows).toEqual([]);
    const saved = await contactByEmail(s.records, "imported@example.test");
    expect(saved).toMatchObject({ Created_By: "former-member", Modified_By: "current-member" });
    const history = createFixtureRecordHistoryService(s.ctx);
    const page = await history.list("Contacts", String(saved.id), { perPage: 25 });
    expect(page.events).toContainEqual(
      expect.objectContaining({
        kind: "record_created",
        actor: expect.objectContaining({ id: s.ctx.userId }),
      }),
    );

    const update = await s.run(
      "Contacts",
      [
        {
          Email: "imported@example.test",
          Last_Name: "Updated",
          Created_By: "Unknown",
          Modified_By: "Former Member",
        },
      ],
      { mode: "update" },
    );
    expect(update.rows).toEqual([]);
    expect(update.counts.updated).toBe(1);
    expect(await contactByEmail(s.records, "imported@example.test")).toMatchObject({
      Created_By: "former-member",
      Modified_By: "former-member",
    });
    expect((await s.service.undoImport(s.ctx, job.id)).status).toBe("undone");
    expect(await contactByEmail(s.records, "imported@example.test")).toEqual({});
  });

  it("warns about unknown and ambiguous users and falls back to the importer", async () => {
    const s = setup({
      listActors: async (ctx) => [
        { id: ctx.userId, name: "Importer" },
        { id: "member-a", name: "Same Name" },
      ],
      userNames: async () => new Map([["member-b", "Same Name"]]),
    });
    const job = await s.run("Contacts", [
      {
        Last_Name: "Imported",
        Email: "warn@example.test",
        Created_By: "Unknown",
        Modified_By: "Same Name",
      },
    ]);
    expect(job.counts).toMatchObject({ created: 1, errors: 0, warnings: 2 });
    expect(job.rows).toEqual([
      { row: 2, outcome: "warning", code: "actor_defaulted", field: "Created_By" },
      { row: 2, outcome: "warning", code: "actor_defaulted", field: "Modified_By" },
    ]);
    expect(await contactByEmail(s.records, "warn@example.test")).toMatchObject({
      Created_By: s.ctx.userId,
      Modified_By: s.ctx.userId,
    });
  });

  it("stores source actors on notes and activities", async () => {
    const member = { id: "former-member", name: "Former Member" };
    const s = setup({ userNames: async () => new Map([[member.id, member.name]]) });
    const lead = await s.records.create("Leads", { Last_Name: "Parent", Company: "Example" });
    const actors = { Created_By: member.id, Modified_By: member.name };
    const note = await s.run("Notes", [
      { Note_Content: "Imported note", Parent_Id: lead.id, $se_module: "Leads", ...actors },
    ]);
    const task = await s.run("Tasks", [{ Subject: "Imported task", ...actors }]);
    expect(note.counts.created).toBe(1);
    expect(task.counts.created).toBe(1);
    for (const [module, fields] of [
      ["Notes", { Note_Content: "Imported note" }],
      ["Tasks", { Subject: "Imported task" }],
    ] as const) {
      const view = (await s.records.listViews(module)).find((item) => item.isDefault);
      const { records } = await s.records.list(module, {
        viewId: view?.id ?? "",
        page: 1,
        perPage: 100,
      });
      expect(records).toContainEqual(
        expect.objectContaining({
          fields: expect.objectContaining({
            ...fields,
            Created_By: member.id,
            Modified_By: member.id,
          }),
        }),
      );
    }
  });
});

describe("importing custom auto numbers", () => {
  const numberField = {
    ...fieldBase,
    apiName: "Customer_Code",
    label: "Customer Code",
    dataType: "autonumber" as const,
    readOnly: true,
    maxLength: 8,
    autoNumber: { prefix: "C-", start: 7, suffix: "/X" },
  };

  it("preserves text, advances the sequence, and replaces duplicates with the next number", async () => {
    const s = setup();
    await addTestFields(s.ctx, "Accounts", [numberField]);
    const existing = await s.records.create("Accounts", { Account_Name: "Existing code" });
    const binned = await s.records.create("Accounts", { Account_Name: "Deleted code" });
    await s.records.delete("Accounts", [binned.id]);
    expect(existing.fields.Customer_Code).toBe("C-7/X");
    const preview = await s.preview(
      "Accounts",
      ["Account Name", "Customer Code"],
      [["Imported", "C-100/X"]],
    );
    expect(preview.suggestedMapping.map(({ field }) => field)).toEqual([
      "Account_Name",
      "Customer_Code",
    ]);
    const job = await s.run("Accounts", [
      { Account_Name: "Import high", Customer_Code: " C-100/X " },
      { Account_Name: "Import low", Customer_Code: "C-2/X" },
      { Account_Name: "Import text", Customer_Code: " legacy-code " },
      { Account_Name: "Import empty", Customer_Code: "" },
      { Account_Name: "Import existing", Customer_Code: "C-7/X" },
      { Account_Name: "Import binned", Customer_Code: "C-8/X" },
      { Account_Name: "Import repeated", Customer_Code: "C-100/X" },
    ]);
    expect(job.counts).toMatchObject({ created: 7, errors: 0, warnings: 3 });
    expect(job.rows).toEqual(
      [6, 7, 8].map((row) => ({
        row,
        outcome: "warning",
        code: "auto_number_replaced",
        field: "Customer_Code",
      })),
    );
    const query = { viewId: "all-accounts", page: 1, perPage: 100 } as const;
    const numbers = async () =>
      Object.fromEntries(
        (await s.records.list("Accounts", query)).records
          .filter(({ fields }) => String(fields.Account_Name).startsWith("Import "))
          .map(({ fields }) => [String(fields.Account_Name), fields.Customer_Code]),
      );
    expect(await numbers()).toEqual({
      "Import high": "C-100/X",
      "Import low": "C-2/X",
      "Import text": "legacy-c",
      "Import empty": "C-101/X",
      "Import existing": "C-102/X",
      "Import binned": "C-103/X",
      "Import repeated": "C-104/X",
    });
    expect((await s.service.undoImport(s.ctx, job.id)).status).toBe("undone");
    expect(await numbers()).toEqual({});
    const next = await s.records.create("Accounts", { Account_Name: "Next code" });
    expect(next.fields.Customer_Code).toBe("C-105/X");
  });

  it("ignores the column on update without advancing the counter", async () => {
    const s = setup();
    await addTestFields(s.ctx, "Accounts", [numberField]);
    const { id } = await s.records.create("Accounts", { Account_Name: "Existing" });
    const job = await s.run(
      "Accounts",
      [{ Account_Name: "Existing", Customer_Code: "C-900/X", Description: "Updated" }],
      { mode: "update" },
    );
    expect(job.counts).toMatchObject({ updated: 1, errors: 0 });
    expect(job.rows).toEqual([]);
    expect((await s.records.get("Accounts", id)).fields).toMatchObject({
      Customer_Code: "C-7/X",
      Description: "Updated",
    });
    const error = { code: "validation", fieldErrors: { Customer_Code: expect.any(Array) } };
    await expect(
      s.records.update("Accounts", id, { Customer_Code: "C-900/X" }),
    ).rejects.toMatchObject(error);
    await expect(
      s.records.create("Accounts", { Account_Name: "Manual", Customer_Code: "C-900/X" }),
    ).rejects.toMatchObject(error);
    const next = await s.records.create("Accounts", { Account_Name: "Next code" });
    expect(next.fields.Customer_Code).toBe("C-8/X");
  });
});

describe("second round of real-data import behaviour", () => {
  it("keeps the source Created Time and Modified Time and rejects other formats with a warning", async () => {
    const s = setup();
    const job = await s.run("Contacts", [
      {
        Last_Name: "Örnek G",
        Email: "g@example.test",
        Created_Time: "04.03.2025 14:22",
        Modified_Time: "2025-03-05T08:00:00+03:00",
      },
      { Last_Name: "Örnek H", Email: "h@example.test", Created_Time: "not a date" },
    ]);
    expect(job.counts).toMatchObject({ created: 2, errors: 0, warnings: 1 });
    const kept = await contactByEmail(s.records, "g@example.test");
    // No offset: read in the default zone (Europe/Istanbul, UTC+3).
    expect(kept.Created_Time).toBe("2025-03-04T11:22:00.000Z");
    expect(kept.Modified_Time).toBe("2025-03-05T05:00:00.000Z");
    expect(job.rows).toEqual([
      { row: 3, outcome: "warning", code: "value_cleared", field: "Created_Time" },
    ]);
  });

  it("stores any text in a state or province field", async () => {
    const s = setup();
    const job = await s.run("Accounts", [
      { Account_Name: "Örnek Firma D", Billing_State: "Örnek İl / Bölge", Shipping_State: "Kuzey" },
    ]);
    expect(job.counts).toMatchObject({ created: 1, errors: 0 });
    expect(job.counts.warnings).toBeUndefined();
  });

  it.each([
    ["Contacts", "Account_Name", "Accounts", { Account_Name: "Örnek Firma" }],
    ["Products", "Vendor_Name", "Vendors", { Vendor_Name: "Örnek Tedarikçi" }],
  ] as const)(
    "%s find their %s by name whatever the module is called",
    async (module, field, target, fields) => {
      const s = setup();
      const parent = await s.records.create(target, fields);
      const [name = ""] = Object.values(fields);
      const getModule = s.records.getModule.bind(s.records);
      vi.spyOn(s.records, "getModule").mockImplementation(async (asked, options) => {
        const metadata = await getModule(asked, options);
        return asked === target
          ? { ...metadata, singularLabel: "Şirket", pluralLabel: "Şirketler" }
          : metadata;
      });
      const own = module === "Contacts" ? "Last_Name" : "Product_Name";
      const job = await s.run(module, [
        { [own]: "Exact", [field]: name },
        { [own]: "Approximate", [field]: name.toUpperCase() },
      ]);
      expect(job.counts).toMatchObject({ created: 2, errors: 0 });
      expect(job.counts.warnings).toBeUndefined();
      const exported = await s.service.runExport(s.ctx, {
        module,
        fields: { include: [own, field] },
      });
      const csv = parseCsv(
        await csvBytes((await s.service.downloadExport(s.ctx, exported.id)).body),
        { charset: "UTF-8", maxColumns: 10, maxRows: 5000 },
      );
      const imported = csv.rows.filter((row) => row.some((cell) => cell === parent.id));
      expect(imported.map((row) => row.filter((cell) => cell === name))).toEqual([[name], [name]]);
    },
  );

  it("exports every record of a module whose new name is that of a filtered view", async () => {
    const s = setup();
    for (const Status of ["Active", "Planning"])
      await s.records.create("Campaigns", { Campaign_Name: Status, Type: "Webinar", Status });
    const getModule = s.records.getModule.bind(s.records);
    vi.spyOn(s.records, "getModule").mockImplementation(async (asked, options) => ({
      ...(await getModule(asked, options)),
      pluralLabel: "Active Campaigns",
    }));
    const { rowCount } = await s.service.runExport(s.ctx, { module: "Campaigns", fields: "all" });
    expect(rowCount).toBe(await s.records.count("Campaigns", { viewId: "all-campaigns" }));
  });

  it("takes at most one salutation off a typed name", async () => {
    const s = setup();
    const named = await s.records.create("Contacts", { First_Name: "Dr", Last_Name: "T001" });
    const other = await s.records.create("Contacts", { Last_Name: "T001" });
    const account = await s.records.create("Accounts", { Account_Name: "A" });
    const deal = (Contact_Name: string) => ({
      ...{ Deal_Name: Contact_Name, Closing_Date: "2026-12-01", Stage: "Qualification" },
      ...{ Account_Name: account.id, Contact_Name },
    });
    const job = await s.run("Deals", ["Mr. Dr T001", "Dr T001", "Mr. T001"].map(deal));
    expect(job.rows).toEqual([]);
    const view = (await s.records.listViews("Deals")).find((item) => item.isDefault);
    const { records } = await s.records.list("Deals", {
      viewId: view?.id ?? "",
      page: 1,
      perPage: 10,
    });
    const linked = records.map(({ fields }) => [fields.Deal_Name, fields.Contact_Name]);
    expect(Object.fromEntries(linked)).toMatchObject({
      "Mr. Dr T001": { id: named.id },
      "Dr T001": { id: named.id },
      "Mr. T001": { id: other.id },
    });
  });

  it("sees everybody of the same name before it picks the one of the account", async () => {
    const s = setup();
    const accounts = await Promise.all(
      ["A", "B", "C"].map((name) => s.records.create("Accounts", { Account_Name: name })),
    );
    const at = (index: number) => ({ module: "Accounts", id: accounts[index]?.id ?? "" });
    const contact = (index: number) =>
      s.records.create("Contacts", { Last_Name: "Örnek", Account_Name: at(index) });
    await contact(0);
    for (let more = 0; more < 99; more++) await contact(1);
    await contact(0);
    const only = await contact(2);
    const job = await s.run(
      "Tasks",
      ["A", "C"].map((What_Id) => ({ Subject: What_Id, What_Id, Who_Id: "Örnek" })),
    );
    expect(job.rows).toEqual([
      { row: 2, outcome: "warning", code: "multiple_matches", field: "Who_Id" },
    ]);
    const view = (await s.records.listViews("Tasks")).find((item) => item.isDefault);
    const { records } = await s.records.list("Tasks", {
      viewId: view?.id ?? "",
      page: 1,
      perPage: 10,
    });
    const linked = records.find(({ fields }) => fields.Subject === "C");
    expect(linked?.fields.Who_Id).toMatchObject({ id: only.id });
  });

  it("takes only the choices of the salutation for one, never a surname or a company", async () => {
    const s = setup();
    const person = await s.records.create("Contacts", { First_Name: "Dr", Last_Name: "Örnek" });
    await s.records.create("Contacts", { Last_Name: "Örnek" });
    const account = await s.records.create("Accounts", { Account_Name: "Oetker" });
    const deals = await s.run("Deals", [
      {
        Deal_Name: "Whole name",
        Closing_Date: "2026-12-01",
        Stage: "Qualification",
        Account_Name: account.id,
        Contact_Name: "DR ÖRNEK",
      },
    ]);
    expect(deals.rows).toEqual([]);
    const view = (await s.records.listViews("Deals")).find((item) => item.isDefault);
    const { records } = await s.records.list("Deals", {
      viewId: view?.id ?? "",
      page: 1,
      perPage: 10,
      filters: { field: "Deal_Name", comparator: "equal", value: "Whole name" },
    });
    expect(records[0]?.fields.Contact_Name).toMatchObject({ id: person.id });
    const contacts = await s.run("Contacts", [{ Last_Name: "Yeni", Account_Name: "Dr. Oetker" }]);
    expect(contacts.rows).toEqual([
      { row: 2, outcome: "warning", code: "not_found", field: "Account_Name" },
    ]);
  });

  it("finds a contact by full name ignoring salutation, case and diacritics", async () => {
    // The choices of the salutation field in every language, as the application names them.
    const s = setup({
      locale: async () => ({
        ...englishLocale,
        optionLabels: (_module, _field, option) => (option.storedValue === "Mrs." ? ["Bayan"] : []),
      }),
    });
    const person = await s.records.create("Contacts", { First_Name: "Ayşe", Last_Name: "Örnek" });
    const account = await s.records.create("Accounts", { Account_Name: "Örnek Firma E" });
    const job = await s.run("Deals", [
      ...["Bayan Ayşe Örnek", "ayse ornek", "Ms. AYŞE  ÖRNEK"].map((name, index) => ({
        Deal_Name: `Fırsat ${index}`,
        Closing_Date: "2026-12-01",
        Stage: "Qualification",
        Account_Name: account.id,
        Contact_Name: name,
      })),
    ]);
    expect(job.counts).toMatchObject({ created: 3, errors: 0 });
    expect(job.counts.warnings).toBeUndefined();
    expect(person.id).toBeTruthy();
  });

  it("leaves an unknown contact empty with a warning on a deal", async () => {
    const s = setup();
    const account = await s.records.create("Accounts", { Account_Name: "Örnek Firma F" });
    const job = await s.run("Deals", [
      {
        Deal_Name: "Fırsat X",
        Account_Name: account.id,
        Closing_Date: "2026-12-01",
        Stage: "Qualification",
        Contact_Name: "Yok Kişi",
      },
    ]);
    expect(job.counts).toMatchObject({ created: 1, errors: 0, warnings: 1 });
    expect(job.rows).toEqual([
      { row: 2, outcome: "warning", code: "not_found", field: "Contact_Name" },
    ]);
  });

  it("imports with the id columns of a reference ignored when the name column exists", async () => {
    const s = setup();
    const preview = await s.preview(
      "Contacts",
      ["Last_Name", "Account Name", "Account Name.id", "Owner", "Owner.id"],
      [["Örnek", "", "ref-1", "Example User", "ref-2"]],
    );
    expect(preview.suggestedMapping.map((item) => item.field)).toEqual([
      "Last_Name",
      "Account_Name",
      null,
      "Owner",
      null,
    ]);
  });
});

describe("picklist round trip", () => {
  it("exports the display label and imports it back to the stored value", async () => {
    const s = setup();
    await s.run("Contacts", [
      { Last_Name: "Örnek I", Email: "i@example.test", Lead_Source: "OnlineStore" },
    ]);
    const exported = await s.service.runExport(s.ctx, { module: "Contacts", fields: "all" });
    const body = await csvBytes((await s.service.downloadExport(s.ctx, exported.id)).body);
    const csv = parseCsv(body, {
      charset: "UTF-8",
      maxColumns: 500,
      maxRows: 5000,
    });
    const row = csv.rows.find((item) => item.includes("i@example.test"));
    expect(row?.[csv.headers.indexOf("Lead Source")]).toBe("Online Store");
    const again = await s.service.previewImport(s.ctx, "Contacts", {
      name: "again.csv",
      charset: "UTF-8",
      bytes: body,
    });
    const mapped = again.suggestedMapping.map((item) => item.field);
    expect(mapped).toContain("Lead_Source");
    expect(mapped).toContain("Email");
  });
});

describe("export and import round trip", () => {
  it.each(["Leads", "Contacts"] as const)(
    "%s come back from their own export with the suggested mapping",
    async (module) => {
      const s = setup();
      const input = {
        Salutation: "Mr.",
        First_Name: "Işıl",
        Last_Name: "Örnek Yılmaz",
        Email: "own-export@example.test",
        ...(module === "Leads" ? { Company: "Synthetic Company" } : {}),
      };
      const created = await s.records.create(module, input);
      const exported = await s.service.runExport(s.ctx, {
        module,
        fields: "all",
        ids: [created.id],
      });
      const { body } = await s.service.downloadExport(s.ctx, exported.id);
      await s.records.delete(module, [created.id]);

      const preview = await s.service.previewImport(s.ctx, module, {
        name: "own.csv",
        charset: "UTF-8",
        bytes: await csvBytes(body),
      });
      const job = await s.service.runImport(s.ctx, module, preview.uploadId, {
        mode: "add",
        ignoreEmptyOnUpdate: false,
        mapping: preview.suggestedMapping,
        defaults: [],
      });
      expect(job.rows.filter((row) => row.outcome !== "warning")).toEqual([]);
      expect(job.counts).toMatchObject({ created: 1, updated: 0, skipped: 0, errors: 0 });
      const view = (await s.records.listViews(module)).find((item) => item.isDefault);
      const { records } = await s.records.list(module, {
        viewId: view?.id ?? "",
        page: 1,
        perPage: 10,
        filters: { field: "Email", comparator: "equal", value: input.Email },
      });
      expect(records[0]?.fields).toMatchObject({
        ...input,
        Full_Name: created.fields.Full_Name,
      });
    },
  );
});

describe("source stage fidelity", () => {
  it("imports stage keys and expanded labels and exports their canonical stage keys", async () => {
    const s = setup();
    const account = await s.records.create("Accounts", { Account_Name: "Synthetic Stage Parent" });
    const stages = [
      "Id. Decision Makers",
      "Identify Decision Makers",
      "Closed Lost",
      "Closed Lost to Competition",
    ];
    const job = await s.run(
      "Deals",
      stages.map((Stage, i) => ({
        Deal_Name: `Synthetic stage ${i}`,
        Closing_Date: "2026-12-01",
        Account_Name: account.id,
        Stage,
      })),
    );
    expect(job.counts).toEqual({ created: 4, updated: 0, skipped: 0, errors: 0 });
    const exported = await s.service.runExport(s.ctx, {
      module: "Deals",
      fields: { include: ["Deal_Name", "Stage"] },
    });
    const csv = parseCsv(
      await csvBytes((await s.service.downloadExport(s.ctx, exported.id)).body),
      {
        charset: "UTF-8",
        maxColumns: 10,
        maxRows: 5000,
      },
    );
    expect(
      csv.rows
        .filter((row) => row[1]?.startsWith("Synthetic stage"))
        .map((row) => row[2])
        .sort(),
    ).toEqual(
      [
        "Id. Decision Makers",
        "Id. Decision Makers",
        "Closed Lost",
        "Closed Lost to Competition",
      ].sort(),
    );
  });
});

describe("history beyond the process", () => {
  /** Two services on one store: the second one is the server after a restart. */
  function restartable(change: Partial<TransferStore> = {}) {
    let time = Date.parse("2026-12-01T08:00:00Z");
    const kept = createMemoryTransferStore();
    const shared = { files: createMemoryExportFiles(), now: () => new Date(time) };
    const s = setup({ ...shared, store: { ...kept, ...change } });
    const again = createTransferService({ ...s.deps, ...shared, store: kept });
    return { ...s, kept, again, files: shared.files, pass: (ms: number) => (time += ms) };
  }
  const count = async (s: { records: RecordService }) =>
    (await s.records.list("Contacts", { viewId: "all-contacts", page: 1, perPage: 100 })).records
      .length;

  it("undoes an import and downloads an export after a restart, with the same checks", async () => {
    const s = restartable();
    const before = await count(s);
    const job = await s.run("Contacts", [{ Last_Name: "One" }, { Last_Name: "Two" }]);
    const exported = await s.service.runExport(s.ctx, {
      module: "Contacts",
      ids: [],
      fields: { include: ["Last_Name"] },
    });
    expect(await s.again.listImports(s.ctx)).toEqual([job]);
    expect(await s.again.listExports(s.ctx)).toEqual([exported]);
    const file = await s.again.downloadExport(s.ctx, exported.id);
    expect(new TextDecoder().decode(await csvBytes(file.body))).toContain("Last Name");
    s.authorize.mockRejectedValue(new ForbiddenError());
    await expect(s.again.downloadExport(s.ctx, exported.id)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(s.again.undoImport(s.ctx, job.id)).rejects.toMatchObject({ code: "forbidden" });
    s.authorize.mockResolvedValue(undefined);
    expect(await s.again.undoImport(s.ctx, job.id)).toMatchObject({
      status: "undone",
      undoable: false,
    });
    expect(await count(s)).toBe(before);
    await expect(s.service.undoImport(s.ctx, job.id)).rejects.toMatchObject({
      code: "not_undoable",
    });
  });

  it("shows an import whose server died before its records were stored as interrupted", async () => {
    let release = () => {};
    const s = restartable({
      prepareImport: () => new Promise((_, reject) => (release = () => reject(new Error("gone")))),
    });
    const running = s.run("Contacts", [{ Last_Name: "One" }]);
    running.catch(() => undefined);
    await vi.waitFor(async () =>
      expect(await s.again.listImports(s.ctx)).toMatchObject([{ status: "running" }]),
    );
    s.pass(TRANSFER_LEASE_MS);
    expect(await s.again.listImports(s.ctx)).toMatchObject([
      { status: "failed", code: "interrupted", undoable: false },
    ]);
    release();
    await expect(running).rejects.toThrow("gone");
  });

  it("finds the result of an import whose server died after its records were stored", async () => {
    const s = restartable({ completeImport: async () => {} });
    const job = await s.run("Contacts", [{ Last_Name: "One" }]);
    expect(await s.again.listImports(s.ctx)).toMatchObject([
      { status: "running", undoable: false },
    ]);
    s.pass(TRANSFER_LEASE_MS);
    expect(await s.again.listImports(s.ctx)).toEqual([job]);
    expect((await s.again.undoImport(s.ctx, job.id)).status).toBe("undone");
  });

  describe("when the database fails", () => {
    const refused = () => Object.assign(new Error("shutting down"), { code: "57P01" });
    const lost = () =>
      Object.assign(new Error("lost"), {
        name: "RecordStoreUnknownOutcomeError",
        cause: refused(),
      });
    /** The records as PostgreSQL keeps them: a mark says whether the rows were stored. */
    function failing(change: Partial<TransferStore> = {}) {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const s = restartable(change);
      const marks = { stored: false };
      s.records.unitStored = async () => marks.stored;
      s.records.markUnit = async () => {};
      const unit = (work: (run: () => Promise<unknown>) => Promise<never>) => {
        s.records.atomically = ((run: () => Promise<unknown>) => work(run)) as never;
      };
      return { ...s, marks, unit };
    }
    const settings: ImportSettings = {
      mode: "add",
      ignoreEmptyOnUpdate: false,
      mapping: [{ field: "Last_Name", column: 0 }],
      defaults: [],
    };

    it("says to try again and takes the same file again", async () => {
      const s = failing();
      const { uploadId } = await s.preview("Contacts", ["Last_Name"], [["One"]]);
      s.unit(async () => {
        throw refused();
      });
      await expect(
        s.service.runImport(s.ctx, "Contacts", uploadId, settings),
      ).rejects.toMatchObject({ code: "database_unavailable" });
      expect(await s.again.listImports(s.ctx)).toMatchObject([
        { status: "failed", code: "stopped" },
      ]);
      s.records.atomically = (run) => run();
      const job = await s.service.runImport(s.ctx, "Contacts", uploadId, settings);
      expect(job.counts.created).toBe(1);
    });

    it("answers with the import when only the answer of the commit was lost", async () => {
      const s = failing();
      s.unit(async (run) => {
        await run();
        s.marks.stored = true;
        throw lost();
      });
      const job = await s.run("Contacts", [{ Last_Name: "One" }]);
      expect(job).toMatchObject({ status: "completed", counts: { created: 1 } });
      expect(await s.again.listImports(s.ctx)).toMatchObject([{ status: "completed" }]);
    });

    it("never calls an import failed whose commit arrives late", async () => {
      const s = failing();
      s.unit(async (run) => {
        await run();
        throw lost();
      });
      await expect(s.run("Contacts", [{ Last_Name: "One" }])).rejects.toMatchObject({
        code: "import_unconfirmed",
      });
      expect(await s.again.listImports(s.ctx)).toMatchObject([{ status: "running" }]);
      s.marks.stored = true;
      s.pass(TRANSFER_LEASE_MS);
      expect(await s.again.listImports(s.ctx)).toMatchObject([{ status: "completed" }]);
    });

    it("says to try again also when the end of an export cannot be stored", async () => {
      const s = failing({
        completeExport: () => Promise.reject(refused()),
        failExport: () => Promise.reject(refused()),
      });
      await expect(
        s.service.runExport(s.ctx, { module: "Contacts", ids: [], fields: "all" }),
      ).rejects.toMatchObject({ code: "database_unavailable" });
      s.pass(TRANSFER_LEASE_MS);
      expect(await s.again.listExports(s.ctx)).toMatchObject([
        { status: "failed", code: "interrupted" },
      ]);
    });
  });

  it("keeps an undo possible when it breaks off", async () => {
    const s = restartable();
    const job = await s.run("Contacts", [{ Last_Name: "One" }]);
    vi.spyOn(s.records, "delete").mockRejectedValueOnce(new Error("disk"));
    await expect(s.service.undoImport(s.ctx, job.id)).rejects.toThrow("disk");
    expect((await s.again.undoImport(s.ctx, job.id)).status).toBe("undone");
  });

  it("notes an export that broke off, and forgets one that was refused", async () => {
    const s = restartable();
    const { id } = await s.records.create("Contacts", { Last_Name: "One" });
    const request = { module: "Contacts" as const, ids: [id], fields: "all" as const };
    s.authorize.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ForbiddenError());
    await expect(s.service.runExport(s.ctx, request)).rejects.toMatchObject({ code: "forbidden" });
    expect(await s.again.listExports(s.ctx)).toEqual([]);
    const create = vi.spyOn(s.files, "create").mockRejectedValueOnce(new Error("disk full"));
    await expect(s.service.runExport(s.ctx, request)).rejects.toThrow("disk full");
    create.mockRestore();
    expect(await s.again.listExports(s.ctx)).toMatchObject([
      { status: "failed", code: "stopped", file: "none", request: { ids: [id], fields: "all" } },
    ]);
  });

  it("keeps no file of an export during which records were deleted for good", async () => {
    const s = restartable();
    const service = createTransferService({
      ...s.deps,
      files: s.files,
      store: {
        ...s.kept,
        completeExport: async (org, ...rest) => {
          await s.again.eraseExportFiles(s.ctx, ["Contacts"]);
          return s.kept.completeExport(org, ...rest);
        },
      },
    });
    const job = await service.runExport(s.ctx, { module: "Contacts", ids: [], fields: "all" });
    expect(job).toMatchObject({ status: "failed", code: "erased", file: "none" });
    expect(await s.files.list(s.ctx.orgId)).toEqual([]);
  });

  it("removes files with their history, unknown files, and says when one is missing", async () => {
    const s = restartable();
    const request = { module: "Contacts" as const, ids: [], fields: "all" as const };
    const first = await s.service.runExport(s.ctx, request);
    const second = await s.service.runExport(s.ctx, request);
    const stray = await s.files.create(s.ctx.orgId, "stray");
    await stray.finish();
    await s.files.remove(s.ctx.orgId, [second.id]);
    await s.again.clean(s.ctx);
    expect(await s.files.list(s.ctx.orgId)).toEqual([first.id]);
    expect((await s.again.listExports(s.ctx)).map(({ file }) => file)).toEqual([
      "missing",
      "stored",
    ]);
    await expect(s.again.downloadExport(s.ctx, second.id)).rejects.toMatchObject({
      code: "not_found",
    });
    s.pass(7 * 86_400_000);
    expect((await s.again.listExports(s.ctx)).map(({ file }) => file)).toEqual([
      "missing",
      "expired",
    ]);
    await s.again.clean(s.ctx);
    expect(await s.files.list(s.ctx.orgId)).toEqual([]);
    expect(await s.again.listExports(s.ctx)).toHaveLength(2);
    s.pass(173 * 86_400_000);
    await s.again.clean(s.ctx);
    expect(await s.again.listExports(s.ctx)).toEqual([]);
  });

  it("erases the files of a module whose records were deleted for good", async () => {
    const s = restartable();
    const contacts = await s.service.runExport(s.ctx, {
      module: "Contacts",
      ids: [],
      fields: "all",
    });
    const accounts = await s.service.runExport(s.ctx, {
      module: "Accounts",
      ids: [],
      fields: "all",
    });
    await s.again.eraseExportFiles(s.ctx, ["Contacts"]);
    expect(await s.files.list(s.ctx.orgId)).toEqual([accounts.id]);
    expect(await s.again.listExports(s.ctx)).toMatchObject([
      { id: accounts.id, file: "stored" },
      { id: contacts.id, file: "erased" },
    ]);
  });
});

describe("job history scope (ADR 0017 §7.3)", () => {
  const actors = async () => [
    { id: "example-user", name: "Example User" },
    { id: "other-user", name: "Other User" },
  ];
  it("shows members only their own jobs unless they manage all data", async () => {
    let manageAll = false;
    const s = setup({ listActors: actors, canManageAll: async () => manageAll });
    const job = await s.run("Contacts", [{ Last_Name: "Example" }]);
    const exported = await s.service.runExport(s.ctx, {
      module: "Contacts",
      ids: [],
      fields: "all",
    });
    const other = { ...s.ctx, userId: "other-user" };
    expect(await s.service.listImports(other)).toEqual([]);
    expect(await s.service.listExports(other)).toEqual([]);
    await expect(s.service.getImport(other, job.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(s.service.undoImport(other, job.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(s.service.downloadExport(other, exported.id)).rejects.toMatchObject({
      code: "not_found",
    });
    manageAll = true;
    const manager = s.service;
    expect((await manager.listImports(other)).map((j) => j.id)).toEqual([job.id]);
    expect((await manager.listExports(other)).map((j) => j.id)).toEqual([exported.id]);
    expect((await manager.getImport(other, job.id)).id).toBe(job.id);
  });
});

describe("organization numbers and zone", () => {
  const numberFormat = () => formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);

  it("reads Turkish-style amounts; malformed ones stay empty with a warning, never another number", async () => {
    const s = setup({ numberFormat });
    const base = await data(s.records, "Deals", "Deal");
    const job = await s.run(
      "Deals",
      ["2.500", "2.500,50", "12,5", "1.23.4", "12.5", "abc"].map((Amount, index) => ({
        ...base,
        Deal_Name: `Deal ${index}`,
        Amount,
      })),
    );
    expect(job.counts).toMatchObject({ created: 6, warnings: 2 });
    const deals = await s.records.list("Deals", {
      viewId: "all-deals",
      page: 1,
      perPage: 100,
      filters: { field: "Deal_Name", comparator: "starts_with", value: "Deal " },
    });
    expect(
      deals.records
        .map((record) => [record.fields.Deal_Name, record.fields.Amount ?? null])
        .filter(([name]) => /^Deal \d$/.test(String(name)))
        .sort(),
    ).toEqual([
      ["Deal 0", 2500],
      ["Deal 1", 2500.5],
      ["Deal 2", 12.5],
      ["Deal 3", null],
      ["Deal 4", 12.5],
      ["Deal 5", null],
    ]);
  });

  it.each([
    ["Europe/Istanbul", "2026-07-15T06:00:00.000Z"],
    ["America/New_York", "2026-07-15T13:00:00.000Z"],
  ])("reads clocks in %s and keeps all-day meetings on their day", async (zone, instant) => {
    const s = setup({ timeZone: () => zone });
    const job = await s.run("Events", [
      {
        Event_Title: "Timed import",
        Meeting_Venue__s: "In-office",
        Start_DateTime: "2026-07-15 09:00:00",
        End_DateTime: "2026-07-15 10:00:00",
        All_day: "false",
      },
      {
        Event_Title: "All-day import",
        Meeting_Venue__s: "In-office",
        Start_DateTime: "2026-07-15 00:00:00",
        End_DateTime: "2026-07-15 23:59:59",
        All_day: "true",
      },
    ]);
    expect(job.counts.created).toBe(2);
    const events = await s.records.list("Events", {
      viewId: "all-meetings",
      page: 1,
      perPage: 100,
    });
    const start = (title: string) =>
      events.records.find((record) => record.fields.Event_Title === title)?.fields.Start_DateTime;
    expect(start("Timed import")).toBe(instant);
    expect(start("All-day import")).toBe("2026-07-15T00:00:00.000Z");
  });

  it("exports every kind of field an organization adds and imports the same file", async () => {
    const turkish = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);
    const s = setup({ numberFormat: async () => turkish, timeZone: async () => "Europe/Istanbul" });
    await addTestFields(s.ctx, "Leads");
    const product = await s.records.create("Products", { Product_Name: "Boiler" });
    const partner = async (Account_Name: string) => ({
      module: "Accounts",
      id: (await s.records.create("Accounts", { Account_Name })).id,
    });
    const values = {
      Note: "N-1",
      Memo: "Two\nlines",
      Mail: "a@example.test",
      Line: "0212 000 00 00",
      Link: "https://example.test",
      Count: 4,
      Ratio: 2.25,
      Share: 12.5,
      Cost: 1250.75,
      Serial: "9007199254740993",
      Checked: false,
      Day: "2026-03-01",
      Moment: "2026-02-28T22:30:00.000Z",
      Choice: "b",
      Choices: ["x", "z"],
      Product: { module: "Products", id: product.id },
      Partners: [await partner("Alpha"), await partner("Beta")],
      Engineer: s.ctx.userId,
    };
    const lead = await s.records.create("Leads", {
      Last_Name: "Original",
      Company: "Example",
      ...values,
    });
    const include = ["Last_Name", "Company", ...everyField.map((field) => field.apiName)];
    const job = await s.service.runExport(s.ctx, {
      module: "Leads",
      ids: [lead.id],
      fields: { include },
    });
    const file = await s.service.downloadExport(s.ctx, job.id);
    const { headers, rows } = parseCsv(await csvBytes(file.body), {
      charset: "UTF-8",
      maxColumns: 200,
      maxRows: 10,
    });
    const row = Object.fromEntries(headers.map((name, index) => [name, rows[0]?.[index]]));
    expect(row).toMatchObject({
      Share: "12,5",
      Choice: "b label",
      Choices: "x label;z label",
      Product: "Boiler",
      Partners: "Alpha; Beta",
      Engineer: "Example User",
      Number: "K-7/26",
    });

    const upload = await s.preview(
      "Leads",
      [...headers],
      rows.map((cells) => [...cells]),
    );
    const suggested = new Map(upload.suggestedMapping.map((item) => [item.column, item.field]));
    const imported = await s.service.runImport(s.ctx, "Leads", upload.uploadId, {
      mode: "add",
      matchField: "Email",
      ignoreEmptyOnUpdate: false,
      mapping: headers.map((name, column) => ({
        column,
        // The first column is the record's own number, and the note is unique.
        field: column === 0 || name === "Note" ? null : (suggested.get(column) ?? null),
      })),
      defaults: [{ field: "Note", value: "N-2" }],
    });
    expect(imported.rows).toEqual([
      { row: 2, outcome: "warning", code: "auto_number_replaced", field: "Number" },
    ]);
    expect(imported.counts.created).toBe(1);
    const copy = (
      await s.records.list("Leads", {
        viewId: "all-leads",
        page: 1,
        perPage: 10,
        filters: { field: "Note", comparator: "equal", value: "N-2" },
      })
    ).records[0];
    expect(copy?.fields).toMatchObject({ ...values, Note: "N-2", Number: "K-8/26" });
  });

  it("writes the names of files and never takes them from a file", async () => {
    const s = setup();
    await addTestFields(
      s.ctx,
      "Leads",
      everyField.filter((field) => field.apiName === "Papers"),
    );
    const known = ["offer.pdf", "plan.pdf"].map((name) => ({
      ...{ id: `file-${name}`, name, size: 1, type: "application/pdf" },
    }));
    const lead = await createFixtureRecordService(s.ctx, {
      uploadedFiles: async () => known,
    }).create("Leads", { Last_Name: "Files", Company: "Example", Papers: known });
    const job = await s.service.runExport(s.ctx, {
      ...{ module: "Leads", ids: [lead.id] },
      fields: { include: ["Last_Name", "Company", "Papers"] },
    });
    const file = await s.service.downloadExport(s.ctx, job.id);
    const { headers, rows } = parseCsv(await csvBytes(file.body), {
      ...{ charset: "UTF-8", maxColumns: 200, maxRows: 10 },
    });
    const at = headers.indexOf("Papers");
    expect(rows[0]?.[at]).toBe("offer.pdf, plan.pdf");
    const upload = await s.preview("Leads", [...headers], [[...(rows[0] ?? [])]]);
    expect(upload.suggestedMapping[at]?.field).toBeNull();
  });

  it("leaves out linked records that are not all known", async () => {
    const s = setup();
    await addTestFields(
      s.ctx,
      "Leads",
      everyField.filter((field) => field.apiName === "Partners"),
    );
    await s.records.create("Accounts", { Account_Name: "Alpha" });
    const result = await s.run("Leads", [
      { Last_Name: "Known", Company: "Example", Partners: "alpha;" },
      { Last_Name: "Unknown", Company: "Example", Partners: "Alpha; Nobody" },
    ]);
    expect(result.rows.map(({ field, code }) => ({ field, code }))).toEqual([
      { field: "Partners", code: "not_found" },
    ]);
  });

  it("reads multi-select cells, clears unknown options and finds records by a unique number", async () => {
    const s = setup();
    await addTestFields(s.ctx, "Leads", [
      ...everyField.filter((field) => ["Choices", "Engineer"].includes(field.apiName)),
      { ...fieldBase, apiName: "Code", label: "Code", dataType: "integer", unique: true },
      {
        ...fieldBase,
        apiName: "Must",
        label: "Must",
        dataType: "text",
        required: true,
        defaultValue: "given",
      },
    ]);
    const lead = (extra: Record<string, string>) => ({
      Last_Name: "Lead",
      Company: "Example",
      ...extra,
    });
    const first = await s.run("Leads", [
      lead({ Code: "1", Choices: "X label, y", Engineer: "Nobody" }),
      lead({ Code: "2", Choices: "x;unknown", Engineer: "" }),
    ]);
    expect(first.counts).toMatchObject({ created: 2, errors: 0, warnings: 2 });
    expect(first.rows.map(({ field, code }) => ({ field, code }))).toEqual([
      // A person who is not known is not replaced by whoever imports the file.
      { field: "Engineer", code: "not_found" },
      { field: "Choices", code: "value_cleared" },
    ]);
    await s.run("Leads", [{ Code: "1", Company: "Changed" }], {
      mode: "update",
      matchField: "Code",
    });
    const { records } = await s.records.list("Leads", {
      viewId: "all-leads",
      page: 1,
      perPage: 10,
      filters: { field: "Code", comparator: "is_not_empty", value: null },
      sort: { field: "Code", order: "asc" },
    });
    expect(records.map(({ fields }) => [fields.Company, fields.Choices, fields.Must])).toEqual([
      ["Changed", ["x", "y"], "given"],
      ["Example", null, "given"],
    ]);
  });
});
