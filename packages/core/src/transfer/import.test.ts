import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { addTestFields, fieldBase } from "../customization/test-fields";
import { AppError, ValidationError } from "../errors";
import { DOTTED_DAY_FIRST_FORMAT } from "../format";
import type { FieldDefinition, ModuleMetadata } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import type { OrgContext } from "../tenancy/types";
import type { Upload } from "./history";
import {
  defaultMatch,
  importRows,
  matchFields,
  normalizeHeader,
  parseSourceDay,
  parseSourceTime,
  validateMapping,
  writable,
} from "./import";
import { textRow, workbook } from "./test-files";
import type { ImportJob, ImportSettings, TransferDependencies, TransferModule } from "./types";
import { readXlsx } from "./xlsx-read";

function makeField(overrides: Partial<FieldDefinition> & { apiName: string }): FieldDefinition {
  return {
    label: overrides.apiName,
    dataType: "text",
    required: false,
    readOnly: false,
    unique: false,
    massUpdate: true,
    views: {
      view: true,
      create: true,
      edit: true,
      quickCreate: false,
    },
    ...overrides,
  };
}

function makeMetadata(
  module: TransferModule = "Leads",
  fields: FieldDefinition[] = [],
): ModuleMetadata {
  return {
    apiName: module,
    singularLabel: module.slice(0, -1),
    pluralLabel: module,
    businessCardFields: [],
    fields,
    layout: [],
  };
}

function makeUpload(headers: string[] = ["Email", "Last_Name"], rows: string[][] = []): Upload {
  return {
    id: "upload-1",
    userId: "user-1",
    module: "Leads",
    fileName: "test.csv",
    headers,
    rows,
    at: Date.now(),
  };
}

function makeSettings(overrides: Partial<ImportSettings> = {}): ImportSettings {
  return {
    mode: "add",
    ignoreEmptyOnUpdate: false,
    mapping: [],
    defaults: [],
    ...overrides,
  };
}

function expectValidationError(fn: () => unknown, key: string) {
  try {
    fn();
    expect.unreachable("expected ValidationError to be thrown");
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toHaveProperty(key);
  }
}

function expectAppError(fn: () => unknown, code: string) {
  try {
    fn();
    expect.unreachable(`expected AppError with code "${code}" to be thrown`);
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
  }
}

describe("normalizeHeader", () => {
  it("lower-cases and removes spaces and underscores", () => {
    expect(normalizeHeader("First_Name")).toBe("firstname");
    expect(normalizeHeader("first name")).toBe("firstname");
    expect(normalizeHeader("FIRSTNAME")).toBe("firstname");
    expect(normalizeHeader("  Email_Address  ")).toBe("emailaddress");
    expect(normalizeHeader("Account_Owner_Name")).toBe("accountownername");
    expect(normalizeHeader("A_B C_d")).toBe("abcd");
    expect(normalizeHeader("")).toBe("");
  });
});

describe("writable", () => {
  it("returns false for readOnly fields", () => {
    const field = makeField({
      apiName: "Formula_Field",
      readOnly: true,
      views: { view: true, create: true, edit: true, quickCreate: true },
    });
    expect(writable(field)).toBe(false);
  });

  it("returns false for managed fields", () => {
    const managedNames = [
      "id",
      "Created_By",
      "Modified_By",
      "Created_Time",
      "Modified_Time",
      "Locked__s",
    ];
    for (const name of managedNames) {
      const field = makeField({
        apiName: name,
        readOnly: false,
        views: { view: true, create: true, edit: true, quickCreate: true },
      });
      expect(writable(field)).toBe(false);
    }
  });

  it("returns false for fields with neither views.create nor views.edit", () => {
    const field = makeField({
      apiName: "View_Only",
      readOnly: false,
      views: { view: true, create: false, edit: false, quickCreate: false },
    });
    expect(writable(field)).toBe(false);
  });

  it("returns true otherwise when create or edit view is enabled and not managed/readOnly", () => {
    const createOnly = makeField({
      apiName: "Create_Only",
      readOnly: false,
      views: { view: true, create: true, edit: false, quickCreate: false },
    });
    expect(writable(createOnly)).toBe(true);

    const editOnly = makeField({
      apiName: "Edit_Only",
      readOnly: false,
      views: { view: true, create: false, edit: true, quickCreate: false },
    });
    expect(writable(editOnly)).toBe(true);

    const both = makeField({
      apiName: "Standard_Field",
      readOnly: false,
      views: { view: true, create: true, edit: true, quickCreate: false },
    });
    expect(writable(both)).toBe(true);
  });
});

