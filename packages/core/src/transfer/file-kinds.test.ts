import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "../format";
import type { RecordService } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import type { OrgContext } from "../tenancy/types";
import { serializeCsv } from "./csv";
import { createTransferService } from "./service";
import { STYLES, textRow, workbook } from "./test-files";
import type {
  ImportPreview,
  ImportSettings,
  RefusedRows,
  TransferDependencies,
  TransferModule,
} from "./types";
import { serializeXlsx, sourceCell } from "./xlsx";
import { readXlsx } from "./xlsx-read";

let ctx: OrgContext;
let records: RecordService;
let service: ReturnType<typeof createTransferService>;
const recordsFor = vi.fn();

beforeEach(() => {
  ctx = {
    orgId: randomUUID(),
    orgSlug: "file-kinds",
    orgName: "Example",
    userId: "example-user",
    role: "admin",
  };
  const fixture = createFixtureRecordService(ctx);
  records = fixture;
  recordsFor.mockReset();
  recordsFor.mockReturnValue(fixture);
  service = createTransferService({
    records: recordsFor as TransferDependencies["records"],
    authorize: async () => {},
    listActors: async () => [{ id: ctx.userId, name: "Example User" }],
    timeZone: async () => "Europe/Istanbul",
    numberFormat: async () => formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT),
  });
});

const upload = (module: TransferModule, name: string, bytes: Uint8Array | string, sheet?: string) =>
  service.previewImport(ctx, module, {
    name,
    bytes: typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes,
    charset: "UTF-8",
    ...(sheet ? { sheet } : {}),
  });
const run = (
  module: TransferModule,
  preview: ImportPreview,
  settings: Partial<ImportSettings> = {},
) =>
  service.runImport(ctx, module, preview.uploadId, {
    mode: "add",
    ignoreEmptyOnUpdate: false,
    mapping: preview.suggestedMapping,
    defaults: [],
    ...settings,
  });
const found = async (module: TransferModule, field: string, value: string) =>
  (
    await records.list(module, {
      viewId: (await records.listViews(module))[0]?.id ?? "",
      page: 1,
      perPage: 10,
      filters: { field, comparator: "equal", value },
    })
  ).records;

const number = (reference: string, value: number, style: number) =>
  `<c r="${reference}" s="${style}"><v>${value}</v></c>`;

/** The file a person gets of the rows that were not taken. */
const refusedFile = ({ headers, rows }: RefusedRows) =>
  serializeXlsx("Refused", [
    { cells: headers, bold: true },
    ...rows.map(({ cells, kinds }) => ({
      cells: cells.map((text, column) => sourceCell(text, kinds?.[column])),
    })),
  ]);

