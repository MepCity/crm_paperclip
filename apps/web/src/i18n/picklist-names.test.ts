import type { FieldDefinition, OrgContext } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { fixtureMetadataBaselines } from "@crm/core/records/fixture/metadata-projection";
import { arrangeTranslations, nameKey } from "@crm/core/translations/model";
import { describe, expect, it } from "vitest";
import { english, translator, turkish } from "./catalogs";
import { createMetadataDisplayAdapter } from "./metadata-adapter";
import {
  NO_VALUE,
  ORIGINAL_NAMES,
  shippedOptions,
  withTranslatedModule,
} from "./name-translations";

// The rows of deal teams are there only while team selling is on.
const ctx = { orgId: "picklist-names", orgSlug: "o", orgName: "O", userId: "u", role: "admin" };
const service = createFixtureRecordService(ctx as OrgContext, { system: true });
await service.dealTeams?.configure(
  {
    layoutIds: ["Deals:layout:default"],
    roles: [{ name: "Engineer", active: true, revenue: 0, overlay: 0 }],
    ...{ preferred: false, splits: { revenue: true, overlay: true } },
  },
  0,
);
const [engineer] = (await service.dealTeams?.setup())?.roles ?? [];
const teamColumns = (await service.getModule("Deals")).fields
  .flatMap((field) => (field.apiName === "Deal_Team__s" ? (field.subform?.columns ?? []) : []))
  // The roles that an organization made have the names it gave them.
  .map(({ picklist, ...column }) => ({
    ...column,
    ...(picklist
      ? { picklist: picklist.filter(({ storedValue }) => storedValue !== engineer?.id) }
      : {}),
  }));
const modules = new Map(
  fixtureMetadataBaselines().map((module) => [
    module.apiName,
    module.apiName === "Deals"
      ? { ...module, fields: [...module.fields, ...(teamColumns as unknown as FieldDefinition[])] }
      : module,
  ]),
);
const fieldOf = (module: string, apiName: string) => {
  const field = modules.get(module)?.fields.find((item) => item.apiName === apiName);
  if (!field) throw new Error(`No ${module}.${apiName}`);
  return field;
};
const valuesOf = (tree: typeof english.metadata.picklistValues) =>
  Object.entries(tree).flatMap(([module, fields]) =>
    Object.entries(fields).flatMap(([field, values]) =>
      Object.entries(values as Record<string, string>).map(
        ([value, text]) => [module, field, value, text] as const,
      ),
    ),
  );
const label = (
  display: ReturnType<typeof createMetadataDisplayAdapter>,
  module: string,
  field: string,
  storedValue: string,
  displayValue = storedValue,
) => display.getPicklistOptionLabel(module, field, { storedValue, displayValue });