describe("matchFields", () => {
  it("offers no field whose value is behind a mask", () => {
    const leadMeta = makeMetadata("Leads", [makeField({ apiName: "Email", label: "Email" })]);
    const masked = (open: boolean) => ({
      ...leadMeta,
      fields: leadMeta.fields.map((field) =>
        field.apiName === "Email" ? { ...field, masked: { type: "email" as const, open } } : field,
      ),
    });
    const names = (open: boolean) => matchFields(masked(open), "Leads").map(({ field }) => field);
    expect(names(true)).toContain("Email");
    expect(names(false)).toEqual(["id"]);
  });

  it("always starts with id and contains unique fields and module default match field", () => {
    const emailField = makeField({ apiName: "Email", label: "Email", unique: false });
    const lastNameField = makeField({ apiName: "Last_Name", label: "Last Name", unique: false });
    const leadMeta = makeMetadata("Leads", [lastNameField, emailField]);

    expect(matchFields(leadMeta, "Leads")).toEqual([
      { field: "id", label: "Record Id" },
      { field: "Email", label: "Email" },
    ]);
  });

  it("includes unique fields and default match field in metadata order without duplicates when default is unique", () => {
    const emailField = makeField({ apiName: "Email", label: "Email", unique: true });
    const taxIdField = makeField({ apiName: "Tax_Id", label: "Tax Id", unique: true });
    const lastNameField = makeField({ apiName: "Last_Name", label: "Last Name", unique: false });

    // Metadata order: Tax_Id before Email
    const metaTaxFirst = makeMetadata("Leads", [taxIdField, lastNameField, emailField]);
    expect(matchFields(metaTaxFirst, "Leads")).toEqual([
      { field: "id", label: "Record Id" },
      { field: "Tax_Id", label: "Tax Id" },
      { field: "Email", label: "Email" },
    ]);

    // Metadata order: Email before Tax_Id, Email is unique so it must not duplicate
    const metaEmailFirst = makeMetadata("Leads", [emailField, lastNameField, taxIdField]);
    expect(matchFields(metaEmailFirst, "Leads")).toEqual([
      { field: "id", label: "Record Id" },
      { field: "Email", label: "Email" },
      { field: "Tax_Id", label: "Tax Id" },
    ]);
  });

  it("supports default match fields for Contacts, Accounts and Deals", () => {
    const contactsMeta = makeMetadata("Contacts", [
      makeField({ apiName: "Email", label: "Contact Email" }),
    ]);
    expect(matchFields(contactsMeta, "Contacts")).toEqual([
      { field: "id", label: "Record Id" },
      { field: "Email", label: "Contact Email" },
    ]);

    const accountsMeta = makeMetadata("Accounts", [
      makeField({ apiName: "Account_Name", label: "Account Name" }),
    ]);
    expect(matchFields(accountsMeta, "Accounts")).toEqual([
      { field: "id", label: "Record Id" },
      { field: "Account_Name", label: "Account Name" },
    ]);

    const dealsMeta = makeMetadata("Deals", [
      makeField({ apiName: "Deal_Name", label: "Deal Name" }),
    ]);
    expect(matchFields(dealsMeta, "Deals")).toEqual([
      { field: "id", label: "Record Id" },
      { field: "Deal_Name", label: "Deal Name" },
    ]);
  });
});

