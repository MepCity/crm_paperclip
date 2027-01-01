import type { FormatOptions } from "../format";
import type {
  FieldDefinition,
  ImportUndoEffect,
  PicklistOption,
  RecordInput,
  RecordService,
  RecordViewReader,
} from "../records/contract";
import { isMadeModule, type MadeModuleName } from "../records/made-modules";
import { isPicklistHistoryModule } from "../records/picklist-history";
import type { ChosenOwner, ThresholdCalendar } from "../records/thresholds";
import type { OrgContext } from "../tenancy/types";
import type { ExportFiles } from "./export-file";
import type { ColumnFormat, ColumnHint } from "./mapping";
import type { TransferStore } from "./store";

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
  "Partner_Companies",
  "Partner_Contacts",
  "Deal_Registrations",
  "Projects",
] as const;
export const TRANSFER_MODULES = IMPORT_MODULES;
/** Notes have no list page: they are imported from the menu of their parent's list, never exported. */
export type TransferModule =
  | (typeof TRANSFER_MODULES)[number]
  | "Notes"
  | MadeModuleName
  | "DealHistory"
  | `${string}__History`;
export const isTransferModule = (module: string): module is Exclude<TransferModule, "Notes"> =>
  (TRANSFER_MODULES as readonly string[]).includes(module) || isMadeModule(module);
/** The modules whose records are people: they can be filled from contact cards. */
export const VCF_MODULES: readonly string[] = ["Leads", "Contacts"];
export const canImport = (module: string): module is TransferModule =>
  module === "Notes" || isTransferModule(module) || isPicklistHistoryModule(module);
export type ImportMode = "add" | "update" | "both";
export type Charset = "UTF-8" | "ISO-8859-1" | "ISO-8859-9" | "WINDOWS-1254";
export type CsvDelimiter = "," | ";" | "\t";
export interface FieldMapping {
  column: number;
  field: string | null;
  replaceEmptyWith?: string;
  /** How the column writes its dates or numbers; omitted means as the person writes them. */
  format?: ColumnFormat;
}
export type ImportFileKind = "csv" | "xlsx" | "vcf";
export interface ImportPreview {
  uploadId: string;
  fileName: string;
  kind: ImportFileKind;
  charset: Charset;
  /** The column separator used, detected unless the caller chose one; only a CSV file has one. */
  delimiter?: CsvDelimiter;
  /** The visible sheets of a spreadsheet, and the one that was read. */
  sheets?: string[];
  sheet?: string;
  headers: string[];
  /** The first rows, with numbers as the person writes them. */
  sampleRows: string[][];
  /** The same rows as a field for text takes them; absent when nothing differs. */
  sampleTexts?: string[][];
  rowCount: number;
  suggestedMapping: FieldMapping[];
  parentColumn?: number | null;
  /** What the values of each column look like. */
  columns: ColumnHint[];
  fields: {
    apiName: string;
    /** Label in the user's interface language. */
    label: string;
    required: boolean;
    type: string;
    /** Other accepted column names (API name excluded); used by Auto Mapping. */
    aliases?: string[];
    /** Everyday words for the field; used where no column name matches. */
    synonyms?: readonly string[];
    /** The options of a picklist, to choose a default value from. */
    options?: { value: string; label: string }[];
  }[];
  matchFields: { field: string; label: string }[];
  /** The one used when an import names none. */
  defaultMatchField: string;
  assignmentRules?: readonly { id: string; name: string }[];
}
export interface DependentMapping {
  uploadId: string;
  /** Column of the dependent file holding the parent key. */
  parentColumn: number;
  /** Column of the main file, or null to use the matched record's ID in update mode. */
  mainColumn: number | null;
  mapping: FieldMapping[];
}
export interface ImportSettings {
  dependents?: DependentMapping[];
  /** Mapping revision forwarded unchanged at every record commit boundary. */
  expectedRevision?: string;
  mode: ImportMode;
  /**
   * Recognizes existing records. Omitted means the usual field of the module; null, for new
   * records only, adds every row without looking for a record like it.
   */
  matchField?: string | null;
  ignoreEmptyOnUpdate: boolean;
  mapping: FieldMapping[];
  defaults: { field: string; value: string }[];
  /** Assignment rule that chooses the owner of created records. */
  assignmentRuleId?: string;
  /**
   * False keeps workflows, approvals, journeys and cadences from starting for these records;
   * omitted means they start as for records entered by hand.
   */
  triggerAutomation?: boolean;
}
/** The rows an import did not take, as they stood in the file. */
export interface RefusedRows {
  headers: string[];
  rows: {
    row: number;
    cells: string[];
    /** What each cell is, as in `SourceTable`; absent when every cell is text. */
    kinds?: number[];
  }[];
  /** How many more there were than could be kept. */
  missing?: number;
}
/** "warning" rows belong to an imported record: a value was cleared or defaulted. */
export type RowOutcome = "created" | "updated" | "skipped" | "error" | "warning";
export interface ImportRowResult {
  row: number;
  outcome: RowOutcome;
  code?: string;
  field?: string;
  fieldLabel?: string;
  /** What a validation rule of the organization says about the row, as typed. */
  message?: string;
  recordId?: string;
  fileName?: string;
  /** Main-file row when an error in a dependent file prevented its write. */
  parentRow?: number;
  value?: string;
  systemRate?: number;
}
export interface Actor {
  id: string;
  name: string;
}
/**
 * `interrupted`: the server stopped while the job ran. `stopped`: an unexpected error ended it.
 * Neither leaves a record or a file behind.
 */
