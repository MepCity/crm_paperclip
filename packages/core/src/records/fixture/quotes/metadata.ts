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
    apiName: "Quotes",
    singularLabel: "Quote",
    pluralLabel: "Quotes",
  },
  ["Quote_Number", "Quote_Stage", "Valid_Till", "Owner", "Grand_Total"],
);
export const quotesMetadata = withProductLines(
  withLayoutRequired(built.metadata, ["Account_Name"]),
  "Quoted_Items",
);
export const quotesPicklists = built.picklists;
export const quotesViews = built.views;