describe("validateMapping", () => {
  const email = makeField({ apiName: "Email", label: "Email", required: true, unique: true });
  const lastName = makeField({ apiName: "Last_Name", label: "Last Name", required: true });
  const company = makeField({ apiName: "Company", label: "Company", required: false });
  const readOnlyField = makeField({
    apiName: "Auto_Number",
    label: "Auto Number",
    readOnly: true,
  });
  const defaultLeadMeta = makeMetadata("Leads", [email, lastName, company, readOnlyField]);
  const defaultUpload = makeUpload(["Email", "Last Name", "Company"]);

  it("throws ValidationError with key mode for invalid mode", () => {
    const settings = makeSettings({
      mode: "invalid" as unknown as ImportSettings["mode"],
      mapping: [
        { column: 0, field: "Email" },
        { column: 1, field: "Last_Name" },
      ],
    });
    expectValidationError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, settings),
      "mode",
    );
  });

  it("throws ValidationError with key mapping when column is out of range", () => {
    const settings = makeSettings({
      mapping: [{ column: 5, field: "Email" }],
    });
    expectValidationError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, settings),
      "mapping",
    );
  });

  it("throws ValidationError with key mapping when column is negative", () => {
    const settings = makeSettings({
      mapping: [{ column: -1, field: "Email" }],
    });
    expectValidationError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, settings),
      "mapping",
    );
  });

  it("throws ValidationError with key mapping when column is non-integer", () => {
    const settings = makeSettings({
      mapping: [{ column: 1.5, field: "Email" }],
    });
    expectValidationError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, settings),
      "mapping",
    );
  });

  it("throws ValidationError with key mapping when column is repeated", () => {
    const settings = makeSettings({
      mapping: [
        { column: 0, field: "Email" },
        { column: 0, field: "Last_Name" },
      ],
    });
    expectValidationError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, settings),
      "mapping",
    );
  });

  it("skips field: null columns without error", () => {
    const settings = makeSettings({
      mode: "add",
      mapping: [
        { column: 0, field: null },
        { column: 1, field: null },
        { column: 2, field: "Company" },
      ],
      defaults: [
        { field: "Email", value: "test@example.com" },
        { field: "Last_Name", value: "Smith" },
      ],
    });
    const result = validateMapping(defaultLeadMeta, "Leads", defaultUpload, settings);
    expect(result).toBe("Email");
  });

  it("throws mapping_duplicate_field when mapping maps the same field twice", () => {
    const settings = makeSettings({
      mapping: [
        { column: 0, field: "Last_Name" },
        { column: 1, field: "Last_Name" },
      ],
    });
    expectAppError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, settings),
      "mapping_duplicate_field",
    );
  });

  it("throws mapping_system_field when mapping contains an unknown or non-writable field", () => {
    const unknownSettings = makeSettings({
      mapping: [{ column: 0, field: "Unknown_Field" }],
    });
    expectAppError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, unknownSettings),
      "mapping_system_field",
    );

    const readOnlySettings = makeSettings({
      mapping: [{ column: 0, field: "Auto_Number" }],
    });
    expectAppError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, readOnlySettings),
      "mapping_system_field",
    );
  });

  it("allows id in mapping even though id is not writable as a normal record field", () => {
    const settings = makeSettings({
      mode: "update",
      matchField: "id",
      mapping: [{ column: 0, field: "id" }],
    });
    const result = validateMapping(defaultLeadMeta, "Leads", defaultUpload, settings);
    expect(result).toBe("id");
  });

  it("throws mapping_duplicate_field when defaults contains duplicate fields", () => {
    const settings = makeSettings({
      mode: "add",
      mapping: [
        { column: 0, field: "Email" },
        { column: 1, field: "Last_Name" },
      ],
      defaults: [
        { field: "Company", value: "Acme 1" },
        { field: "Company", value: "Acme 2" },
      ],
    });
    expectAppError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, settings),
      "mapping_duplicate_field",
    );
  });

  it("throws mapping_system_field when defaults contains non-writable or unknown field", () => {
    const unknownDefault = makeSettings({
      mode: "add",
      mapping: [
        { column: 0, field: "Email" },
        { column: 1, field: "Last_Name" },
      ],
      defaults: [{ field: "Unknown_Field", value: "value" }],
    });
    expectAppError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, unknownDefault),
      "mapping_system_field",
    );

    const readOnlyDefault = makeSettings({
      mode: "add",
      mapping: [
        { column: 0, field: "Email" },
        { column: 1, field: "Last_Name" },
      ],
      defaults: [{ field: "Auto_Number", value: "value" }],
    });
    expectAppError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, readOnlyDefault),
      "mapping_system_field",
    );

    const idDefault = makeSettings({
      mode: "add",
      mapping: [
        { column: 0, field: "Email" },
        { column: 1, field: "Last_Name" },
      ],
      defaults: [{ field: "id", value: "rec-1" }],
    });
    expectAppError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, idDefault),
      "mapping_system_field",
    );
  });

  it("throws mapping_missing_required when a writable required field is missing in add or both mode", () => {
    // Missing Last_Name in add mode
    const addSettings = makeSettings({
      mode: "add",
      mapping: [{ column: 0, field: "Email" }],
    });
    expectAppError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, addSettings),
      "mapping_missing_required",
    );

    // Missing Last_Name in both mode
    const bothSettings = makeSettings({
      mode: "both",
      mapping: [{ column: 0, field: "Email" }],
    });
    expectAppError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, bothSettings),
      "mapping_missing_required",
    );
  });

  it("asks for no column of a required checkbox, which is unticked without one", () => {
    const box = { ...lastName, apiName: "Agreed", label: "Agreed", dataType: "boolean" as const };
    const settings = makeSettings({
      mode: "add",
      mapping: [
        { column: 0, field: "Email" },
        { column: 1, field: "Last_Name" },
      ],
    });
    const metadata = makeMetadata("Leads", [email, lastName, company, box]);
    expect(validateMapping(metadata, "Leads", defaultUpload, settings)).toBe("Email");
  });

  it("allows missing required field when covered by a default in add and both modes", () => {
    const addSettings = makeSettings({
      mode: "add",
      mapping: [{ column: 0, field: "Email" }],
      defaults: [{ field: "Last_Name", value: "Default Name" }],
    });
    expect(validateMapping(defaultLeadMeta, "Leads", defaultUpload, addSettings)).toBe("Email");

    const bothSettings = makeSettings({
      mode: "both",
      mapping: [{ column: 0, field: "Email" }],
      defaults: [{ field: "Last_Name", value: "Default Name" }],
    });
    expect(validateMapping(defaultLeadMeta, "Leads", defaultUpload, bothSettings)).toBe("Email");
  });

  it("allows missing required fields in update mode", () => {
    // In update mode, required fields do not need to be mapped if match field is mapped
    const updateSettings = makeSettings({
      mode: "update",
      mapping: [{ column: 0, field: "Email" }],
    });
    expect(validateMapping(defaultLeadMeta, "Leads", defaultUpload, updateSettings)).toBe("Email");
  });

  it("ignores non-writable required fields for mapping_missing_required", () => {
    const requiredReadOnly = makeField({
      apiName: "System_Required",
      label: "System Required",
      required: true,
      readOnly: true,
    });
    const meta = makeMetadata("Leads", [email, lastName, requiredReadOnly]);
    const settings = makeSettings({
      mode: "add",
      mapping: [
        { column: 0, field: "Email" },
        { column: 1, field: "Last_Name" },
      ],
    });
    expect(validateMapping(meta, "Leads", defaultUpload, settings)).toBe("Email");
  });

  it("throws invalid_match_field when matchField is not an allowed match field", () => {
    const settings = makeSettings({
      mode: "add",
      matchField: "Company", // Company is not unique and not default match
      mapping: [
        { column: 0, field: "Email" },
        { column: 1, field: "Last_Name" },
      ],
    });
    expectAppError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, settings),
      "invalid_match_field",
    );
  });

  it("throws match_field_required when matchField is not mapped in update or both mode", () => {
    const updateSettings = makeSettings({
      mode: "update",
      matchField: "Email",
      mapping: [{ column: 2, field: "Company" }],
    });
    expectAppError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, updateSettings),
      "match_field_required",
    );

    // In both mode, required fields (Email, Last_Name) must be satisfied;
    // if matchField is "id" and not mapped, match_field_required is thrown.
    const bothSettings = makeSettings({
      mode: "both",
      matchField: "id",
      mapping: [
        { column: 0, field: "Email" },
        { column: 1, field: "Last_Name" },
      ],
    });
    expectAppError(
      () => validateMapping(defaultLeadMeta, "Leads", defaultUpload, bothSettings),
      "match_field_required",
    );
  });

  it("allows matchField to be unmapped in add mode", () => {
    const settings = makeSettings({
      mode: "add",
      matchField: "Email",
      mapping: [{ column: 1, field: "Last_Name" }],
      defaults: [{ field: "Email", value: "new@example.com" }],
    });
    // In add mode, mapping matchField is not strictly required by match_field_required
    expect(validateMapping(defaultLeadMeta, "Leads", defaultUpload, settings)).toBe("Email");
  });

  it("returns explicit matchField when specified", () => {
    const customUnique = makeField({
      apiName: "Custom_Unique",
      label: "Custom Unique",
      unique: true,
    });
    const meta = makeMetadata("Leads", [email, lastName, customUnique]);
    const settings = makeSettings({
      mode: "update",
      matchField: "Custom_Unique",
      mapping: [{ column: 0, field: "Custom_Unique" }],
    });
    expect(validateMapping(meta, "Leads", defaultUpload, settings)).toBe("Custom_Unique");
  });

  it("returns module default match field when matchField is omitted", () => {
    const settings = makeSettings({
      mode: "add",
      mapping: [
        { column: 0, field: "Email" },
        { column: 1, field: "Last_Name" },
      ],
    });
    expect(validateMapping(defaultLeadMeta, "Leads", defaultUpload, settings)).toBe("Email");

    const accountMeta = makeMetadata("Accounts", [
      makeField({ apiName: "Account_Name", label: "Account Name", required: true }),
    ]);
    const accountSettings = makeSettings({
      mode: "add",
      mapping: [{ column: 0, field: "Account_Name" }],
    });
    expect(validateMapping(accountMeta, "Accounts", defaultUpload, accountSettings)).toBe(
      defaultMatch("Accounts"),
    );
  });
});