describe("importing a spreadsheet", () => {
  it("shows and gives back a number exactly as the import used it", async () => {
    const [plain, padded] = [
      await records.create("Accounts", { Account_Name: "123", Description: "Keep this" }),
      await records.create("Accounts", { Account_Name: "00123" }),
    ];
    const text = (cell: string, value: string) =>
      `<c r="${cell}" t="inlineStr"><is><t>${value}</t></is></c>`;
    const file = workbook([
      {
        name: "Accounts",
        rows: [
          textRow(1, "Account_Name", "Description", "Annual_Revenue", "Note"),
          `<row r="2"><c r="A2"><v>00123</v></c>${text("B2", "First")}</row>`,
          `<row r="3"><c r="A3"><v>00123</v></c><c r="B3"><v>4.5</v></c><c r="C3"><v>4.5</v></c><c r="D3"><v>007</v></c></row>`,
        ].join(""),
      },
    ]);
    const preview = await upload("Accounts", "a.xlsx", file);
    // A field for numbers shows them as the person writes them, one for text takes the digits.
    expect(preview.sampleRows[1]).toEqual(["00123", "4,5", "4,5", "007"]);
    expect(preview.sampleTexts?.[1]).toEqual(["00123", "4.5", "4.5", "007"]);
    const job = await run("Accounts", preview, { mode: "update" });
    expect(job.counts).toMatchObject({ updated: 1 });
    const refused = await service.refusedRows(ctx, job.id);
    expect(refused.rows).toEqual([
      { row: 3, cells: ["00123", "4.5", "4.5", "007"], kinds: [1, 1, 1, 1] },
    ]);
    const again = await upload("Accounts", "b.xlsx", refusedFile(refused));
    await run("Accounts", again, { mode: "update" });
    expect((await records.get("Accounts", plain.id)).fields.Description).toBe("Keep this");
    expect((await records.get("Accounts", padded.id)).fields).toMatchObject({
      Description: "4.5",
      Annual_Revenue: 4.5,
    });
  });

  it("gives a refused row back with every cell as it was, whatever its column is for", async () => {
    const texts = ["+00123", "100.0000000000000001", "123456789012345.6789", "_x0041_", "\u0007a"];
    const cells = [
      ...texts.slice(0, 3).map((value, index) => `<c r="${"BCD"[index]}2"><v>${value}</v></c>`),
      `<c r="E2" t="inlineStr"><is><t>_x005F_x0041_</t></is></c>`,
      `<c r="F2" t="inlineStr"><is><t>_x0007_a</t></is></c>`,
      number("G2", 46402.32336805556, STYLES.datetime),
    ].join("");
    const headers = ["Account_Name", "N1", "N2", "N3", "T1", "T2", "Seen"];
    const file = workbook([
      { name: "A", rows: `${textRow(1, ...headers)}<row r="2">${cells}</row>` },
    ]);
    const refusedOf = async (bytes: Uint8Array) => {
      const job = await run("Accounts", await upload("Accounts", "a.xlsx", bytes));
      return service.refusedRows(ctx, job.id);
    };
    const refused = await refusedOf(file);
    expect(refused.rows).toEqual([
      { row: 2, cells: ["", ...texts, "2027-01-15T07:45:39"], kinds: [0, 1, 1, 1, 0, 0, 2] },
    ]);
    expect(await refusedOf(refusedFile(refused))).toEqual(refused);
  });

  it("takes a cell of spaces alone as an empty one, whatever the kind of the file", async () => {
    const preview = await upload(
      "Deals",
      "a.csv",
      "Deal_Name;Closing_Date;Amount\nA;03.12.2026;  ",
    );
    const account = await records.create("Accounts", { Account_Name: "Örnek" });
    const job = await run("Deals", preview, {
      defaults: [
        { field: "Account_Name", value: account.id },
        { field: "Stage", value: "Qualification" },
      ],
      mapping: preview.suggestedMapping.map((entry) =>
        entry.field === "Amount" ? { ...entry, replaceEmptyWith: "7" } : entry,
      ),
    });
    expect(job.counts).toMatchObject({ created: 1, errors: 0 });
    expect((await found("Deals", "Deal_Name", "A"))[0]?.fields.Amount).toBe(7);
  });

  const deals = () =>
    workbook([
      { name: "Notlar", rows: textRow(1, "Not") },
      {
        name: "Fırsatlar",
        rows: [
          textRow(1, "Deal_Name", "Closing_Date", "Amount", "Stage", "Next_Step"),
          `<row r="2"><c r="A2" t="inlineStr"><is><t>Şantiye</t></is></c>${number("B2", 46359, STYLES.date)}${number("C2", 1234.5, STYLES.money)}<c r="D2" t="inlineStr"><is><t>Qualification</t></is></c>${number("E2", 46359, STYLES.date)}</row>`,
          textRow(5, "Metin", "03.12.2026", "1.234,50", "Qualification", "ara"),
          textRow(6, "", "03.12.2026", "1", "Qualification", "eksik"),
        ].join(""),
      },
    ]);

  it("takes real dates and numbers as they are, and texts as the person writes them", async () => {
    const preview = await upload("Deals", "Fırsatlar.xlsx", deals(), "Fırsatlar");
    expect(preview).toMatchObject({
      kind: "xlsx",
      sheets: ["Notlar", "Fırsatlar"],
      sheet: "Fırsatlar",
      rowCount: 3,
    });
    expect(preview.delimiter).toBeUndefined();
    // Shown as the person writes them.
    expect(preview.sampleRows[0]?.slice(1, 3)).toEqual(["03.12.2026", "1234,5"]);

    const account = await records.create("Accounts", { Account_Name: "Örnek" });
    const defaults = [{ field: "Account_Name", value: account.id }];
    const job = await run("Deals", preview, { defaults });
    expect(job).toMatchObject({ counts: { created: 2, errors: 1 }, refusedKept: true });
    // The row number is the one of the sheet, where empty rows stand between.
    expect(job.rows).toEqual([
      { row: 6, outcome: "error", code: "required_missing", field: "Deal_Name" },
    ]);
    for (const name of ["Şantiye", "Metin"])
      expect((await found("Deals", "Deal_Name", name))[0]?.fields).toMatchObject({
        Closing_Date: "2026-12-03",
        Amount: 1234.5,
      });
    // A date in a field for text reads as the person writes dates.
    expect((await found("Deals", "Deal_Name", "Şantiye"))[0]?.fields.Next_Step).toBe("03.12.2026");

    expect(await service.refusedRows(ctx, job.id)).toEqual({
      headers: ["Deal_Name", "Closing_Date", "Amount", "Stage", "Next_Step"],
      rows: [{ row: 6, cells: ["", "03.12.2026", "1", "Qualification", "eksik"] }],
    });

    await service.undoImport(ctx, job.id);
    expect(await found("Deals", "Deal_Name", "Şantiye")).toEqual([]);
  });

  it("knows a spreadsheet by its content, and refuses an old one", async () => {
    expect((await upload("Deals", "Fırsatlar.csv", deals())).kind).toBe("xlsx");
    // A column may start with the same two letters.
    expect((await upload("Deals", "a.csv", "PK Kodu\n1")).kind).toBe("csv");
    await expect(upload("Deals", "a.xls", Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0)))
      .rejects //
      .toMatchObject({ code: "old_spreadsheet" });
    await expect(upload("Deals", "a.csv", "A\n1", "S")).rejects.toMatchObject({
      code: "validation",
    });
  });

  it("offers a sample file it can read itself", async () => {
    const sample = await service.sampleXlsx(ctx, "Leads");
    expect(sample.fileName).toBe("Leads_Sample.xlsx");
    const limits = { maxColumns: 50, maxRows: 5, unpackedBytes: 1e6, characters: 1e5 };
    expect((await readXlsx(sample.body, limits)).rows).toHaveLength(1);
  });
});

