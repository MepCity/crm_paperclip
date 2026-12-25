import type { ModuleApiName, ModuleMetadata } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { describe, expect, it } from "vitest";
import { translator } from "./catalogs";
import { createMetadataDisplayAdapter } from "./metadata-adapter";
import { builtInViewLabel } from "./record-labels";

describe("MetadataDisplayAdapter", () => {
  const sampleModule: ModuleMetadata = {
    apiName: "Leads",
    singularLabel: "Lead",
    pluralLabel: "Leads",
    businessCardFields: ["Company", "Email"],
    fields: [
      {
        apiName: "Company",
        label: "Company",
        dataType: "text",
        required: true,
        readOnly: false,
        unique: false,
        massUpdate: true,
        views: { view: true, create: true, edit: true, quickCreate: true },
      },
      {
        apiName: "First_Name",
        label: "First Name",
        dataType: "text",
        required: false,
        readOnly: false,
        unique: false,
        massUpdate: false,
        views: { view: false, create: true, edit: true, quickCreate: true },
      },
      {
        apiName: "Custom_Field__c",
        label: "My Custom Label",
        dataType: "text",
        required: false,
        readOnly: false,
        unique: false,
        massUpdate: false,
        views: { view: true, create: true, edit: true, quickCreate: true },
      },
      {
        apiName: "Phone",
        label: "Customized Telephone", // User customized this standard field
        dataType: "phone",
        required: false,
        readOnly: false,
        unique: false,
        massUpdate: true,
        views: { view: true, create: true, edit: true, quickCreate: true },
      },
    ],
    layout: [
      {
        label: "Lead Information",
        columnCount: 2,
        columns: [["Company"], ["First_Name"]],
        fields: ["Company", "First_Name"],
      },
      {
        label: "Custom Section",
        columnCount: 1,
        columns: [["Custom_Field__c"]],
        fields: ["Custom_Field__c"],
      },
    ],
  };

  it("translates built-in module names, field labels, and layout sections in Turkish", () => {
    const t = translator("tr");
    const adapter = createMetadataDisplayAdapter(t, "tr");

    expect(adapter.getModuleSingular("Leads")).toBe("Müşteri Adayı");
    expect(adapter.getModulePlural("Leads")).toBe("Müşteri Adayları");

    const adapted = adapter.adaptModule(sampleModule);
    expect(adapted.singularLabel).toBe("Müşteri Adayı");
    expect(adapted.pluralLabel).toBe("Müşteri Adayları");

    // Built-in fields are translated
    const company = adapted.fields.find((f) => f.apiName === "Company");
    expect(company?.label).toBe("Şirket");

    const firstName = adapted.fields.find((f) => f.apiName === "First_Name");
    expect(firstName?.label).toBe("Adı");

    // Layout sections
    expect(adapted.layout[0]?.label).toBe("Müşteri Adayı Bilgileri");
  });

  it("preserves customized and custom field labels verbatim in Turkish", () => {
    const t = translator("tr");
    const adapter = createMetadataDisplayAdapter(t, "tr");
    const adapted = adapter.adaptModule(sampleModule);

    // Custom field stays verbatim
    const custom = adapted.fields.find((f) => f.apiName === "Custom_Field__c");
    expect(custom?.label).toBe("My Custom Label");

    // Standard field with customized label stays verbatim
    const phone = adapted.fields.find((f) => f.apiName === "Phone");
    expect(phone?.label).toBe("Customized Telephone");

    // Custom layout section stays verbatim
    expect(adapted.layout[1]?.label).toBe("Custom Section");
  });

  it("returns English baseline labels in English mode", () => {
    const t = translator("en");
    const adapter = createMetadataDisplayAdapter(t, "en");

    expect(adapter.getModuleSingular("Leads")).toBe("Lead");
    expect(adapter.getModulePlural("Leads")).toBe("Leads");

    const adapted = adapter.adaptModule(sampleModule);
    expect(adapted.singularLabel).toBe("Lead");
    expect(adapted.pluralLabel).toBe("Leads");

    const company = adapted.fields.find((f) => f.apiName === "Company");
    expect(company?.label).toBe("Company");
    expect(adapted.layout[0]?.label).toBe("Lead Information");
  });

  it("names related-module filters in Turkish, including Child (Relation) pairs", () => {
    const adapter = createMetadataDisplayAdapter(translator("tr"), "tr");
    expect(adapter.getNamedLabel("Notes")).toBe("Notlar");
    expect(adapter.getNamedLabel("Closed Time")).toBe("Kapalı Zaman");
    expect(adapter.getNamedLabel("List Price")).toBe("Teklif Fiyatı");
    expect(adapter.getNamedLabel("Calls")).toBe("Aramalar");
    expect(adapter.getNamedLabel("Accounts (Connected Records)")).toBe("Firmalar (Bağlı Kayıtlar)");
    expect(adapter.getNamedLabel("Lead Product Relation (Products)")).toBe(
      "Müşteri Adayı Ürün İlişkisi (Ürünler)",
    );
    expect(adapter.getNamedLabel("Custom Thing (Products)")).toBe("Custom Thing (Products)");
    const english = createMetadataDisplayAdapter(translator("en"), "en");
    expect(english.getNamedLabel("Accounts (Connected Records)")).toBe(
      "Accounts (Connected Records)",
    );
  });

  it("translates related list titles in Turkish and preserves unknown titles", () => {
    const t = translator("tr");
    const adapter = createMetadataDisplayAdapter(t, "tr");

    expect(adapter.getRelatedListTitle("notes", "Notes")).toBe("Notlar");
    expect(adapter.getRelatedListTitle("attachments", "Attachments")).toBe("Eklentiler");
    expect(adapter.getRelatedListTitle("openActivities", "Open Activities")).toBe(
      "Açık Aktiviteler",
    );
    expect(adapter.getRelatedListTitle("open-activities", "Open Activities")).toBe(
      "Açık Aktiviteler",
    );
    expect(adapter.getRelatedListTitle("closed-activities", "Closed Activities")).toBe(
      "Kapalı Aktiviteler",
    );
    expect(adapter.getRelatedListTitle("webform-usage", "Webform Usage")).toBe("Webform Kullanımı");
    expect(adapter.getRelatedListTitle("Leads", "Leads (Converted Leads)")).toBe(
      "Müşteri Adayları (Dönüştürülen Müşteri Adayları)",
    );
    expect(adapter.getRelatedListTitle("leads", "Leads")).toBe("Müşteri Adayları");
    expect(adapter.getRelatedListTitle("Invitees", "Invitees (Invited Meetings)")).toBe(
      "Davetliler (Davet Edilen Toplantılar)",
    );
    expect(adapter.getRelatedListTitle("unknown", "Custom Related List")).toBe(
      "Custom Related List",
    );
    expect(adapter.getNamedLabel("Lead Name")).toBe("Müşteri Adayı Adı");
    expect(adapter.getNamedLabel("Custom Field Name")).toBe("Custom Field Name");
  });
});

