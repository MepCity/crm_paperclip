import { buildExportModule, type ExportTable, withLayoutRequired } from "../export-module";
import table from "./export-table.json";

const built = buildExportModule(table as unknown as ExportTable, {
  apiName: "Sales_Orders",
  singularLabel: "Sales Order",
  pluralLabel: "Sales Orders",
});
export const salesOrdersMetadata = withLayoutRequired(built.metadata, ["Account_Name"]);
export const salesOrdersPicklists = built.picklists;
export const salesOrdersViews = built.views;
