import type {
  DefinitionResult,
  JoinedReportPart,
  ReportChart,
  ReportDefinition,
  ReportInput,
} from "@crm/core/definitions";
import type { ReportRelationOption } from "@crm/core/definitions/report-relations";
import type { Criteria, FieldDefinition, ListView } from "@crm/core/records";
import type { ReportSchedule, ReportScheduleInput } from "@crm/core/report-schedules";
import type { ValueUser } from "@/components/records/criteria/value-input";
import type { MessageKey } from "@/i18n/catalogs";
import type { ReportListItem, ReportResult } from "./port";

/** What the builder needs from the server. */
export interface ReportBuilderActions {
  fields(module: string): Promise<
    DefinitionResult<{
      fields: readonly FieldDefinition[];
      users: readonly ValueUser[];
      recordNameField?: string;
      /** The columns a new report over it starts with. */
      columns: readonly string[];
      pluralLabel: string;
      views: readonly Pick<ListView, "id" | "name" | "systemDefined" | "isDefault">[];
      /** Modules a report over this one can add. */
      relations: readonly ReportRelationOption[];
    }>
  >;
  joinedSources?(
    module: string,
  ): Promise<DefinitionResult<readonly { id: string; name: string }[]>>;
  joinedSource?(module: string, id: string): Promise<DefinitionResult<JoinedReportPart>>;
  save(
    input: ReportInput,
    options: { idempotencyKey: string } | { id: string; expectedRevision: number },
  ): Promise<DefinitionResult<ReportDefinition>>;
  /** With `preview` the first rows only, everything else counted over them. */
  run(input: ReportInput, preview?: boolean): Promise<DefinitionResult<ReportResult>>;
}

/** What the list and the report itself can do with a stored report. */
export interface ReportItemActions {
  list(): Promise<DefinitionResult<readonly ReportListItem[]>>;
  /** With a filter, only the records of the report that also meet it. */
  refresh(
    id: string,
    filter?: Criteria | null,
    /** With the masked values this person may see. */
    uncovered?: boolean,
  ): Promise<DefinitionResult<ReportResult>>;
  export(id: string, filter?: Criteria | null): Promise<DefinitionResult<ReportResult>>;
  /** What a condition or chart on the report can use. */
  fields(
    id: string,
  ): Promise<DefinitionResult<{ fields: readonly FieldDefinition[]; users: readonly ValueUser[] }>>;
  previewChart(
    id: string,
    chart: ReportChart,
    filter?: Criteria | null,
  ): Promise<DefinitionResult<ReportResult>>;
  /** Null removes the chart. */
  saveChart(id: string, chart: ReportChart | null): Promise<DefinitionResult<null>>;
  favorite(id: string, favorite: boolean): Promise<DefinitionResult<null>>;
  viewed(id: string): Promise<DefinitionResult<null>>;
  /** Into a folder by its stored name. */
  move(id: string, folder: string): Promise<DefinitionResult<null>>;
  remove(id: string): Promise<DefinitionResult<null>>;
  restore(id: string): Promise<DefinitionResult<ReportDefinition>>;
  clone(id: string, name: string): Promise<DefinitionResult<ReportDefinition>>;
  /** Report schedules (A5-20); absent where scheduling is not offered. */
  schedule?(id: string): Promise<DefinitionResult<ReportSchedule | null>>;
  saveSchedule?(
    id: string,
    input: ReportScheduleInput,
  ): Promise<DefinitionResult<ReportSchedule | null>>;
  removeSchedule?(id: string): Promise<DefinitionResult<null>>;
}

export function reportErrorKey(code: string): MessageKey {
  if (code === "quick_view_unavailable") return "reports.notes.quickViewUnavailable";
  if (code === "conflict") return "reports.nameTaken";
  if (code === "forbidden") return "reports.forbidden";
  if (code === "not_found") return "modules.reports.notFound";
  return "reports.actionError";
}

/** Exporters can only download the result when its saved filter was applied. */
export function checkedReportExport(result: DefinitionResult<ReportResult>) {
  return result.ok && result.value.notes.includes("quickViewUnavailable")
    ? ({ ok: false, error: { code: "quick_view_unavailable" } } as const)
    : result;
}

export { REPORT_MODULES } from "@crm/core/definitions/report-relations";