describe("shipped names of picklist values", () => {
  it("belong to values the product has, under the name it gives them", () => {
    const wrong = valuesOf(english.metadata.picklistValues).filter(
      ([module, field, value, text]) =>
        fieldOf(module, field).picklist?.find((option) => option.storedValue === value)
          ?.displayValue !== text,
    );
    expect(wrong).toEqual([]);
  });

  // A new module or value without a Turkish name fails here. States and provinces are proper names
  // the product shows as they are stored; nothing else is left out.
  const PROPER_NAMES = /^((Billing|Shipping|Mailing|Other)_)?State$/;

  it("give every built-in value of every module a Turkish name", () => {
    const missing = [...modules.values()].flatMap((module) =>
      module.fields.flatMap((field) => {
        if (PROPER_NAMES.test(field.apiName)) return [];
        const texts = shippedOptions(module.apiName, field.apiName)?.texts ?? {};
        return (field.picklist ?? [])
          .filter(({ storedValue }) => storedValue !== NO_VALUE && !texts[storedValue])
          .map(({ storedValue }) => `${module.apiName}.${field.apiName}: ${storedValue}`);
      }),
    );
    expect(missing).toEqual([]);
  });

  it("keep the English word only where Turkish uses it too", () => {
    const same = new Set(
      valuesOf(turkish.metadata.picklistValues)
        .filter(
          ([module, field, value, text]) =>
            text === (shippedOptions(module, field)?.sources[value] ?? value),
        )
        .map(([, , , text]) => text),
    );
    expect([...same].sort()).toEqual(
      [
        ...["AltvetPet Inc.", "LexPon Inc.", "MetBeat Corp."],
        ...["BlueDart", "DHL", "FedEX", "UPS", "USPS"],
        ...["Facebook", "X (Twitter)", "ERP", "Web", "Demo", "Normal", "M", "Dr.", "Prof."],
      ].sort(),
    );
  });

  it("cover no value a field does not have, each with its own text", () => {
    for (const [module, fields] of Object.entries(turkish.metadata.picklistValues))
      for (const [field, texts] of Object.entries(fields)) {
        const values = (fieldOf(module, field).picklist ?? [])
          .map((option) => option.storedValue)
          .filter((value) => value !== NO_VALUE);
        expect(Object.keys(texts).sort(), `${module}.${field}`).toEqual(values.sort());
        expect(new Set(Object.values(texts)).size, `${module}.${field}`).toBe(values.length);
      }
    const countries = Object.values(turkish.metadata.countries);
    expect(new Set(countries).size).toBe(countries.length);
  });

  const tr = createMetadataDisplayAdapter(translator("tr"), "tr");
  const en = createMetadataDisplayAdapter(translator("en"), "en");

  it("are shown in Turkish and leave the stored value alone", () => {
    expect(label(tr, "Services__s", "Availability_Type", "Every Business Day")).toBe("Her İş Günü");
    expect(label(en, "Services__s", "Availability_Type", "Every Business Day")).toBe(
      "Every Business Day",
    );
    expect(label(tr, "Tasks", "Status", "Waiting on someone else", "Waiting for input")).toBe(
      "Girdi Bekleniyor",
    );
    const field = fieldOf("Tasks", "Priority");
    const shown = tr.adaptField("Tasks", field);
    expect(shown.picklist?.map((option) => option.storedValue)).toEqual(
      field.picklist?.map((option) => option.storedValue),
    );
    expect(tr.adaptField("Tasks", shown)).toEqual(shown);
  });

  it("name stages, sources, countries and the empty value too", () => {
    expect(label(tr, "Deals", "Stage", "Closed Won")).toBe("Kazanıldı");
    expect(label(tr, "Leads", "Lead_Source", "Cold Call")).toBe("Soğuk Arama");
    expect(label(tr, "Quotes", "Billing_Country", "Germany")).toBe("Almanya");
    expect(label(tr, "Cases", "Priority", "-None-")).toBe("-Yok-");
    expect(label(en, "Cases", "Priority", "-None-")).toBe("-None-");
  });

  it("name the first pipeline and keep the rate of a tax", () => {
    const display = createMetadataDisplayAdapter(translator("tr"), "tr");
    const text = (module: string, field: string, storedValue: string, displayValue: string) =>
      display.getPicklistOptionLabel(module, field, { storedValue, displayValue });
    expect(text("Deals", "Pipeline", "Standard", "Standard")).toBe("Standart");
    expect(text("Deals", "Pipeline", "Standard", "Sales")).toBe("Sales");
    expect(text("Products", "Tax", "Vat", "Vat - 0.0 %")).toBe("KDV - %0");
    expect(text("Products", "Tax", "Vat", "Vat - 20.0 %")).toBe("KDV - %20");
    expect(text("Quotes", "Header_Tax", "Vat", "Vat - 7.5 %")).toBe("KDV - %7.5");
    expect(text("Products", "Tax", "Vat", "My tax - 20 %")).toBe("My tax - 20 %");
  });

  it("leave what the organization made alone, except for the empty value", () => {
    expect(label(tr, "CustomModule1", "Country", "Germany")).toBe("Germany");
    expect(label(tr, "Deals", "Stage", "Pilot")).toBe("Pilot");
    expect(label(tr, "CustomModule1", "Colour", "-None-")).toBe("-Yok-");
  });

  it("give way to the organization's translation, and to a name it changed", () => {
    const own = arrangeTranslations({
      [nameKey("PicklistValues", "Tasks", "Priority", "High")]: ["High", "Acil"],
    });
    const display = createMetadataDisplayAdapter(translator("tr"), "tr", null, own);
    expect(label(display, "Tasks", "Priority", "High")).toBe("Acil");
    expect(label(display, "Tasks", "Priority", "Low")).toBe("Düşük");
    expect(label(display, "Tasks", "Priority", "High", "Urgent")).toBe("Urgent");
  });

  it("reach the screens that read a module, but not those that change its names", () => {
    const tasks = modules.get("Tasks");
    if (!tasks) throw new Error("No tasks");
    const priority = (names: typeof ORIGINAL_NAMES | null, language: "en" | "tr") =>
      withTranslatedModule(names, language, tasks)
        .fields.find(({ apiName }) => apiName === "Priority")
        ?.picklist?.map((option) => option.displayValue);
    expect(priority(null, "tr")).toContain("En Yüksek");
    expect(priority(null, "en")).toContain("Highest");
    expect(priority(ORIGINAL_NAMES, "tr")).toContain("Highest");
    expect(withTranslatedModule(null, "tr", tasks)).toBe(withTranslatedModule(null, "tr", tasks));
  });
});

describe("options of a global set", () => {
  const option = (value: string) => ({ storedValue: value, displayValue: value });
  const field = {
    ...fieldOf("Leads", "Rating"),
    ...{ apiName: "Channel", globalSet: "Source__s", alphabetical: true as const },
    picklist: [NO_VALUE, "Advertisement", "Cold Call", "Chat"].map(option),
  };
  const shown = (language: "en" | "tr") =>
    withTranslatedModule(null, language, {
      apiName: "Accounts",
      fields: [field],
    }).fields[0]?.picklist?.map(({ displayValue }) => displayValue);

  it("have the names of the ready-made set in any field, in the order of the language", () => {
    expect(shown("en")).toEqual([NO_VALUE, "Advertisement", "Chat", "Cold Call"]);
    const turkishNames = shown("tr") ?? [];
    expect(turkishNames.slice(1)).toEqual(
      [...turkishNames.slice(1)].sort(new Intl.Collator("tr").compare),
    );
    expect(turkishNames).toContain("Reklam");
  });
});
