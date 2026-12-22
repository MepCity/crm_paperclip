import { buildExportModule, type ExportTable } from "../export-module";
import table from "./export-table.json";

const built = buildExportModule(table as unknown as ExportTable, {
  apiName: "Vendors",
  singularLabel: "Vendor",
  pluralLabel: "Vendors",
});
export const vendorsMetadata = built.metadata;
export const vendorsPicklists = built.picklists;
export const vendorsViews = built.views;
