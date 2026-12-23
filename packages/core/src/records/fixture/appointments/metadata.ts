import { buildExportModule, type ExportTable } from "../export-module";
import table from "./export-table.json";

const built = buildExportModule(table as unknown as ExportTable, {
  apiName: "Appointments__s",
  singularLabel: "Appointment",
  pluralLabel: "Appointments",
});
export const appointmentsMetadata = built.metadata;
export const appointmentsViews = built.views;
