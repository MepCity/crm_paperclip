import type { DefinitionResult, ReportDefinition, ReportInput } from "@crm/core/definitions";
import type { FieldDefinition } from "@crm/core/records";
import type { ValueUser } from "@/components/records/criteria/value-input";
import type { MessageKey } from "@/i18n/catalogs";
import type { ReportListItem, ReportResult } from "./port";

/** What the builder needs from the server. */
export interface ReportBuilderActions {
  fields(
    module: string,
  ): Promise<DefinitionResult<{ fields: readonly FieldDefinition[]; users: readonly ValueUser[] }>>;
  save(
    input: ReportInput,
    options: { idempotencyKey: string } | { id: string; expectedRevision: number },
  ): Promise<DefinitionResult<ReportDefinition>>;
  run(input: ReportInput): Promise<DefinitionResult<ReportResult>>;
}

/** What the list and the report itself can do with a stored report. */
export interface ReportItemActions {
  list(): Promise<DefinitionResult<readonly ReportListItem[]>>;
  refresh(id: string): Promise<DefinitionResult<ReportResult>>;
  export(id: string): Promise<DefinitionResult<ReportResult>>;
  favorite(id: string, favorite: boolean): Promise<DefinitionResult<null>>;
  viewed(id: string): Promise<DefinitionResult<null>>;
  remove(id: string): Promise<DefinitionResult<null>>;
  restore(id: string): Promise<DefinitionResult<ReportDefinition>>;
  clone(id: string, name: string): Promise<DefinitionResult<ReportDefinition>>;
}

export function reportErrorKey(code: string): MessageKey {
  if (code === "conflict") return "reports.nameTaken";
  if (code === "forbidden") return "reports.forbidden";
  if (code === "not_found") return "modules.reports.notFound";
  return "reports.actionError";
}

/** Record modules a report can be built on, by the record service's API name. */
export const REPORT_MODULES = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Tasks",
  "Events",
  "Calls",
  "Products",
  "Quotes",
  "Invoices",
  "Campaigns",
  "Cases",
  "Solutions",
  "Notes",
] as const;