it("translates capture vocabulary without altering record values or custom field labels", () => {
  const adapter = createMetadataDisplayAdapter(translator("tr"), "tr");
  expect(adapter.getNamedLabel("Asst Phone")).toBe("Asistanının Telefonu");
  expect(adapter.getNamedLabel("Untouched Records")).toBe("Dokunulmamış Kayıtlar");
  expect(adapter.getNamedLabel("Address - City")).toBe("Adres - Şehir");
  expect(
    adapter.getFieldLabel("Accounts", { apiName: "Account_Site", label: "Account Site" }),
  ).toBe("Firma Konumu");
  expect(adapter.getFieldLabel("Events", { apiName: "Event_Title", label: "Title" })).toBe(
    "Başlık",
  );
  expect(
    adapter.getFieldLabel("Contacts", { apiName: "Asst_Phone", label: "Asst Phone", custom: true }),
  ).toBe("Asst Phone");
  expect(adapter.getLayoutSectionLabel("Contacts", "Contact Image")).toBe("Kişi Resmi");
  expect(adapter.getRelatedListTitle("sales-orders", "Sales Orders")).toBe("Satış Siparişleri");
});

describe("Turkish names of the built-in modules", () => {
  const t = translator("tr");
  const adapter = createMetadataDisplayAdapter(t, "tr");
  const modules: ModuleApiName[] = [
    "Leads",
    "Contacts",
    "Accounts",
    "Deals",
    "Tasks",
    "Events",
    "Calls",
    "Campaigns",
    "Cases",
    "Solutions",
    "Products",
    "Quotes",
    "Invoices",
    "Sales_Orders",
    "Purchase_Orders",
    "Vendors",
    "Price_Books",
  ];
  const service = createFixtureRecordService({
    orgId: "labels-org",
    orgSlug: "labels-org",
    orgName: "Labels Org",
    userId: "labels-user",
    role: "admin",
  });
  /** Written the same way in both languages. */
  const SAME_IN_TURKISH = ["Twitter"];

  it.each(modules)("covers every field, section and stock view of %s", async (module) => {
    const metadata = await service.getModule(module);
    const missing = [
      ...metadata.fields
        .filter((field) => !SAME_IN_TURKISH.includes(field.label))
        .filter((field) => adapter.getFieldLabel(module, field) === field.label)
        .map((field) => field.label),
      ...metadata.layout
        .filter((section) => adapter.getLayoutSectionLabel(module, section.label) === section.label)
        .map((section) => section.label),
      ...(await service.listViews(module))
        .filter(
          (view) =>
            view.systemDefined &&
            builtInViewLabel(
              view,
              metadata.pluralLabel,
              adapter.getModulePlural(module, metadata.pluralLabel),
              t,
            ) === view.name,
        )
        .map((view) => view.name),
    ];
    expect(missing).toEqual([]);
  });
});

it("words the person of an activity as the reference does", () => {
  const name = { apiName: "Who_Id", label: "Contact Name" };
  const adapter = createMetadataDisplayAdapter(translator("tr"), "tr");
  for (const module of ["Tasks", "Events", "Calls"])
    expect(adapter.getFieldLabel(module, name)).toBe("İrtibat Adı");
  expect(adapter.getFieldLabel("Quotes", { ...name, apiName: "Contact_Name" })).toBe("Kişi Adı");
  expect(adapter.getFieldLabel("Tasks", { ...name, label: "Who we met" })).toBe("Who we met");
  const en = createMetadataDisplayAdapter(translator("en"), "en");
  expect(en.getFieldLabel("Tasks", name)).toBe("Contact Name");
});

it("names the fields that join two records in Turkish", () => {
  const { getFieldLabel } = createMetadataDisplayAdapter(translator("tr"), "tr");
  const name = (module: string, apiName: string, label = apiName) =>
    getFieldLabel(module, { apiName, label });
  expect([
    name("Contact_Roles", "Deal"),
    name("Contact_Roles", "Contact"),
    name("Contact_Roles", "Contact_Role", "Role Name"),
    name("Campaign_Members", "Campaign"),
    name("Campaign_Members", "Lead"),
  ]).toEqual(["Satış Fırsatı", "Kişi", "Rol Adı", "Kampanya", "Müşteri Adayı"]);
});
