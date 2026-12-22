import type { RecordData } from "@crm/core/records";
import { expect, test, vi } from "vitest";
import { findInvoicesFromQuote, invoicesFromQuote } from "./quote-invoices";

const account = { module: "Accounts", id: "a1", name: "Acme" };
const deal = { module: "Deals", id: "d1", name: "Deal" };
const record = (id: string, fields: RecordData["fields"]): RecordData =>
  ({ id, fields }) as RecordData;
const quote = record("q1", { Subject: "Offer", Account_Name: account, Deal_Name: deal });

test("an invoice with the quote's subject, account and deal counts as converted from it", () => {
  const converted = record("i1", { Subject: "Offer", Account_Name: account, Deal_Name__s: deal });
  const otherAccount = record("i2", {
    Subject: "Offer",
    Account_Name: { ...account, id: "a2" },
    Deal_Name__s: deal,
  });
  const noDeal = record("i3", { Subject: "Offer", Account_Name: account, Deal_Name__s: null });
  expect(invoicesFromQuote(quote, [converted, otherAccount, noDeal]).map((i) => i.id)).toEqual([
    "i1",
  ]);
});

test("asks the invoices list by subject only", async () => {
  const find = vi.fn().mockResolvedValue([]);
  await findInvoicesFromQuote(quote, find);
  expect(find).toHaveBeenCalledWith(
    "Invoices",
    expect.objectContaining({
      filters: { field: "Subject", comparator: "equal", value: "Offer" },
    }),
  );
});