describe("importRows", () => {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "import-test",
    orgName: "Example",
    userId: "example-user",
    role: "admin",
  };
  const records = createFixtureRecordService(ctx);
  const deps: TransferDependencies = {
    records: () => records,
    authorize: vi.fn(async () => {}),
    listActors: async () => [{ id: ctx.userId, name: "Example User" }],
  };
  const upload = (headers: string[], rows: string[][]): Upload => ({
    id: "u1",
    userId: ctx.userId,
    module: "Contacts",
    fileName: "example.csv",
    headers,
    rows,
    at: 0,
  });
  const settings = (overrides: Partial<ImportSettings> = {}): ImportSettings => ({
    mode: "add",
    ignoreEmptyOnUpdate: false,
    mapping: [
      { column: 0, field: "Last_Name" },
      { column: 1, field: "Email" },
    ],
    defaults: [],
    ...overrides,
  });
  const newJob = (): ImportJob => ({
    id: "j1",
    module: "Contacts",
    fileName: "example.csv",
    createdBy: { id: ctx.userId, name: "Example User" },
    createdAt: "2026-01-01T00:00:00.000Z",
    status: "completed",
    counts: { created: 0, updated: 0, skipped: 0, errors: 0 },
    undoable: false,
    rows: [],
  });

  it("matches an Excel integer with leading zeroes to the account with those exact digits", async () => {
    const padded = await records.create("Accounts", { Account_Name: "00123" });
    const unpadded = await records.create("Accounts", {
      Account_Name: "123",
      Description: "Keep this",
    });
    const table = await readXlsx(
      workbook([
        {
          name: "Accounts",
          rows:
            textRow(1, "Account Name", "Description") +
            '<row r="2"><c r="A2"><v>00123</v></c><c r="B2" t="inlineStr"><is><t>New description</t></is></c></row>',
        },
      ]),
      { maxColumns: 3, maxRows: 3, unpackedBytes: 1_000_000, characters: 1000 },
    );
    const file = {
      ...upload([], []),
      ...table,
      module: "Accounts",
      fileName: "example.xlsx",
    } as const;
    const config = settings({
      mode: "update",
      mapping: [
        { column: 0, field: "Account_Name" },
        { column: 1, field: "Description" },
      ],
    });
    const metadata = await records.getModule("Accounts");
    const matchField = validateMapping(metadata, "Accounts", file, config);
    const job = { ...newJob(), module: "Accounts" as const, fileName: file.fileName };
    await importRows(ctx, records, deps, file, config, metadata, matchField, job);
    expect(job.counts).toMatchObject({ updated: 1, errors: 0 });
    expect((await records.get("Accounts", padded.id)).fields.Description).toBe("New description");
    expect((await records.get("Accounts", unpadded.id)).fields.Description).toBe("Keep this");
  });

  it.each([false, true])(
    "compares a similar name with all names, however many pages they fill (twice there: %s)",
    async (twice) => {
      const store = createFixtureRecordService({ ...ctx, orgId: randomUUID() });
      const exact = await store.create("Accounts", { Account_Name: "North Supply" });
      const duplicate = twice
        ? await store.create("Accounts", { Account_Name: "NorthSupply" })
        : undefined;
      const blank = { id: "other", fields: { Account_Name: "Other" } };
      const list = store.list.bind(store);
      let finishScan!: () => void;
      const lastPage = new Promise<void>((resolve) => {
        finishScan = resolve;
      });
      let reachedLimit!: () => void;
      const reachedLastPage = new Promise<void>((resolve) => {
        reachedLimit = resolve;
      });
      const pages: number[] = [];
      vi.spyOn(store, "list").mockImplementation(async (module, query) => {
        if (module !== "Accounts" || query.filters) return list(module, query);
        pages.push(query.page);
        if (query.page === 60) {
          reachedLimit();
          await lastPage;
        }
        return {
          page: query.page,
          perPage: query.perPage,
          sort: { field: "id", order: "asc" },
          moreRecords: query.page < (twice ? 61 : 60),
          records:
            query.page === 1 ? [exact] : query.page === 61 && duplicate ? [duplicate] : [blank],
        };
      });
      const create = vi.spyOn(store, "create");
      const headers = ["Last_Name", "Account_Name"];
      const file = upload(headers, [
        ["Approximate", "NORTH  Supply"],
        ["Exact", "North Supply"],
      ]);
      const config = settings({ mapping: headers.map((field, column) => ({ field, column })) });
      const metadata = await store.getModule("Contacts");
      const job = newJob();
      const task = importRows(ctx, store, deps, file, config, metadata, null, job);
      await Promise.race([reachedLastPage, task]);
      expect(create).not.toHaveBeenCalled();
      finishScan();
      await task;

      expect(pages).toHaveLength(twice ? 61 : 60);
      expect(job.rows).toEqual(
        twice
          ? [{ row: 2, outcome: "warning", code: "multiple_matches", field: "Account_Name" }]
          : [],
      );
      expect(create.mock.calls.map(([, fields]) => fields.Account_Name)).toEqual([
        twice ? undefined : { module: "Accounts", id: exact.id },
        { module: "Accounts", id: exact.id },
      ]);
    },
  );

  it.each([
    ["Quotes", "Quote_Number"],
    ["Sales_Orders", "SO_Number"],
    ["Invoices", "Invoice_Number"],
    ["Cases", "Case_Number"],
    ["Solutions", "Solution_Number"],
  ] as const)("refuses to map the built-in auto number for %s", async (module, field) => {
    const metadata = await records.getModule(module);
    expect(metadata.fields.some(({ apiName }) => apiName === field)).toBe(true);
    expectAppError(
      () =>
        validateMapping(
          metadata,
          module,
          upload([field], [["900"]]),
          settings({ mapping: [{ field, column: 0 }] }),
        ),
      "mapping_system_field",
    );
  });

  it("still maps the manually entered purchase order number", async () => {
    const module = "Purchase_Orders";
    const metadata = await records.getModule(module);
    const headers = ["Subject", "Vendor_Name", "PO_Number"];
    const file: Upload = { ...upload(headers, [["Order", "Example Vendor", "PO-900"]]), module };
    const mapping = headers.map((field, column) => ({ field, column }));
    expect(validateMapping(metadata, module, file, settings({ mapping }))).toBe("Subject");
  });

  it("refuses source actors in ordinary record input", async () => {
    const fields = { Created_By: "other-user", Modified_By: "other-user" };
    const error = {
      code: "validation",
      fieldErrors: { Created_By: expect.any(Array), Modified_By: expect.any(Array) },
    };
    await expect(
      records.create("Contacts", { Last_Name: "Ordinary", ...fields }),
    ).rejects.toMatchObject(error);
    const { id } = await records.create("Contacts", { Last_Name: "Ordinary" });
    await expect(records.update("Contacts", id, fields)).rejects.toMatchObject(error);
  });

  it("reports the field for duplicate and oversized values without importing either row", async () => {
    const context = { ...ctx, orgId: randomUUID() };
    const store = createFixtureRecordService(context);
    await addTestFields(context, "Contacts", [
      {
        ...fieldBase,
        apiName: "External_Key",
        label: "External code",
        dataType: "text",
        unique: true,
        maxLength: 20,
      },
      {
        ...fieldBase,
        apiName: "Quoted_Budget",
        label: "Quoted budget",
        dataType: "currency",
        maxLength: 16,
      },
    ]);
    await store.create("Contacts", { Last_Name: "Stored", External_Key: "taken" });
    const columns = ["Last_Name", "External_Key", "Quoted_Budget"];
    const file = upload(columns, [
      ["Duplicate", "taken", "12,5"],
      ["Oversized", "separate", "999999999999999999999999,99"],
    ]);
    const config = settings({ mapping: columns.map((field, column) => ({ field, column })) });
    const job = newJob();
    await importRows(
      context,
      store,
      { ...deps, numberFormat: async () => DOTTED_DAY_FIRST_FORMAT },
      file,
      config,
      await store.getModule("Contacts"),
      null,
      job,
    );
    expect(job.counts.created).toBe(0);
    expect(job.rows).toEqual([
      {
        row: 2,
        outcome: "error",
        code: "already_exists",
        field: "External_Key",
        fieldLabel: "External code",
      },
      { row: 3, outcome: "error", code: "number_too_large", field: "Quoted_Budget" },
    ]);
  });

  it("creates, updates, skips and reports row errors", async () => {
    const metadata = await records.getModule("Contacts");
    const run = async (rows: string[][], over: Partial<ImportSettings>) => {
      const job = newJob();
      const s = settings(over);
      const matchField = validateMapping(metadata, "Contacts", upload(["a", "b"], rows), s);
      await importRows(ctx, records, deps, upload(["a", "b"], rows), s, metadata, matchField, job);
      return job;
    };
    const added = await run(
      [
        ["One", "one@example.test"],
        ["Two", "two@example.test"],
        ["Dup", "ONE@example.test"],
        ["", "bad@example.test"],
      ],
      {},
    );
    expect(added.counts).toEqual({ created: 2, updated: 0, skipped: 1, errors: 1 });
    expect(added.status).toBe("completed_with_errors");
    expect(added.undoable).toBe(true);
    expect(added.rows).toEqual([
      { row: 4, outcome: "skipped", code: "duplicate_in_file", field: "Email" },
      { row: 5, outcome: "error", code: "required_missing", field: "Last_Name" },
    ]);
    const again = await run([["One", "one@example.test"]], {});
    expect(again.counts).toEqual({ created: 0, updated: 0, skipped: 1, errors: 0 });
    expect(again.rows[0]?.code).toBe("already_exists");
    expect(again.status).toBe("failed");
    const updated = await run([["Renamed", "one@example.test"]], { mode: "update" });
    expect(updated.counts.updated).toBe(1);
    expect(updated.status).toBe("completed");
    expect(updated.undoable).toBe(false);
    const missing = await run([["Ghost", "ghost@example.test"]], { mode: "update" });
    expect(missing.counts.errors).toBe(1);
    expect(missing.rows[0]).toMatchObject({ code: "not_found", field: "Email" });
  });

  it("leaves out people who were erased and blocked, whatever the row would do", async () => {
    const metadata = await records.getModule("Contacts");
    const rows = [
      ["Gone", " Erased@Example.test "],
      ["Fine", "fine@example.test"],
    ];
    const s = settings({});
    const file = upload(["a", "b"], rows);
    const job = newJob();
    const erasedAddresses = vi.fn(async () => new Set(["erased@example.test"]));
    const matchField = validateMapping(metadata, "Contacts", file, s);
    await importRows(
      ctx,
      records,
      { ...deps, erasedAddresses },
      file,
      s,
      metadata,
      matchField,
      job,
    );
    expect(job.counts).toEqual({ created: 1, updated: 0, skipped: 1, errors: 0 });
    expect(job.rows).toEqual([{ row: 2, outcome: "skipped", code: "person_erased" }]);
  });

  it("excludes subform line item fields from writable fields", async () => {
    const quotesMeta = await records.getModule("Quotes");
    const quotedItemsField = quotesMeta.fields.find((f) => f.apiName === "Quoted_Items");
    expect(quotedItemsField).toBeDefined();
    if (!quotedItemsField) throw new Error("Missing Quoted_Items field");
    expect(writable(quotedItemsField)).toBe(false);

    const invoicesMeta = await records.getModule("Invoices");
    const invoicedItemsField = invoicesMeta.fields.find((f) => f.apiName === "Invoiced_Items");
    expect(invoicedItemsField).toBeDefined();
    if (!invoicedItemsField) throw new Error("Missing Invoiced_Items field");
    expect(writable(invoicedItemsField)).toBe(false);
  });

  it("imports a Quote without line items with zero totals", async () => {
    const metadata = await records.getModule("Quotes");
    const quoteUpload: Upload = {
      id: "u-quotes",
      userId: ctx.userId,
      module: "Quotes",
      fileName: "quotes.csv",
      headers: ["Subject", "Account"],
      rows: [["CSV Imported Quote", "500000000000000000"]],
      at: 0,
    };
    const quoteSettings: ImportSettings = {
      mode: "add",
      ignoreEmptyOnUpdate: false,
      mapping: [
        { column: 0, field: "Subject" },
        { column: 1, field: "Account_Name" },
      ],
      defaults: [],
    };
    const job: ImportJob = {
      id: "j-quote",
      module: "Quotes",
      fileName: "quotes.csv",
      createdBy: { id: ctx.userId, name: "Example User" },
      createdAt: "2026-01-01T00:00:00.000Z",
      status: "completed",
      counts: { created: 0, updated: 0, skipped: 0, errors: 0 },
      undoable: false,
      rows: [],
    };
    const matchField = validateMapping(metadata, "Quotes", quoteUpload, quoteSettings);
    await importRows(ctx, records, deps, quoteUpload, quoteSettings, metadata, matchField, job);
    expect(job.counts).toEqual({
      created: 1,
      updated: 0,
      skipped: 0,
      errors: 0,
      createdWithoutLines: 1,
    });

    const list = await records.list("Quotes", {
      viewId: "all-quotes",
      page: 1,
      perPage: 10,
      filters: { field: "Subject", comparator: "equal", value: "CSV Imported Quote" },
    });
    expect(list.records.length).toBe(1);
    const createdQuote = list.records[0];
    if (!createdQuote) throw new Error("Quote record not created");
    expect(createdQuote.fields.Sub_Total).toBe(0);
    expect(createdQuote.fields.Grand_Total).toBe(0);
    expect(createdQuote.fields.Tax).toBe(0);
    expect(createdQuote.fields.Discount).toBe(0);
  });

  it("imports a price book without its ranges", async () => {
    const metadata = await records.getModule("Price_Books");
    const upload: Upload = {
      id: "u-books",
      userId: ctx.userId,
      module: "Price_Books",
      fileName: "books.csv",
      headers: ["Price Book Name", "Active", "Pricing Model"],
      rows: [["Imported book", "true", "Flat"]],
      at: 0,
    };
    const settings: ImportSettings = {
      mode: "add",
      ignoreEmptyOnUpdate: false,
      mapping: [
        { column: 0, field: "Price_Book_Name" },
        { column: 1, field: "Active" },
        { column: 2, field: "Pricing_Model" },
      ],
      defaults: [],
    };
    const job: ImportJob = {
      id: "j-books",
      module: "Price_Books",
      fileName: "books.csv",
      createdBy: { id: ctx.userId, name: "Example User" },
      createdAt: "2026-01-01T00:00:00.000Z",
      status: "completed",
      counts: { created: 0, updated: 0, skipped: 0, errors: 0 },
      undoable: false,
      rows: [],
    };
    const matchField = validateMapping(metadata, "Price_Books", upload, settings);
    await importRows(ctx, records, deps, upload, settings, metadata, matchField, job);
    expect(job.counts).toEqual({ created: 1, updated: 0, skipped: 0, errors: 0 });
  });

  it("imports services and past appointments, and reports what cannot be booked", async () => {
    const run = async (
      module: "Services__s" | "Appointments__s",
      fields: string[],
      rows: string[][],
    ) => {
      const metadata = await records.getModule(module);
      const upload: Upload = {
        id: `u-${module}`,
        userId: ctx.userId,
        module,
        fileName: "file.csv",
        headers: fields,
        rows,
        at: 0,
      };
      const settings: ImportSettings = {
        mode: "add",
        ignoreEmptyOnUpdate: false,
        mapping: fields.map((field, column) => ({ column, field })),
        defaults: [],
      };
      const job: ImportJob = {
        id: `j-${module}`,
        module,
        fileName: "file.csv",
        createdBy: { id: ctx.userId, name: "Example User" },
        createdAt: "2026-01-01T00:00:00.000Z",
        status: "completed",
        counts: { created: 0, updated: 0, skipped: 0, errors: 0 },
        undoable: false,
        rows: [],
      };
      const matchField = validateMapping(metadata, module, upload, settings);
      await importRows(ctx, records, deps, upload, settings, metadata, matchField, job);
      return job.counts;
    };
    const contact = await records.create("Contacts", { Last_Name: "Booked Client" });
    expect(
      await run(
        "Services__s",
        ["Service_Name", "Duration", "Members", "Price"],
        [
          ["Imported service", "45", ctx.userId, "250"],
          ["Nobody provides this", "45", "stranger", "250"],
        ],
      ),
    ).toEqual({ created: 1, updated: 0, skipped: 0, errors: 1 });
    const row = (name: string, start: string, status: string) => [
      name,
      contact.id,
      "Imported service",
      start,
      status,
    ];
    expect(
      await run(
        "Appointments__s",
        ["Appointment_Name", "Appointment_For", "Service_Name", "Appointment_Start_Time", "Status"],
        [
          row("Done", "2026-01-14T09:00:00Z", "Completed"),
          row("Same time", "2026-01-15T09:00:00Z", "Scheduled"),
          row("Same time again", "2026-01-15T09:00:00Z", "Scheduled"),
        ],
      ),
    ).toEqual({ created: 2, updated: 0, skipped: 0, errors: 1 });
  });

  it("updates a Product by matching Product_Name", async () => {
    const metadata = await records.getModule("Products");
    const productUpload: Upload = {
      id: "u-prod",
      userId: ctx.userId,
      module: "Products",
      fileName: "products.csv",
      headers: ["Product Name", "Product Code"],
      rows: [["Widget X", "WX-01"]],
      at: 0,
    };
    const addSettings: ImportSettings = {
      mode: "add",
      ignoreEmptyOnUpdate: false,
      mapping: [
        { column: 0, field: "Product_Name" },
        { column: 1, field: "Product_Code" },
      ],
      defaults: [],
    };
    const addJob: ImportJob = {
      id: "j-prod-1",
      module: "Products",
      fileName: "products.csv",
      createdBy: { id: ctx.userId, name: "Example User" },
      createdAt: "2026-01-01T00:00:00.000Z",
      status: "completed",
      counts: { created: 0, updated: 0, skipped: 0, errors: 0 },
      undoable: false,
      rows: [],
    };
    const matchFieldAdd = validateMapping(metadata, "Products", productUpload, addSettings);
    expect(matchFieldAdd).toBe("Product_Name");
    await importRows(
      ctx,
      records,
      deps,
      productUpload,
      addSettings,
      metadata,
      matchFieldAdd,
      addJob,
    );
    expect(addJob.counts.created).toBe(1);

    const updateUpload: Upload = {
      id: "u-prod-update",
      userId: ctx.userId,
      module: "Products",
      fileName: "products_update.csv",
      headers: ["Product Name", "Product Code"],
      rows: [["Widget X", "WX-02"]],
      at: 0,
    };
    const updateSettings: ImportSettings = {
      mode: "update",
      ignoreEmptyOnUpdate: false,
      mapping: [
        { column: 0, field: "Product_Name" },
        { column: 1, field: "Product_Code" },
      ],
      defaults: [],
    };
    const updateJob: ImportJob = {
      id: "j-prod-2",
      module: "Products",
      fileName: "products_update.csv",
      createdBy: { id: ctx.userId, name: "Example User" },
      createdAt: "2026-01-01T00:00:00.000Z",
      status: "completed",
      counts: { created: 0, updated: 0, skipped: 0, errors: 0 },
      undoable: false,
      rows: [],
    };
    const matchFieldUpdate = validateMapping(metadata, "Products", updateUpload, updateSettings);
    expect(matchFieldUpdate).toBe("Product_Name");
    await importRows(
      ctx,
      records,
      deps,
      updateUpload,
      updateSettings,
      metadata,
      matchFieldUpdate,
      updateJob,
    );
    expect(updateJob.counts.updated).toBe(1);

    const list = await records.list("Products", {
      viewId: "all-products",
      page: 1,
      perPage: 10,
      filters: { field: "Product_Name", comparator: "equal", value: "Widget X" },
    });
    const updatedProd = list.records[0];
    if (!updatedProd) throw new Error("Product record not found");
    expect(updatedProd.fields.Product_Code).toBe("WX-02");
  });
});