export type TransferFailure = "interrupted" | "stopped";
/** `incomplete`: it ended before its last row, and what it stored until then stays. */
export type ImportFailure = TransferFailure | "incomplete";
export interface ImportJob {
  id: string;
  module: TransferModule;
  fileName: string;
  createdBy: Actor;
  createdAt: string;
  status: "running" | "completed" | "completed_with_errors" | "failed" | "undone";
  /** Why the whole import failed; the reasons of single rows are in `rows`. */
  code?: ImportFailure;
  counts: {
    created: number;
    updated: number;
    skipped: number;
    errors: number;
    /** Values cleared or defaulted; present only when at least one was. */
    warnings?: number;
    createdWithoutLines?: number;
  };
  undoable: boolean;
  /** The skipped and failed rows are kept and can be downloaded. */
  refusedKept?: boolean;
  rows: ImportRowResult[];
}
export interface ExportRequest {
  module: TransferModule;
  viewId?: string;
  ids?: string[];
  fields: "all" | { include: string[] } | { exclude: string[] };
}
/** What an export took; the words for it belong to the reader's language. */
export type ExportScope =
  | { kind: "selected"; count: number }
  | {
      kind: "view";
      id: string;
      name: string;
      systemDefined: boolean;
      /** Plural name of the module when it was exported: names of built-in views contain it. */
      plural: string;
    };
/**
 * `dropped`: newer files needed the room. `missing`: the server no longer finds it. `erased`:
 * records of the module were deleted for good after the file was written.
 */
export type ExportFileState = "none" | "stored" | "expired" | "dropped" | "missing" | "erased";
export interface ExportJob {
  id: string;
  module: TransferModule;
  scope: ExportScope;
  /** What was asked for, to ask for it again. */
  request: Omit<ExportRequest, "module">;
  createdBy: Actor;
  createdAt: string;
  status: "running" | "completed" | "failed";
  rowCount: number;
  /** `erased`: records were deleted for good while it ran, so its file could still hold them. */
  code?: "export_too_large" | "erased" | TransferFailure;
  file: ExportFileState;
  fileName: string;
}
export type { ImportUndoEffect };

