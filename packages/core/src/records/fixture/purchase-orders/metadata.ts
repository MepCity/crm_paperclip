import {
  buildExportModule,
  type ExportTable,
  withLayoutRequired,
  withProductLines,
} from "../export-module";
import table from "./export-table.json";

const built = buildExportModule(table as unknown as ExportTable, {
  apiName: "Purchase_Orders",
  singularLabel: "Purchase Order",
  pluralLabel: "Purchase Orders",
});
export const purchaseOrdersMetadata = withProductLines(
  withLayoutRequired(built.metadata, ["Vendor_Name"]),
  "Purchase_Items",
);
export const purchaseOrdersPicklists = built.picklists;
export const purchaseOrdersViews = built.views;
