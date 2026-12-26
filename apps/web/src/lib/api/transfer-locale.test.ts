import { randomUUID } from "node:crypto";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { suggestMapping } from "@crm/core/transfer/mapping";
import { describe, expect, it } from "vitest";
import { parseCsv, serializeCsv } from "../../../../../packages/core/src/transfer/csv";
import { importable } from "../../../../../packages/core/src/transfer/import";
import { createTransferService } from "../../../../../packages/core/src/transfer/service";
import { createTransferLocale } from "./transfer-locale";

const field = (apiName: string, label: string) =>
  ({ apiName, label, dataType: "text" }) as Parameters<
    ReturnType<typeof createTransferLocale>["fieldLabel"]
  >[1];

describe("transfer locale", () => {
  it("labels exports in the interface language and accepts both languages on import", () => {
    const tr = createTransferLocale("tr");
    const city = field("Billing_City", "Billing City");
    expect(tr.fieldLabel("Accounts", city)).toBe("Fatura Adresi Şehir");
    expect(tr.fieldAliases("Accounts", city)).toContain("Faturalama Adresi Şehir");
    expect(tr.recordIdLabel).toBe("Kayıt Id");
    expect(tr.idColumnLabel("Firma Adı")).toBe("Firma Adı Id");
    const en = createTransferLocale("en");
    expect(en.fieldLabel("Accounts", city)).toBe("Billing City");
    expect(en.fieldAliases("Accounts", city)).toContain("Fatura Adresi Şehir");
    expect(en.recordIdLabel).toBe("Record Id");
  });
  it("still understands the Turkish names of files exported before", () => {
    const tr = createTransferLocale("tr");
    const price = field("Unit_Price", "Unit Price");
    expect(tr.fieldLabel("Products", price)).toBe("Liste Fiyatı");
    expect(tr.fieldAliases("Products", price)).toContain("Birim Fiyat");
    const starts = field("Sales_Start_Date", "Sales Start Date");
    expect(tr.fieldAliases("Products", starts)).toContain("Satış Başlangıç Tarihi");
    const callType = field("Call_Type", "Call Type");
    expect(tr.fieldLabel("Calls", callType)).toBe("Arama türü");
    expect(tr.fieldAliases("Calls", callType)).toContain("Arama Tipi");
    const callStart = field("Call_Start_Time", "Call Start Time");
    expect(tr.fieldLabel("Calls", callStart)).toBe("Arama Başlangıç Zamanı");
    expect(tr.fieldAliases("Calls", callStart)).toContain("Arama Saati");
    const en = createTransferLocale("en");
    expect(en.fieldLabel("Calls", callType)).toBe("Call Type");
    expect(en.fieldLabel("Calls", callStart)).toBe("Call Start Time");
    expect(en.fieldAliases("Calls", callType)).toContain("Arama Tipi");
    expect(en.fieldAliases("Calls", callType)).toContain("Arama türü");
    expect(en.fieldAliases("Calls", callStart)).toContain("Arama Saati");
    expect(en.fieldAliases("Calls", callStart)).toContain("Arama Başlangıç Zamanı");
  });
  it("still understands every address and picture name of files exported before", () => {
    const tr = createTransferLocale("tr");
    const names: [string, string, string][] = [
      ["Billing_Latitude", "Billing Address - Latitude", "Fatura Adresi - Enlem"],
      ["Shipping_Longitude", "Shipping Address - Longitude", "Gönderim Adresi - Boylam"],
      ["Record_Image", "Product Image", "Ürün Resim"],
    ];
    for (const [apiName, label, before] of names)
      expect(tr.fieldAliases("Quotes", field(apiName, label))).toContain(before);
  });
  it("heads the person of an activity with the name the screen shows", () => {
    const tr = createTransferLocale("tr");
    const person = field("Who_Id", "Contact Name");
    expect(tr.fieldLabel("Tasks", person)).toBe("İrtibat Adı");
    expect(tr.fieldAliases("Tasks", person)).toContain("Kişi Adı");
    expect(tr.fieldLabel("Quotes", field("Contact_Name", "Contact Name"))).toBe("Kişi Adı");
  });
  it("keeps the label of a custom field", () => {
    const custom = field("Custom_1", "Örnek Alan");
    expect(createTransferLocale("tr").fieldLabel("Accounts", custom)).toBe("Örnek Alan");
  });
  it("names the menu items of a module as the reference does", async () => {
    const { translator } = await import("@/i18n/catalogs");
    const t = translator("tr");
    expect(t("records.chrome.exportModule", { module: t("metadata.modules.Leads.plural") })).toBe(
      "Dışa Aktar Müşteri Adayları",
    );
    expect(t("records.transfer.importItem.Contacts")).toBe("Kişileri Aktar");
  });
});