export interface TransferService {
  previewImport(
    ctx: OrgContext,
    module: TransferModule,
    file: {
      name: string;
      bytes: Uint8Array;
      dependentField?: string;
      charset: Charset;
      delimiter?: CsvDelimiter;
      /** Sheet of a spreadsheet; omitted means the first one with a value. */
      sheet?: string;
    },
  ): Promise<ImportPreview>;
  runImport(
    ctx: OrgContext,
    module: TransferModule,
    uploadId: string,
    settings: ImportSettings,
  ): Promise<ImportJob>;
  listImports(ctx: OrgContext): Promise<ImportJob[]>;
  getImport(ctx: OrgContext, id: string): Promise<ImportJob>;
  /** The skipped and failed rows with their values, for whoever sees the import. */
  refusedRows(ctx: OrgContext, id: string): Promise<RefusedRows>;
  /** What an undo would delete now, records that were not in the file included. */
  previewUndo(ctx: OrgContext, id: string): Promise<ImportUndoEffect>;
  /**
   * `confirmed` is the fingerprint of the effect the person agreed to. Without it only records of
   * the import may go; with it exactly that set. Otherwise nothing is deleted (`undo_unconfirmed`).
   */
  undoImport(ctx: OrgContext, id: string, confirmed?: string): Promise<ImportJob>;
  runExport(ctx: OrgContext, request: ExportRequest): Promise<ExportJob>;
  listExports(ctx: OrgContext): Promise<ExportJob[]>;
  downloadExport(
    ctx: OrgContext,
    id: string,
  ): Promise<{ fileName: string; body: ReadableStream<Uint8Array> }>;
  sampleCsv(ctx: OrgContext, module: TransferModule): Promise<{ fileName: string; body: string }>;
  sampleXlsx(
    ctx: OrgContext,
    module: TransferModule,
  ): Promise<{ fileName: string; body: Uint8Array }>;
  /** Removes jobs and files whose days are over and files that belong to no job. */
  clean(ctx: OrgContext): Promise<void>;
  /** Records of these modules were deleted for good: files that may still hold them go too. */
  eraseExportFiles(ctx: OrgContext, modules: readonly string[]): Promise<void>;
}

export type TransferAction = "read" | "export" | "create" | "update" | "delete";
export const IMPORT_FILE_LIMITS = {
  fileBytes: 25_000_000,
  columns: 500,
  importRows: 5_000,
} as const;
export const DEPENDENT_IMPORT_ROW_MULTIPLIER = 4;

export interface TransferLimits {
  fileBytes: number;
  columns: number;
  importRows: number;
  /** What a spreadsheet may unpack to, and the characters its cells may hold together. */
  unpackedBytes: number;
  characters: number;
  exportRows: number;
  exportBytes: number;
  selectedIds: number;
  /** An import stores what it has after this time, and sooner when other writes wait for it. */
  partMs: number;
  sharedPartMs: number;
}
/** Interface-language labels. The default is English with no aliases. */
export interface TransferLocale {
  language: "en" | "tr";
  /** Label for exported headers and the import mapping screen. */
  fieldLabel(module: string, field: FieldDefinition): string;
  /** Extra header names accepted on import (other languages, reference wording). */
  fieldAliases(module: string, field: FieldDefinition): readonly string[];
  /** Everyday words for a field, where only one field of the module can be meant. */
  fieldSynonyms?(module: string, field: FieldDefinition): readonly string[];
  /** Extra names accepted for a picklist option on import. */
  optionLabels(module: string, field: FieldDefinition, option: PicklistOption): readonly string[];
  /** What the option is called in the language; omitted means its own name. */
  optionLabel?(module: string, field: FieldDefinition, option: PicklistOption): string | undefined;
  moduleLabel?(module: TransferModule): string;
  recordIdLabel: string;
  lineIdLabel?: string;
  lineIdAliases?: readonly string[];
  parentIdAliases?: readonly string[];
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
  /**
   * `export` asks for the records as a file may carry them; `import` and `quiet_import` for a
   * service that writes what a file brings, the second without starting any automation.
   */
  records: (
    ctx: OrgContext,
    way?: "export" | "import" | "quiet_import",
  ) => RecordService & RecordViewReader;
  /** Must check current membership and module action permission; throws on denial. */
  authorize: (ctx: OrgContext, module: TransferModule, action: TransferAction) => Promise<void>;
  /**
   * `admin.dataManagement` (ADR 0017 §7.3): history, undo and downloads of other members'
   * jobs. Omitted means members only see their own jobs.
   */
  canManageAll?: (ctx: OrgContext) => Promise<boolean>;
  /**
   * Which jobs the caller may know of besides that: those of a team module go with the person's
   * place in it (ADR 0046). Omitted means all that `canManageAll` leaves.
   */
  seesJobs?: (ctx: OrgContext) => Promise<(module: string, createdBy: string) => boolean>;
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
  /** Where jobs and export files are kept; omitted means the memory of this service. */
  store?: TransferStore;
  files?: ExportFiles;
  /** Names of everybody who may appear in the history, former members too. */
  userNames?: (ctx: OrgContext) => Promise<ReadonlyMap<string, string>>;
}
