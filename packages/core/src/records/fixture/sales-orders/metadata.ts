import {
  buildExportModule,
  type ExportTable,
  withLayoutRequired,
  withProductLines,
} from "../export-module";
import table from "./export-table.json";

const built = buildExportModule(table as unknown as ExportTable, {
  apiName: "Sales_Orders",
  singularLabel: "Sales Order",
  pluralLabel: "Sales Orders",
});
export const salesOrdersMetadata = withProductLines(
  withLayoutRequired(built.metadata, ["Account_Name"]),
  "Ordered_Items",
);
export const salesOrdersPicklists = built.picklists;
export const salesOrdersViews = built.views;
