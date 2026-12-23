import type { RecordData } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { expect, test, vi } from "vitest";
import { invoicesScreenDefinition } from "./invoices/definition";
import { quotesScreenDefinition } from "./quotes/definition";

const DOCUMENTS = [
  ["Quotes", quotesScreenDefinition, "Quote_Stage", "Valid_Till"],
  ["Invoices", invoicesScreenDefinition, "Status", "Due_Date"],
] as const;

async function metadataOf(module: "Quotes" | "Invoices") {
  const records = createFixtureRecordService({ orgId: "doc-detail", userId: "u" } as never);
  return records.getModule(module);
}

const record: RecordData = {
  id: "d1",
  fields: {
    Subject: "Spring offer",
    Quote_Number: "17",
    Invoice_Number: "17",
    Quote_Stage: "Draft",
    Status: "Created",
    Valid_Till: "2026-12-31",
    Due_Date: "2026-12-31",
    Owner: { module: "Users", id: "u", name: "Ada" },
    Grand_Total: 120,
    Tag: [],
    Connected_To__s: null,
    Last_Activity_Time: null,
    Billing_Country: "Türkiye",
    Billing_Street: "Moda Cd. 5",
    Billing_City: "İstanbul",
    Billing_Code: "34710",
    Billing_Latitude: "40.98",
    Shipping_City: "Ankara",
  },
};

test.each(DOCUMENTS)("%s fill the summary card", async (module, definition, status, date) => {
  const metadata = await metadataOf(module);
  const card = definition.detail.businessCard(metadata, record);
  expect(card.map(({ field }) => field.apiName)).toEqual([
    `${module.slice(0, -1)}_Number`,
    status,
    date,
    "Owner",
    "Grand_Total",
  ]);
  expect(card.at(-1)?.value).toBe(120);
});

test.each(DOCUMENTS)("%s show each address as one row", async (module, definition) => {
  const metadata = await metadataOf(module);
  const sections = definition.detail.sections(metadata, record);
  const address = sections.find(({ title }) => title === "Address Information");
  expect(address?.fields.map((row) => [row.field.apiName, row.column, row.value])).toEqual([
    ["Billing_Address", "left", "Türkiye, Moda Cd. 5, İstanbul, 34710"],
    ["Shipping_Address", "right", "Ankara"],
  ]);
  const painted = sections.flatMap(({ fields }) => fields.map(({ field }) => field.apiName));
  for (const name of ["Tag", "Connected_To__s", "Last_Activity_Time", "Billing_City"])
    expect(painted).not.toContain(name);
});

test.each(DOCUMENTS)("%s leave a hidden address part out", async (module, definition) => {
  const metadata = await metadataOf(module);
  const hidden = {
    ...metadata,
    fields: metadata.fields.map((field) =>
      field.apiName === "Billing_Street"
        ? { ...field, views: { ...field.views, view: false } }
        : field,
    ),
  };
  const address = definition.detail
    .sections(hidden, record)
    .find(({ title }) => title === "Address Information");
  expect(address?.fields[0]?.value).toBe("Türkiye, İstanbul, 34710");
});

test.each(DOCUMENTS)("%s offer Export to PDF and Send Email", (_module, definition) => {
  const onExportPdf = vi.fn();
  const items = definition.detail
    .moreOptions({ onClone: vi.fn(), onDelete: vi.fn(), onPrintPreview: vi.fn(), onExportPdf })
    .flatMap((group) => group.items);
  const ids = items.map(({ id }) => id);
  const print = ids.indexOf("print-preview");
  expect(ids.slice(print, print + 3)).toEqual(["print-preview", "export-pdf", "send-email"]);
  items.find(({ id }) => id === "export-pdf")?.onAction?.();
  expect(onExportPdf).toHaveBeenCalledTimes(1);
});
