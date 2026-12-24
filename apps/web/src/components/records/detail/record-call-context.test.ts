import { expect, test } from "vitest";
import { createsActivities } from "./record-call-context";

test("records an activity can be about can start one", () => {
  const parents = "Leads Contacts Accounts Deals Campaigns Cases Solutions Products Quotes";
  const documents = "Sales_Orders Purchase_Orders Invoices Vendors Projects CustomModule1";
  for (const module of `${parents} ${documents}`.split(" "))
    expect(createsActivities(module), module).toBe(true);
  for (const module of ["Tasks", "Events", "Calls", "Price_Books", "Appointments__s"])
    expect(createsActivities(module), module).toBe(false);
});
