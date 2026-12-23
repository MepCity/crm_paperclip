import type { FormatOptions } from "../format";
import type {
  FieldDefinition,
  PicklistOption,
  RecordInput,
  RecordService,
  RecordViewReader,
} from "../records/contract";
import { isMadeModule, type MadeModuleName } from "../records/made-modules";
import type { ChosenOwner, ThresholdCalendar } from "../records/thresholds";
import type { OrgContext } from "../tenancy/types";

export const IMPORT_MODULES = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Campaigns",
  "Tasks",
  "Events",
  "Calls",
  "Solutions",
  "Cases",
  "Products",
  "Quotes",
  "Sales_Orders",
  "Purchase_Orders",
  "Invoices",
  "Vendors",
  "Price_Books",
  "Services__s",
  "Appointments__s",
] as const;
export const TRANSFER_MODULES = IMPORT_MODULES;
/** Notes have no list page: they are imported from the menu of their parent's list, never exported. */
export type TransferModule = (typeof TRANSFER_MODULES)[number] | "Notes" | MadeModuleName;
export const isTransferModule = (module: string): module is Exclude<TransferModule, "Notes"> =>
  (TRANSFER_MODULES as readonly string[]).includes(module) || isMadeModule(module);
export const canImport = (module: string): module is TransferModule =>
  module === "Notes" || isTransferModule(module);
export type ImportMode = "add" | "update" | "both";
export type Charset = "UTF-8" | "ISO-8859-1" | "ISO-8859-9" | "WINDOWS-1254";
export type CsvDelimiter = "," | ";" | "\t";
export interface FieldMapping {
  column: number;
  field: string | null;
  replaceEmptyWith?: string;
}
export interface ImportPreview {
  uploadId: string;
  fileName: string;
  charset: Charset;
  /** The column separator used, detected unless the caller chose one. */
  delimiter: CsvDelimiter;
  headers: string[];
  sampleRows: string[][];
  rowCount: number;
  suggestedMapping: FieldMapping[];
  fields: {
    apiName: string;
    /** Label in the user's interface language. */
    label: string;
    required: boolean;
    type: string;
    /** Other accepted column names (API name excluded); used by Auto Mapping. */
    aliases?: string[];
  }[];
  matchFields: { field: string; label: string }[];
  assignmentRules?: readonly { id: string; name: string }[];
}
export interface ImportSettings {
  /** Mapping revision forwarded unchanged at every record commit boundary. */
  expectedRevision?: string;
  mode: ImportMode;
  matchField?: string;
  ignoreEmptyOnUpdate: boolean;
  mapping: FieldMapping[];
  defaults: { field: string; value: string }[];
  /** Assignment rule that chooses the owner of created records. */
  assignmentRuleId?: string;
}
/** "warning" rows belong to an imported record: a value was cleared or defaulted. */
export type RowOutcome = "created" | "updated" | "skipped" | "error" | "warning";
export interface ImportRowResult {
  row: number;
  outcome: RowOutcome;
  code?: string;
  field?: string;
  /** What a validation rule of the organization says about the row, as typed. */
  message?: string;
  recordId?: string;
}
export interface Actor {
  id: string;
  name: string;
}
export interface ImportJob {
  id: string;
  module: TransferModule;
  fileName: string;
  createdBy: Actor;
  createdAt: string;
  status: "completed" | "completed_with_errors" | "failed" | "undone";
  counts: {
    created: number;
    updated: number;
    skipped: number;
    errors: number;
    /** Values cleared or defaulted; present only when at least one was. */
    warnings?: number;
  };
  undoable: boolean;
  rows: ImportRowResult[];
}
export interface ExportRequest {
  module: TransferModule;
  viewId?: string;
  ids?: string[];
  fields: "all" | { include: string[] } | { exclude: string[] };
}
export interface ExportJob {
  id: string;
  module: TransferModule;
  scope: string;
  createdBy: Actor;
  createdAt: string;
  status: "completed" | "failed";
  rowCount: number;
  code?: string;
  fileName: string;
}
export interface TransferService {
  previewImport(
    ctx: OrgContext,
    module: TransferModule,
    file: { name: string; bytes: Uint8Array; charset: Charset; delimiter?: CsvDelimiter },
  ): Promise<ImportPreview>;
  runImport(
    ctx: OrgContext,
    module: TransferModule,
    uploadId: string,
    settings: ImportSettings,
  ): Promise<ImportJob>;
  listImports(ctx: OrgContext): Promise<ImportJob[]>;
  getImport(ctx: OrgContext, id: string): Promise<ImportJob>;
  undoImport(ctx: OrgContext, id: string): Promise<ImportJob>;
  runExport(ctx: OrgContext, request: ExportRequest): Promise<ExportJob>;
  listExports(ctx: OrgContext): Promise<ExportJob[]>;
  downloadExport(
    ctx: OrgContext,
    id: string,
  ): Promise<{ fileName: string; body: ReadableStream<Uint8Array> }>;
  sampleCsv(ctx: OrgContext, module: TransferModule): Promise<{ fileName: string; body: string }>;
}

