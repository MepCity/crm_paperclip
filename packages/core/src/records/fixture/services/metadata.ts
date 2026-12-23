import { buildExportModule, type ExportTable } from "../export-module";
import table from "./export-table.json";

const built = buildExportModule(table as unknown as ExportTable, {
  apiName: "Services__s",
  singularLabel: "Service",
  pluralLabel: "Services",
});
export const servicesMetadata = built.metadata;
export const servicesViews = built.views;