const addressColumns = {
  Accounts: {
    "Faturalama Adresi - Açık Adres": "Billing_Street",
    "Fatura - Şehir": "Billing_City",
    "Faturalama Adresi - Eyalet / İl": "Billing_State",
    "Faturalama Adresi - Posta Kodu": "Billing_Code",
    "Faturalama Adresi - Ülke / Bölge": "Billing_Country",
  },
  Contacts: {
    "Posta Adresi - Açık Adres": "Mailing_Street",
    "Posta Adresi - Şehir": "Mailing_City",
    "Posta Adresi - Eyalet / İl": "Mailing_State",
    "Posta Adresi - Posta Kodu": "Mailing_Zip",
    "Posta Adresi - Ülke / Bölge": "Mailing_Country",
  },
  Leads: {
    "Adres - Açık Adres": "Street",
    "Adres - Şehir": "City",
    "Adres - Eyalet / İl": "State",
    "Adres - Posta Kodu": "Zip_Code",
    "Adres - Ülke / Bölge": "Country",
  },
} as const;

for (const language of ["tr", "en"] as const) {
  describe(`${language} transfer with source headers`, () => {
    const locale = createTransferLocale(language);
    const ctx = {
      orgId: randomUUID(),
      orgSlug: "synthetic-transfer",
      orgName: "Synthetic",
      userId: "synthetic-user",
      role: "admin" as const,
    };
    const records = createFixtureRecordService(ctx);
    const service = createTransferService({
      records: () => records,
      authorize: async () => {},
      listActors: async () => [{ id: ctx.userId, name: "Synthetic User" }],
      locale: async () => locale,
      now: () => new Date("2026-10-29T12:00:00Z"),
    });
    it.each(["Accounts", "Contacts", "Leads"] as const)(
      "automatically maps and stores %s addresses and timestamps",
      async (module) => {
        const columns = addressColumns[module];
        const required =
          module === "Accounts"
            ? { "Firma Adı": "Synthetic Company" }
            : { Soyadı: "Synthetic Person", Şirket: "Synthetic Company" };
        const row = {
          ...required,
          ...(module === "Accounts"
            ? { "Çalışan Sayısı": "42", "İMKB Kodu": "SYN", "NACE Kodu": "6201" }
            : {}),
          ...Object.fromEntries(
            Object.keys(columns).map((header) => [
              header,
              header.includes("Ülke") ? "Türkiye" : "Synthetic Address",
            ]),
          ),
          "Oluşturma Zamanı": "2026-10-29 14:05:00",
          "Düzenleme Tarihi": "29/10/2026 14:06",
        };
        const headers = Object.keys(row);
        const preview = await service.previewImport(ctx, module, {
          name: "synthetic.csv",
          bytes: new TextEncoder().encode(serializeCsv(headers, [Object.values(row)])),
          charset: "UTF-8",
        });
        for (const [header, apiName] of Object.entries(columns))
          expect(preview.suggestedMapping[headers.indexOf(header)]?.field).toBe(apiName);
        const job = await service.runImport(ctx, module, preview.uploadId, {
          mode: "add",
          mapping: preview.suggestedMapping,
          defaults: [],
          ignoreEmptyOnUpdate: false,
        });
        expect(job.counts).toEqual({ created: 1, updated: 0, skipped: 0, errors: 0 });
        const exported = await service.runExport(ctx, { module, fields: "all" });
        expect(exported.fileName).toBe(`${locale.moduleLabel?.(module)}_2026-10-29.csv`);
        const { body } = await service.downloadExport(ctx, exported.id);
        const csv = parseCsv(new Uint8Array(await new Response(body).arrayBuffer()), {
          charset: "UTF-8",
          maxColumns: 500,
          maxRows: 5000,
        });
        const id = csv.rows.find((row) => row.some((cell) => cell === "Synthetic Address"))?.[0];
        expect(id).toBeTruthy();
        const saved = await records.get(module, id ?? "");
        for (const apiName of Object.values(columns))
          expect(saved.fields[apiName]).toBe(
            apiName.includes("Country") ? "Türkiye" : "Synthetic Address",
          );
        if (module === "Accounts") {
          expect(saved.fields.Employees).toBe(42);
          expect(saved.fields.Ticker_Symbol).toBe("SYN");
          expect(saved.fields.SIC_Code).toBe(6201);
        }
        expect(saved.fields.Created_Time).toBe("2026-10-29T11:05:00.000Z");
        expect(saved.fields.Modified_Time).toBe("2026-10-29T11:06:00.000Z");
      },
    );
    it("maps employee count, ticker and industry code aliases", async () => {
      const metadata = await records.getModule("Accounts");
      const fields = metadata.fields.filter(importable).map((field) => ({
        apiName: field.apiName,
        label: locale.fieldLabel("Accounts", field),
        type: field.dataType,
        aliases: [...locale.fieldAliases("Accounts", field)],
      }));
      expect(
        suggestMapping(["Çalışan Sayısı", "İMKB Kodu", "NACE Kodu", "Bağlandı.id"], fields).map(
          (item) => item.field,
        ),
      ).toEqual(["Employees", "Ticker_Symbol", "SIC_Code", null]);
    });
    it("resolves a standalone lookup ID without treating an unknown ID as a name", async () => {
      const foreignId = "900000000000000001";
      const account = await records.create("Accounts", { Account_Name: foreignId });
      const headers = ["Soyadı", "Firma Adı.id"];
      const preview = await service.previewImport(ctx, "Contacts", {
        name: "synthetic.csv",
        bytes: new TextEncoder().encode(
          serializeCsv(headers, [
            ["Unresolved ID", foreignId],
            ["Resolved ID", account.id],
          ]),
        ),
        charset: "UTF-8",
      });
      expect(preview.suggestedMapping.map(({ field }) => field)).toEqual([
        "Last_Name",
        "Account_Name",
      ]);
      const job = await service.runImport(ctx, "Contacts", preview.uploadId, {
        mode: "add",
        mapping: preview.suggestedMapping,
        defaults: [],
        ignoreEmptyOnUpdate: false,
      });
      expect(job.counts).toMatchObject({ created: 2, errors: 0, warnings: 1 });
      expect(job.rows).toEqual([
        { row: 2, outcome: "warning", code: "not_found", field: "Account_Name" },
      ]);
      const contacts = (
        await records.list("Contacts", {
          viewId: "all-contacts",
          page: 1,
          perPage: 10,
          filters: { field: "Last_Name", comparator: "contains", value: "solved ID" },
        })
      ).records;
      expect(
        contacts.find(({ fields }) => fields.Last_Name === "Unresolved ID")?.fields.Account_Name,
      ).toBeNull();
      expect(
        contacts.find(({ fields }) => fields.Last_Name === "Resolved ID")?.fields.Account_Name,
      ).toMatchObject({ module: "Accounts", id: account.id });
    });
    it.each(["Accounts", "Contacts", "Leads", "Deals"] as const)(
      "translates all built-in %s export headers",
      async (module) => {
        const metadata = await records.getModule(module);
        for (const field of metadata.fields) {
          const label = locale.fieldLabel(module, field);
          if (language === "en") expect(label).toBe(field.label);
          else if (
            /Address|Sales Cycle|Reason For Loss|Reporting To|Overall Sales/.test(field.label)
          )
            expect(label).not.toMatch(
              /Address|Latitude|Longitude|Duration|Reason For Loss|Reporting To/,
            );
        }
      },
    );
  });
}

