import { buildExportModule, type ExportTable, withLayoutRequired } from "../export-module";
import table from "./export-table.json";

const built = buildExportModule(table as unknown as ExportTable, {
  apiName: "Invoices",
  singularLabel: "Invoice",
  pluralLabel: "Invoices",
});
export const invoicesMetadata = withLayoutRequired(built.metadata, ["Account_Name"]);
export const invoicesPicklists = built.picklists;
export const invoicesViews = built.views;
