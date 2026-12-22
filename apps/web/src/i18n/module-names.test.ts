import { expect, test } from "vitest";
import { translator } from "./catalogs";
import { createMetadataDisplayAdapter } from "./metadata-adapter";
import { renamedModules, withModuleNames } from "./module-names";

const names = renamedModules([
  ["Leads", { singularLabel: "Aday", pluralLabel: "Adaylar" }],
  ["Events", { pluralLabel: "Visits" }],
  ["Deals", { singularLabel: "Deal", pluralLabel: "Deals" }],
  ["Unknown", { pluralLabel: "Other" }],
]);

test("only names that differ from the built-in ones replace them", () => {
  expect(names).toEqual({
    Leads: { singular: "Aday", plural: "Adaylar" },
    Events: { singular: "Meeting", plural: "Visits" },
    Meetings: { singular: "Meeting", plural: "Visits" },
  });
});

test.each(["en", "tr"] as const)("a renamed module has its name everywhere in %s", (language) => {
  const t = withModuleNames(translator(language), names);
  expect(t("metadata.modules.Leads.plural")).toBe("Adaylar");
  expect(t("shell.leads")).toBe("Adaylar");
  expect(t("shell.lead")).toBe("Aday");
  expect(t("shell.meetings")).toBe("Visits");
  expect(t("records.transfer.importItem.Leads")).toBe(
    language === "en" ? "Import Adaylar" : "Adaylar İçe Aktar",
  );
  expect(t("shell.deals")).toBe(translator(language)("shell.deals"));
  const adapter = createMetadataDisplayAdapter(t, language, names);
  expect(adapter.getModuleSingular("Leads", "Lead")).toBe("Aday");
  expect(adapter.getModulePlural("Meetings", "Meetings")).toBe("Visits");
});