describe("importing contact cards", () => {
  const cards = [
    ["BEGIN:VCARD", "N:Yılmaz;Ayşe", "EMAIL:ayse@example.test", "ORG:Örnek", "END:VCARD"],
    ["BEGIN:VCARD", "N:Kaya;Can", "EMAIL:can@example.test", "END:VCARD"],
  ]
    .flat()
    .join("\r\n");

  it("maps the cards to the fields of the module", async () => {
    const preview = await upload("Leads", "rehber.vcf", cards);
    expect(preview).toMatchObject({ kind: "vcf", rowCount: 2 });
    const job = await run("Leads", preview, { defaults: [{ field: "Company", value: "Yok" }] });
    expect(job.counts).toMatchObject({ created: 2 });
    expect((await found("Leads", "Email", "can@example.test"))[0]?.fields).toMatchObject({
      First_Name: "Can",
      Last_Name: "Kaya",
      Company: "Yok",
    });
  });

  it("is for people only", async () => {
    await expect(upload("Deals", "rehber.vcf", cards)).rejects.toMatchObject({
      code: "unsupported_file",
    });
  });
});

describe("how a column writes its values", () => {
  const file = serializeCsv(
    ["Deal_Name", "Closing_Date", "Amount", "Stage"],
    [
      ["Bir", "12/31/2026", "1,234.50", "Qualification"],
      ["İki", "12/03/2026", "2,000.00", "Qualification"],
    ],
  );

  it("is suggested, and read that way", async () => {
    const preview = await upload("Deals", "a.csv", file);
    expect(preview.suggestedMapping.map(({ format }) => format)).toEqual([
      undefined,
      "mdy",
      "comma-dot",
      undefined,
    ]);
    const account = await records.create("Accounts", { Account_Name: "Örnek" });
    // What is typed in the wizard is in the notation of the person.
    const defaults = [
      { field: "Account_Name", value: account.id },
      { field: "Probability", value: "12,5" },
    ];
    await run("Deals", preview, { defaults });
    expect((await found("Deals", "Deal_Name", "İki"))[0]?.fields).toMatchObject({
      Closing_Date: "2026-12-03",
      Amount: 2000,
    });
  });

  it("must fit the field", async () => {
    const preview = await upload("Deals", "a.csv", file);
    const mapping = preview.suggestedMapping.map((entry) => ({ ...entry, format: "mdy" as const }));
    await expect(run("Deals", preview, { mapping })).rejects.toMatchObject({ code: "validation" });
  });
});

describe("the choices of an import", () => {
  const people = serializeCsv(
    ["Last_Name", "Company", "Email"],
    [
      ["Bir", "Örnek", "ayni@example.test"],
      ["İki", "Örnek", "ayni@example.test"],
    ],
  );

  it("looks for existing records by the usual field, or not at all", async () => {
    const skipped = await run("Leads", await upload("Leads", "a.csv", people));
    expect(skipped.counts).toMatchObject({ created: 1, skipped: 1 });
    const all = await run("Leads", await upload("Leads", "a.csv", people), { matchField: null });
    expect(all.counts).toMatchObject({ created: 2, skipped: 0 });
    expect(all.refusedKept).toBeUndefined();
    await expect(service.refusedRows(ctx, all.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(
      run("Leads", await upload("Leads", "a.csv", people), { matchField: null, mode: "both" }),
    ).rejects.toMatchObject({ code: "match_field_required" });
  });

  it("asks for records that start no automation when told so", async () => {
    await run("Leads", await upload("Leads", "a.csv", people));
    expect(recordsFor).not.toHaveBeenCalledWith(ctx, "quiet_import");
    recordsFor.mockClear();
    await run("Leads", await upload("Leads", "a.csv", people), { triggerAutomation: false });
    expect(recordsFor).toHaveBeenCalledWith(ctx, "quiet_import");
    expect(recordsFor).not.toHaveBeenCalledWith(ctx, "import");
  });
});