it.each([
  ["tr", "Kayıt sahibi bulunamadı, içe aktaran kullanıcıya atandı"],
  ["en", "Owner not found; assigned to the importing user"],
] as const)("uses a distinct owner warning in %s", async (language, expected) => {
  const { translator } = await import("@/i18n/catalogs");
  const { reasonMessage, codeMessage } = await import("@/components/records/transfer/import/types");
  expect(reasonMessage("owner_defaulted", translator(language))).toBe(expected);
  expect(codeMessage("owner_defaulted", translator(language))).toBe(expected);
  expect(reasonMessage("value_cleared", translator(language))).not.toBe(expected);
});

const everyday = [
  "Ad",
  "Soyad",
  "Şehir",
  "İlçe",
  "Ülke",
  "Posta Kodu",
  "Cep",
  "Web Sitesi",
  "Firma",
];

describe("everyday column names", () => {
  const mapped = async (module: string, headers: string[], language: "tr" | "en" = "tr") => {
    const locale = createTransferLocale(language);
    const records = createFixtureRecordService({
      orgId: randomUUID(),
      orgSlug: "example",
      orgName: "Example",
      userId: randomUUID(),
      role: "admin",
    });
    const meta = await records.getModule(module);
    const fields = meta.fields.filter(importable).map((item) => ({
      apiName: item.apiName,
      label: locale.fieldLabel(module, item),
      type: item.dataType,
      aliases: [item.label, ...locale.fieldAliases(module, item)],
      synonyms: locale.fieldSynonyms?.(module, item) ?? [],
    }));
    return suggestMapping(headers, fields).map((column) => column.field);
  };

  it("maps Turkish and English names of a lead file", async () => {
    const fields = [
      "First_Name",
      "Last_Name",
      "City",
      "State",
      "Country",
      "Zip_Code",
      "Mobile",
      "Website",
      "Company",
    ];
    for (const language of ["tr", "en"] as const) {
      expect(await mapped("Leads", everyday, language)).toEqual(fields);
      const english = ["Given Name", "Surname", "Town", "Province", "Country", "Postcode"];
      expect(
        await mapped("Leads", [...english, "Cell Phone", "Website", "Company Name"], language),
      ).toEqual(fields);
    }
  });

  it("gives a field one column, the exact name before an everyday one", async () => {
    expect(await mapped("Leads", ["Ad", "Adı"])).toEqual([null, "First_Name"]);
    expect(await mapped("Leads", ["Cep", "Mobile"])).toEqual([null, "Mobile"]);
    expect(await mapped("Leads", ["İlçe", "İl"])).toEqual([null, "State"]);
  });

  it("leaves an address of a contact or account to the person", async () => {
    expect(await mapped("Contacts", ["Ad", "Soyad", "Firma", "Cep", "Şehir"])).toEqual([
      "First_Name",
      "Last_Name",
      "Account_Name",
      "Mobile",
      null,
    ]);
    expect(await mapped("Accounts", ["Firma", "Web", "City"])).toEqual([
      "Account_Name",
      null,
      null,
    ]);
  });
});

it.each(["en", "tr"] as const)(
  "suggests dependent mappings from both languages in the %s UI",
  async (language) => {
    const ctx = {
      orgId: randomUUID(),
      orgSlug: "example",
      orgName: "Example",
      userId: "member",
      role: "admin" as const,
    };
    const service = createTransferService({
      records: (who) => createFixtureRecordService(who),
      authorize: async () => {},
      listActors: async () => [{ id: ctx.userId, name: "Importer" }],
      locale: async () => createTransferLocale(language),
    });
    const preview = await service.previewImport(ctx, "Quotes", {
      name: "lines.csv",
      charset: "UTF-8",
      dependentField: "Quoted_Items",
      bytes: new TextEncoder().encode(
        "Üst Kayıt Kimliği,Product Code,Miktar,Liste Fiyatı,Discount Percentage,Vergi,Satır Kimliği\nA,W-1,2,5,10,Vat,row1",
      ),
    });
    expect(preview.parentColumn).toBe(0);
    expect(preview.suggestedMapping.map(({ field }) => field)).toEqual([
      null,
      "Product_Name",
      "Quantity",
      "List_Price",
      "Discount_Percentage",
      "Line_Tax",
      "id",
    ]);
  },
);
