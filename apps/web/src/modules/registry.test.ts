import type { FieldDefinition, RecordData } from "@crm/core/records";
import { expect, test } from "vitest";
import type { ListQueryConfig } from "@/lib/records/list-page-query";
import { accountsScreenDefinition } from "./accounts/definition";
import { callsScreenDefinition } from "./calls/definition";
import { dealsScreenDefinition } from "./deals/definition";
import { getModuleEntries, moduleEntry, moduleEntryByTab } from "./directory";
import { leadsScreenDefinition } from "./leads/definition";
import { listQueryConfig } from "./list-query-config";
import { meetingsScreenDefinition } from "./meetings/definition";
import { pickerFilters } from "./picker-filters";
import { productsScreenDefinition } from "./products/definition";
import { getModuleScreens, resolveModuleScreen, resolveModuleScreenByApiName } from "./registry";
import { tasksScreenDefinition } from "./tasks/definition";

test("the shipped modules is registered", () => {
  expect(getModuleScreens().map((definition) => definition.tab)).toEqual([
    "Leads",
    "Contacts",
    "Accounts",
    "Deals",
    "Tasks",
    "Meetings",
    "Calls",
    "Campaigns",
    "Cases",
    "Solutions",
    "Products",
    "Quotes",
    "SalesOrders",
    "PurchaseOrders",
    "Invoices",
    "Vendors",
    "PriceBooks",
    "Services",
    "Appointments",
    "PartnerCompanies",
    "PartnerContacts",
    "DealRegistrations",
    "Projects",
  ]);
  expect(resolveModuleScreen("Leads")).toBe(leadsScreenDefinition);
  expect(resolveModuleScreen("Accounts")).toBe(accountsScreenDefinition);
  expect(resolveModuleScreen("Deals")).toBe(dealsScreenDefinition);
  expect(resolveModuleScreen("Tasks")).toBe(tasksScreenDefinition);
  expect(resolveModuleScreen("Meetings")).toBe(meetingsScreenDefinition);
  expect(resolveModuleScreen("Calls")).toBe(callsScreenDefinition);
  expect(resolveModuleScreen("Products")).toBe(productsScreenDefinition);
  expect(resolveModuleScreen("Unknown")).toBeUndefined();
});

test("the module maps event kinds before the shared timeline draws them", () => {
  expect(leadsScreenDefinition.detail.timeline.normalizeEventKind("lead_image_upload")).toBe(
    "image_upload",
  );
  expect(leadsScreenDefinition.detail.timeline.normalizeEventKind("other")).toBe("other");
});

test("the directory that every page reads says the same as the screens", () => {
  const screens = [...getModuleScreens(), resolveModuleScreenByApiName("CustomModule1")];
  expect(getModuleEntries().map(({ apiName }) => apiName)).toEqual(
    getModuleScreens().map(({ apiName }) => apiName),
  );
  for (const screen of screens) {
    if (!screen) throw new Error("No screens for a made module.");
    const entry = moduleEntry(screen.apiName);
    const { apiName, tab, singularLabel, pluralLabel, pageTitle, list, form, detail } = screen;
    expect(entry).toMatchObject({ apiName, tab, singularLabel, pluralLabel, pageTitle });
    expect({ group: undefined, ...entry?.navigation }).toEqual({
      group: undefined,
      ...screen.navigation,
    });
    expect(entry?.search).toEqual(screen.search);
    expect(entry?.list.linkField).toBe(list.linkField);
    expect(entry?.detail.linkedParties).toEqual(detail.linkedParties);
    expect(entry?.form.recordPickerChrome).toBe(form.recordPickerChrome);
    expect(moduleEntryByTab(tab)).toBe(entry);
    const examples: RecordData["fields"][] = [
      {},
      {
        [list.linkField]: "Example",
        Subject: "Subject",
        Salutation: "Dr.",
        Who_Id: { id: "7", module: "Contacts", name: "Somebody" },
      },
    ];
    for (const fields of examples)
      expect(entry?.detail.header({ id: "1", fields }).title).toBe(
        detail.header({ id: "1", fields }).title,
      );
  }
  expect(moduleEntry("Unknown")).toBeUndefined();
  expect(moduleEntryByTab("Unknown")).toBeUndefined();
});

test("the window that picks records filters like the list of the module", () => {
  const fields: FieldDefinition[] = (
    ["text", "picklist", "ownerlookup", "currency", "datetime", "boolean"] as const
  ).map((dataType) => ({
    apiName: `Any_${dataType}`,
    label: `Any ${dataType}`,
    dataType,
    required: false,
    readOnly: false,
    massUpdate: true,
    views: { create: true, edit: true, view: true, quickCreate: false },
    unique: false,
    picklist: [{ storedValue: "a", displayValue: "A" }],
  }));
  const users = [{ userId: "7", name: "Somebody", email: "somebody@example.test" }];
  for (const screen of [...getModuleScreens(), resolveModuleScreenByApiName("CustomModule1")]) {
    if (!screen) throw new Error("No screens for a made module.");
    const filters = pickerFilters(screen.apiName);
    const input = { fields, users, linkField: screen.list.linkField, currencyCode: "TRY" };
    // As text, for a filter may hold functions of its own.
    expect(JSON.stringify(filters?.buildFilterGroups(input))).toBe(
      JSON.stringify(screen.buildFilterGroups(input)),
    );
    expect(filters?.linkFieldLabel, screen.apiName).toBe(screen.list.linkFieldLabel);
  }
  expect(pickerFilters("Unknown")).toBeUndefined();
});

test("list prefetch uses the same query inputs as every module screen", () => {
  const inputs = ({
    module,
    linkField,
    linkFieldLabel,
    sortFieldLabels,
    presentations,
    defaultPresentation,
    allDayField,
  }: ListQueryConfig) => ({
    module,
    linkField,
    linkFieldLabel,
    sortFieldLabels,
    presentations,
    defaultPresentation,
    allDayField,
  });
  for (const screen of [...getModuleScreens(), resolveModuleScreenByApiName("CustomModule1")]) {
    if (!screen) throw new Error("No screens for a made module.");
    const config = listQueryConfig(screen.apiName);
    if (!config) throw new Error(`Missing list query config for ${screen.apiName}`);
    expect(inputs(config), screen.apiName).toEqual(inputs(screen.list));
  }
  expect(listQueryConfig("Unknown")).toBeUndefined();
});
