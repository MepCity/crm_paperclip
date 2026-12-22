import { buildExportModule, type ExportTable } from "../export-module";
import table from "./export-table.json";

const built = buildExportModule(table as unknown as ExportTable, {
  apiName: "Price_Books",
  singularLabel: "Price Book",
  pluralLabel: "Price Books",
});
export const priceBooksMetadata = built.metadata;
export const priceBooksPicklists = built.picklists;
export const priceBooksViews = built.views;
