import { fixtureMetadataBaselines } from "@crm/core/records/fixture/metadata-projection";
import { arrangeTranslations, type StoredName, type Translation } from "@crm/core/translations";
import { moduleNamesOf } from "@crm/core/translations/catalogue";
import { describe, expect, it } from "vitest";
import { type MessageKey, translator } from "@/i18n/catalogs";
import { createMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { withModuleNames } from "@/i18n/module-names";
import { shownModuleNames, translatedRelatedList } from "@/i18n/name-translations";
import { withReadyTexts } from "./names";

const stored: StoredName[] = fixtureMetadataBaselines().flatMap((module) =>
  moduleNamesOf(module, module),
);

describe.each(["en", "tr"] as const)("the names of the product in %s", (language) => {
  const all = withReadyTexts(stored, language);
  const offered = new Set(all.map(({ key }) => key));
  const names = stored.filter(({ key }) => offered.has(key));
  const marked = (text: string) => `«${text}»`;
  const translations = arrangeTranslations(
    Object.fromEntries(
      all.map(({ key, source }): [string, Translation] => [key, [source, marked(source)]]),
    ),
  );
  const shown = shownModuleNames(null, translations);
  const t = withModuleNames(translator(language), shown, (key) =>
    translatedRelatedList(translations, key),
  );
  const display = createMetadataDisplayAdapter(t, language, null, translations);

  it("has one key for each name", () => {
    expect(offered.size).toBe(all.length);
  });

  it("shows the organization's translation of every one of them", () => {
    const missed = names.filter((name) => {
      const { source, module } = name;
      const text =
        name.kind === "Modules"
          ? t(`metadata.modules.${module}.${name.form}` as MessageKey)
          : name.kind === "Layouts"
            ? display.getLayoutLabel(module, source)
            : name.kind === "Sections"
              ? display.getLayoutSectionLabel(module, source)
              : name.kind === "Fields"
                ? display.getFieldLabel(module, { apiName: name.field, label: source })
                : display.getPicklistOptionLabel(module, name.field, {
                    storedValue: name.value,
                    displayValue: source,
                  });
      return text !== marked(source);
    });
    expect(missed).toEqual([]);
    expect(t("metadata.relatedLists.notes")).toMatch(/^«/);
  });

  it("changes nothing when it is asked twice, and no stored value", () => {
    const module = fixtureMetadataBaselines().find(({ apiName }) => apiName === "Leads");
    const field = module?.fields.find(({ apiName }) => apiName === "Lead_Status");
    if (!module || !field) throw new Error("No lead status");
    const once = display.adaptField("Leads", field);
    expect(display.adaptField("Leads", once)).toEqual(once);
    expect(once.picklist?.map((option) => option.storedValue)).toEqual(
      field.picklist?.map((option) => option.storedValue),
    );
  });
});

it("lets go of a translation when the name it was made for changes", () => {
  const translations = arrangeTranslations({
    "Fields.Leads.Colour": ["Colour", "Renk"],
    "Modules.Leads.plural": ["Prospects", "Adaylar"],
  });
  const display = createMetadataDisplayAdapter(translator("tr"), "tr", null, translations);
  const label = (text: string) =>
    display.getFieldLabel("Leads", { apiName: "Colour", label: text, custom: true });
  expect(label("Colour")).toBe("Renk");
  expect(label("Shade")).toBe("Shade");
  const own = { singular: "Prospect", plural: "Prospects" };
  expect(shownModuleNames({ Leads: own }, translations)?.Leads?.plural).toBe("Adaylar");
  expect(shownModuleNames(null, translations)).toEqual({});
});

it("keeps two values with one translation apart", () => {
  const translations = arrangeTranslations({
    "PicklistValues.Leads.Colour.Red": ["Red", "Koyu"],
    "PicklistValues.Leads.Colour.Blue": ["Blue", "Koyu"],
  });
  const display = createMetadataDisplayAdapter(translator("tr"), "tr", null, translations);
  const field = display.adaptField("Leads", {
    apiName: "Colour",
    label: "Colour",
    dataType: "picklist",
    custom: true,
    picklist: ["Red", "Blue"].map((value) => ({ storedValue: value, displayValue: value })),
  } as unknown as Parameters<typeof display.adaptField>[1]);
  expect(field.picklist).toEqual([
    { storedValue: "Red", displayValue: "Koyu" },
    { storedValue: "Blue", displayValue: "Koyu" },
  ]);
});