describe("source timestamps", () => {
  it.each([
    // No zone: wall-clock time in the given zone (default Europe/Istanbul, UTC+3 all year).
    ["2026-10-29 14:05:00", undefined, "2026-10-29T11:05:00.000Z"],
    ["2026-10-29 14:05", undefined, "2026-10-29T11:05:00.000Z"],
    ["2026-10-29T14:05:00", undefined, "2026-10-29T11:05:00.000Z"],
    ["2026-10-29T14:05:00.250", undefined, "2026-10-29T11:05:00.000Z"],
    ["29/10/2026 14:05", undefined, "2026-10-29T11:05:00.000Z"],
    ["29.10.2026 14:05:17", undefined, "2026-10-29T11:05:17.000Z"],
    ["2024-02-29", undefined, "2024-02-28T21:00:00.000Z"],
    // Explicit zone wins over the importing user's zone.
    ["2026-10-29T14:05:00Z", "America/New_York", "2026-10-29T14:05:00.000Z"],
    ["2026-10-29T14:05:00+03:00", "America/New_York", "2026-10-29T11:05:00.000Z"],
    ["2026-10-29 14:05:00 -0500", "Europe/Istanbul", "2026-10-29T19:05:00.000Z"],
    ["2026-10-29T14:05:00+03", "Europe/Istanbul", "2026-10-29T11:05:00.000Z"],
    // Zone rules, not a fixed offset: the same wall time lands on different instants by season.
    ["2026-01-15 09:00:00", "Europe/Berlin", "2026-01-15T08:00:00.000Z"],
    ["2026-07-15 09:00:00", "Europe/Berlin", "2026-07-15T07:00:00.000Z"],
    ["2026-01-15 09:00:00", "America/New_York", "2026-01-15T14:00:00.000Z"],
    ["2026-07-15 09:00:00", "America/New_York", "2026-07-15T13:00:00.000Z"],
    ["2026-07-15 09:00:00", "UTC", "2026-07-15T09:00:00.000Z"],
    // Either side of the Berlin change (2026-03-29 02:00 -> 03:00) and the New York change back.
    ["2026-03-29 01:59:00", "Europe/Berlin", "2026-03-29T00:59:00.000Z"],
    ["2026-03-29 03:00:00", "Europe/Berlin", "2026-03-29T01:00:00.000Z"],
    ["2026-11-01 00:30:00", "America/New_York", "2026-11-01T04:30:00.000Z"],
    ["2026-11-01 03:00:00", "America/New_York", "2026-11-01T08:00:00.000Z"],
    // An unknown zone name falls back to the default instead of throwing.
    ["2026-10-29 14:05:00", "Not/AZone", "2026-10-29T11:05:00.000Z"],
    ["31/02/2026 14:05", undefined, null],
    ["2026-10-29 24:00:00", undefined, null],
    ["2026-10-29 14:05:00 +25:00x", undefined, null],
    ["invalid", undefined, null],
  ])("parses %s in %s", (raw, zone, expected) => {
    expect(parseSourceTime(raw, zone)).toBe(expected);
  });

  it("does not depend on the host time zone", () => {
    const previous = process.env.TZ;
    try {
      for (const host of ["UTC", "Pacific/Auckland", "America/Los_Angeles"]) {
        process.env.TZ = host;
        expect(parseSourceTime("2026-07-15 09:00:00", "Europe/Istanbul")).toBe(
          "2026-07-15T06:00:00.000Z",
        );
      }
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });
});

describe("source days", () => {
  it.each([
    ["31.12.2026", "2026-12-31"],
    ["2026-12-31", "2026-12-31"],
    ["31.12.2026 23:30", "2026-12-31"],
    ["2026-12-31T22:30:00Z", "2027-01-01"],
    ["31.12.26", null],
    ["31.12.0006", null],
    ["0006-12-31", null],
    ["31.02.2026", null],
  ])("reads %s as %s", (raw, expected) => {
    expect(parseSourceDay(raw, "Europe/Istanbul")).toBe(expected);
  });
});
