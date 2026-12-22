import { buildExportModule, type ExportTable, withLayoutRequired } from "../export-module";
import table from "./export-table.json";

const built = buildExportModule(table as unknown as ExportTable, {
  apiName: "Quotes",
  singularLabel: "Quote",
  pluralLabel: "Quotes",
});
export const quotesMetadata = withLayoutRequired(built.metadata, ["Account_Name"]);
export const quotesPicklists = built.picklists;
export const quotesViews = built.views;
