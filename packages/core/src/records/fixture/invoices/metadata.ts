import {
  buildExportModule,
  type ExportTable,
  withLayoutRequired,
  withProductLines,
} from "../export-module";
import table from "./export-table.json";

const built = buildExportModule(
  table as unknown as ExportTable,
  {
    apiName: "Invoices",
    singularLabel: "Invoice",
    pluralLabel: "Invoices",
  },
  ["Invoice_Number", "Status", "Due_Date", "Owner", "Grand_Total"],
);
export const invoicesMetadata = withProductLines(
  withLayoutRequired(built.metadata, ["Account_Name"]),
  "Invoiced_Items",
);
export const invoicesPicklists = built.picklists;
export const invoicesViews = built.views;
