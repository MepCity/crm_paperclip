import type { FieldValue, ListQuery, RecordData } from "@crm/core/records";

/** Reads records of another module, as the detail screen's record service lists them. */
export type FindRecords = (module: string, query: ListQuery) => Promise<readonly RecordData[]>;

const refId = (value: FieldValue | undefined): string | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "id" in value
    ? (value.id as string)
    : null;

/**
 * Invoices that a conversion of this quote produced. Nothing stores the source quote, so an
 * invoice counts when it carries what the conversion copies and the user cannot leave out: the
 * same Subject, Account and Deal. Used only to warn before converting again (N9), never to refuse.
 */
export function invoicesFromQuote(
  quote: RecordData,
  invoices: readonly RecordData[],
): RecordData[] {
  const subject = quote.fields.Subject;
  if (typeof subject !== "string" || !subject) return [];
  return invoices.filter(
    (invoice) =>
      invoice.fields.Subject === subject &&
      refId(invoice.fields.Account_Name) === refId(quote.fields.Account_Name) &&
      refId(invoice.fields.Deal_Name__s) === refId(quote.fields.Deal_Name),
  );
}

export async function findInvoicesFromQuote(
  quote: RecordData,
  find: FindRecords,
): Promise<RecordData[]> {
  const subject = quote.fields.Subject;
  if (typeof subject !== "string" || !subject) return [];
  const invoices = await find("Invoices", {
    viewId: "all-invoices",
    page: 1,
    perPage: 100,
    filters: { field: "Subject", comparator: "equal", value: subject },
  });
  return invoicesFromQuote(quote, invoices);
}