export type TransferAction = "read" | "export" | "create" | "update" | "delete";
export interface TransferLimits {
  fileBytes: number;
  columns: number;
  importRows: number;
  exportRows: number;
  exportBytes: number;
  selectedIds: number;
}
/** Interface-language labels. The default is English with no aliases. */
export interface TransferLocale {
  language: "en" | "tr";
  /** Label for exported headers and the import mapping screen. */
  fieldLabel(module: string, field: FieldDefinition): string;
  /** Extra header names accepted on import (other languages, reference wording). */
  fieldAliases(module: string, field: FieldDefinition): readonly string[];
  /** Extra names accepted for a picklist option on import. */
  optionLabels(module: string, field: FieldDefinition, option: PicklistOption): readonly string[];
  moduleLabel?(module: TransferModule): string;
  recordIdLabel: string;
  /** Header of the companion id column written next to a name column. */
  idColumnLabel(label: string): string;
}
export const englishLocale: TransferLocale = {
  language: "en",
  fieldLabel: (_module, field) => field.label,
  fieldAliases: () => [],
  optionLabels: () => [],
  recordIdLabel: "Record Id",
  idColumnLabel: (label) => `${label} Id`,
};
export interface TransferDependencies {
  /** `export` asks for the records as a file may carry them. */
  records: (ctx: OrgContext, way?: "export") => RecordService & RecordViewReader;
  /** Must check current membership and module action permission; throws on denial. */
  authorize: (ctx: OrgContext, module: TransferModule, action: TransferAction) => Promise<void>;
  /**
   * `admin.dataManagement` (ADR 0017 §7.3): history, undo and downloads of other members'
   * jobs. Omitted means members only see their own jobs.
   */
  canManageAll?: (ctx: OrgContext) => Promise<boolean>;
  /** Must return only current members of ctx.orgId. Used for attribution and owner resolution. */
  listActors: (ctx: OrgContext) => Promise<readonly Actor[]>;
  /** Resolves the caller's interface language; omitted means English. */
  locale?: (ctx: OrgContext) => Promise<TransferLocale>;
  /**
   * IANA time zone in which imported date-times without an offset are read and exported ones are
   * written (the caller's zone). Omitted means Europe/Istanbul.
   */
  timeZone?: (ctx: OrgContext) => string | Promise<string>;
  /**
   * The owner an assignment rule gives a new record, or null when it gives none. `release` gives
   * the turn back when the row could not be imported.
   */
  assignOwner?: (
    ctx: OrgContext,
    module: TransferModule,
    ruleId: string,
    fields: RecordInput,
  ) => Promise<{ userId: string; chosen?: ChosenOwner; release(): Promise<void> } | null>;
  /** How the organization counts its days and weeks; with it a row over a threshold is reported. */
  thresholdCalendar?: (ctx: OrgContext) => Promise<ThresholdCalendar>;
  /** The addresses among these of people who were erased and must not come back (ADR 0042). */
  erasedAddresses?: (ctx: OrgContext, emails: readonly string[]) => Promise<ReadonlySet<string>>;
  /** Active assignment rules the importing user may choose from. */
  assignmentRules?: (
    ctx: OrgContext,
    module: TransferModule,
  ) => Promise<readonly { id: string; name: string }[]>;
  /** Notation in which numbers are read and written; omitted means a decimal point. */
  numberFormat?: (ctx: OrgContext) => FormatOptions | Promise<FormatOptions>;
  now?: () => Date;
  limits?: Partial<TransferLimits>;
}
