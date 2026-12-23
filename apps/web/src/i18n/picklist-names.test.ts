import { fixtureMetadataBaselines } from "@crm/core/records/fixture/metadata-projection";
import { arrangeTranslations, nameKey } from "@crm/core/translations/model";
import { describe, expect, it } from "vitest";
import { english, translator, turkish } from "./catalogs";
import { createMetadataDisplayAdapter } from "./metadata-adapter";
import { ORIGINAL_NAMES, withTranslatedModule } from "./name-translations";

const modules = new Map(fixtureMetadataBaselines().map((module) => [module.apiName, module]));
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

  it("cover every value of their fields but the empty one, each with its own text", () => {
    for (const [module, fields] of Object.entries(turkish.metadata.picklistValues))
      for (const [field, texts] of Object.entries(fields)) {
        const values = (fieldOf(module, field).picklist ?? [])
          .map((option) => option.storedValue)
          .filter((value) => value !== "-None-");
        expect(Object.keys(texts).sort(), `${module}.${field}`).toEqual(values.sort());
        expect(new Set(Object.values(texts)).size, `${module}.${field}`).toBe(values.length);
      }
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

  it("leave deal stages and lead sources to the organization", () => {
    expect(label(tr, "Deals", "Stage", "Closed Won")).toBe("Closed Won");
    expect(label(tr, "Leads", "Lead_Source", "Cold Call")).toBe("Cold Call");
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
