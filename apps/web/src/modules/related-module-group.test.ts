import { relatedFilterRows } from "@crm/core/records/related-module-filters";
import { expect, test } from "vitest";
import { accountsFilterGroups } from "./accounts/list-filters";
import { callsFilterGroups } from "./calls/list-filters";
import { campaignsFilterGroups } from "./campaigns/list-filters";
import { casesFilterGroups } from "./cases/list-filters";
import { contactsFilterGroups } from "./contacts/list-filters";
import { dealsFilterGroups } from "./deals/list-filters";
import { buildInventoryFilterGroups } from "./inventory/filters";
import { invoicesFilterGroups } from "./invoices/list-filters";
import { leadsFilterGroups } from "./leads/list-filters";
import { meetingsFilterGroups } from "./meetings/list-filters";
import { productsFilterGroups } from "./products/list-filters";
import { quotesFilterGroups } from "./quotes/list-filters";
import { solutionsFilterGroups } from "./solutions/list-filters";
import { tasksFilterGroups } from "./tasks/list-filters";

const inventory = (module: string) =>
  buildInventoryFilterGroups(module, {
    fields: [],
    users: [],
    linkField: "id",
    currencyCode: "TRY",
  });

const groups = {
  Accounts: accountsFilterGroups,
  Appointments__s: inventory("Appointments__s"),
  Calls: callsFilterGroups,
  Campaigns: campaignsFilterGroups,
  Cases: casesFilterGroups,
  Contacts: contactsFilterGroups,
  Deal_Registrations: inventory("Deal_Registrations"),
  Deals: dealsFilterGroups,
  Events: meetingsFilterGroups,
  Invoices: invoicesFilterGroups,
  Leads: leadsFilterGroups,
  Partner_Companies: inventory("Partner_Companies"),
  Partner_Contacts: inventory("Partner_Contacts"),
  Price_Books: inventory("Price_Books"),
  Products: productsFilterGroups,
  Projects: inventory("Projects"),
  Purchase_Orders: inventory("Purchase_Orders"),
  Quotes: quotesFilterGroups,
  Sales_Orders: inventory("Sales_Orders"),
  Services__s: inventory("Services__s"),
  Solutions: solutionsFilterGroups,
  Tasks: tasksFilterGroups,
  Vendors: inventory("Vendors"),
};

test("every module with related rows shows them, usable wherever the relation exists", () => {
  expect(Object.keys(groups)).toEqual(Object.keys(relatedFilterRows).sort());
  for (const [module, list] of Object.entries(groups)) {
    const items = list.find((group) => group.id === "related")?.items ?? [];
    expect(items.map((item) => item.label)).toEqual(
      relatedFilterRows[module]?.map((row) => row.label),
    );
    relatedFilterRows[module]?.forEach((row, index) => {
      expect(items[index]?.relatedModule?.module).toBe(row.relation);
      expect(Boolean(items[index]?.disabled || items[index]?.laterModule)).toBe(!row.relation);
    });
  }
});

test("Accounts can be filtered by the records that name an account", () => {
  const items = accountsFilterGroups.find((group) => group.id === "related")?.items ?? [];
  expect(items.filter((item) => item.relatedModule).map((item) => item.label)).toEqual([
    "Accounts (Member Accounts)",
    "Appointments",
    "Cases",
    "Contacts",
    "Deals",
    "Emails",
    "Invoices",
    "Leads (Converted Leads)",
    "Projects",
    "Quotes",
    "Sales Orders",
  ]);
  expect(items.find((item) => item.label === "Contacts")?.relatedModule).toEqual({
    module: "Contacts",
    fieldModule: "Contacts",
    parentLabel: "Accounts",
  });
});
