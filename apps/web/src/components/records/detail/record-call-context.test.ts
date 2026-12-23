import { expect, test } from "vitest";
import { ACTIVITY_PARENT_MODULES } from "./record-call-context";

test("only the activity parent modules enable the Phone Call control", () => {
  expect([...ACTIVITY_PARENT_MODULES].sort()).toEqual([
    "Accounts",
    "Campaigns",
    "Contacts",
    "Deals",
    "Invoices",
    "Leads",
    "Quotes",
  ]);
  expect(ACTIVITY_PARENT_MODULES.includes("Cases")).toBe(false);
});
