import type { OrgTransaction } from "@crm/db/tenancy";
import type { ErrorText } from "../errors";
import type { FieldMask } from "../masking/model";
import type { OrgContext } from "../tenancy/types";
import type { RecordAbm } from "./abm";
import type { AddressPart } from "./address-fields";
import type { AutoNumberFormat } from "./auto-number-format";
import type {
  BookingPreferences,
  BookingSettings,
  BookingSlot,
  BookingTimesQuery,
} from "./booking";
import type {
  GuidedAnswer,
  GuidedFlow,
  GuidedProduct,
  LineChange,
  LineSuggestion,
} from "./cpq/model";
import type {
  CustomViewInput,
  ListSettings,
  SavedListFilter,
  ViewCategory,
  ViewDetails,
  ViewTab,
} from "./custom-views";
import type { DealTeamService } from "./deal-team";
import type { FieldDependency } from "./field-dependencies";
import type { UploadFormat } from "./files";
import type { FormulaFormat } from "./formula";
import type { KanbanView, KanbanViewInput } from "./kanban-views";
import type { LayoutRule } from "./layout-rules";
import type { LineItemTotals } from "./line-items";
import type { LinkedList } from "./multi-lookup";
import type { CadenceFilter, LatestEmailFilter } from "./outside-filters";
import type { RegistrationVerdict } from "./partners";
import type { ProductPriceBooks } from "./price-books";
import type { RollupFormat } from "./rollup";
import type { RecordRuleScore } from "./scoring";
import type { RecordSegment } from "./segmentation";
import type { SubformFormat } from "./subform";
import type { TaxDefinition } from "./tax";
import type { RecordTerritoryService } from "./territories";
import type { AssignmentPermit, RuleAssignment, ThresholdCalendar } from "./thresholds";
import type { ValidationRule } from "./validation-rules";

export type ModuleApiName = string;
/** Opaque; callers never parse or construct record identifiers. */
export type RecordId = string;

/** A document that is still being filled in; its lines are complete ones only. */
/** What a form needs of a guided flow. */
export type OfferedFlow = Pick<GuidedFlow, "id" | "name" | "description" | "questions">;

export interface LinesDraft {
  /** The stored document that is being changed. */
  id?: RecordId | undefined;
  cloneFrom?: RecordId | undefined;
  input: RecordInput;
}
export interface LinesPreview {
  /** In the order they were sent. */
  lines: readonly LineItemTotals[];
  /** For each line the place it was sent at; null for one that a rule adds. */
  from: readonly (number | null)[];
  /** Whether a rule is switched on for the lines of this module. */
  rules: boolean;
  /** What saving will do to the lines; empty while they cannot be saved. */
  changes: readonly LineChange[];
  /** Products that go with the new lines and are not there yet. */
  suggestions: readonly LineSuggestion[];
}

/** Documents that become another document, and what they become. */
export type ConvertibleModule = "Quotes" | "Sales_Orders";
export type ConversionTarget = "Sales_Orders" | "Invoices";

/** Data types supported by the module record contract. */
export type FieldDataType =
  | "multireminder"
  | "ALARM"
  | "RRULE"
  | "autonumber"
  | "text"
  | "textarea"
  | "address"
  | "email"
  | "phone"
  | "website"
  | "picklist"
  | "integer"
  | "currency"
  | "boolean"
  | "date"
  | "datetime"
  | "double"
  | "bigint"
  | "lookup"
  | "ownerlookup"
  | "profileimage"
  | "multi_module_lookup"
  /** Ordered inline rows owned by the parent record (ADR 0016 §2). */
  | "subform"
  | "multiselectpicklist"
  /** Several records of one other module; stored with the record that names them. */
  | "multiselectlookup"
  /** Pictures and files that belong to the record; stored as `RecordFile`s. */
  | "imageupload"
  | "fileupload";

/** A reference to a record in one of the connected modules. */
export type ModuleRecordReference = {
  module: ModuleApiName;
  id: RecordId;
  name?: string;
};

/**
 * Text-like values, calendar dates (YYYY-MM-DD), timestamps, images, long integers
 * and owner IDs use strings. Numeric values use finite numbers; checkboxes use
 * booleans. Lookup references include their module, ID and optional display name. Null is
 * an empty field. ALARM/RRULE carry opaque plain JSON objects; their dataType
 * distinguishes them from references. Fields marked acceptsJsonArray carry opaque
 * readonly JSON arrays, regardless of dataType; unmarked fields reject arrays. This representation is transport-independent.
 */
export type JsonValue = string | number | boolean | null | JsonObject | readonly JsonValue[];
export type JsonObject = { [key: string]: JsonValue };
export type FieldValue =
  | string
  | number
  | boolean
  | ModuleRecordReference
  | JsonObject
  | readonly JsonValue[]
  | null;

export type StageCategory = "Open" | "Closed Won" | "Closed Lost";

export interface PicklistStageMeta {
  probability: number;
  forecastCategory: string;
  category: StageCategory;
}

/** Fixed names, so a colour stays readable in every theme. */
export type PicklistColor =
  | "gray"
  | "blue"
  | "green"
  | "yellow"
  | "orange"
  | "red"
  | "pink"
  | "purple";

export interface PicklistOption {
  displayValue: string;
  storedValue: string;
  color?: PicklistColor;
  stage?: PicklistStageMeta;
}

/** How a pick list of few options is drawn: round buttons or one row of joined buttons. */
export interface RadioFormat {
  style: "radio" | "group";
  /** What a record page shows: every option with the chosen one marked, or only the chosen one. */
  show: "all" | "selected";
}

export interface FieldViewFlags {
  view: boolean;
  create: boolean;
  edit: boolean;
  quickCreate: boolean;
}

/** Records one change of many may name. */
export const MAX_SELECTED_RECORDS = 500;
/** Sizes a page of a list may have. */
export const RECORD_PAGE_SIZES = [10, 20, 30, 40, 50, 100] as const;
/** Larger page accepted by the record service when serving functions. */
export const FUNCTION_RECORD_PAGE_SIZE = 200;
/** The page of a read that goes on to the last one, for a few named fields: fewer searches. */
export const WHOLE_READ_PAGE_SIZE = 500;

export interface PicklistHistorySetting {
  enabled: boolean;
  label: string;
  /** Stable field identities in the parent definition. */
  fields: readonly string[];
  /** Assigned on first publication and retained when the setting is disabled. */
  apiName?: string;
}

export interface PicklistHistoryList {
  module: string;
  label: string;
  parentField: string;
}

export interface FieldDefinition {
  historyTracking?: PicklistHistorySetting;
  encrypted?: boolean;
  /** Opt-in opaque array values, independent of the exported JSON representation. */
  acceptsJsonArray?: boolean;
  massUpdate: boolean;
  views: FieldViewFlags;
  apiName: string;
  label: string;
  dataType: FieldDataType;
  required: boolean;
  readOnly: boolean;
  unique: boolean;
  maxLength?: number;
  /** Decimals kept, when it differs from the data type's default (`fieldFractionDigits`). */
  decimalPlaces?: number;
  picklist?: readonly PicklistOption[];
  /** The global set that `picklist` comes from (`customization/global-sets.ts`). */
  globalSet?: string;
  /** The options stand in the order of their names, in whatever language they are shown. */
  alphabetical?: true;
  lookup?: { module: ModuleApiName; modules?: readonly ModuleApiName[] };
  /** Shown with a percent sign; stored and calculated as the plain number (12.5 = 12.5 %). */
  percent?: true;
  /** Value of a new record; `field-defaults.ts` lists the date tokens. */
  defaultValue?: FieldValue;
  /** Help text beside the field on forms. */
  tooltip?: string;
  /** Holds personal health data, which the compliance settings can keep inside (ADR 0042). */
  health?: boolean;
  /** Format of an auto number the organization added. */
  autoNumber?: AutoNumberFormat;
  /** A pick list drawn as radio buttons. */
  radio?: RadioFormat;
  /** Worked out from the other fields whenever the record is read; never stored. */
  formula?: FormulaFormat;
  /** Summed up from the records of another module at every read; never stored. */
  rollup?: RollupFormat;
  /** Title of the list that a multi-select lookup shows on the pages of the records it names. */
  relatedLabel?: string;
  /** Columns and rules of a list of rows the organization added. */
  subform?: SubformFormat;
  /** The product lines of a quote, an order or an invoice (ADR 0016): rows with an id each. */
  productLines?: true;
  /** How many files an image or file field holds. */
  upload?: UploadFormat;
  /**
   * The value is behind a mask (ADR 0053). `type` is the kind of the value; `open` tells that the
   * viewer may see it. Set only in what a viewer gets.
   */
  masked?: { type: FieldDataType; open: boolean } & Partial<Pick<FieldMask, "style" | "count">>;
  /** Identifies a scalar member of a custom address. */
  addressPart?: { parent: string; suffix: AddressPart };
  /** Added by the organization: its label is shown as typed, in every language. */
  custom?: boolean;
}

/** An added field whose value the system gives; forms never ask for it. */
export const isSystemGiven = (
  field: Pick<FieldDefinition, "autoNumber" | "formula" | "rollup">,
): boolean => field.autoNumber !== undefined || isCalculated(field);

/** An added field that is worked out from others at every read. */
export const isCalculated = (field: Pick<FieldDefinition, "formula" | "rollup">): boolean =>
  field.formula !== undefined || field.rollup !== undefined;

/** Most decimals a numeric field keeps: none for integers, 2 for money, 9 for other decimals. */
export function fieldFractionDigits(
  field: Pick<FieldDefinition, "dataType" | "decimalPlaces">,
): number {
  if (field.decimalPlaces !== undefined) return field.decimalPlaces;
  return field.dataType === "currency" ? 2 : field.dataType === "double" ? 9 : 0;
}

export interface LayoutSection {
  id?: string;
  label: string;
  columnCount: number;
  columns: readonly (readonly string[])[];
  fields: readonly string[];
}

export interface RelatedListColumnSelection {
  module: ModuleApiName;
  fields: readonly string[];
}

export type RelatedListColumns = Readonly<Record<string, RelatedListColumnSelection>>;

/** The order of a related list, on every page of its parent module. */
export interface RelatedListSort extends SortSpec {
  module: ModuleApiName;
}
export type RelatedListSorts = Readonly<Record<string, RelatedListSort>>;

export interface ModuleMetadata {
  apiName: ModuleApiName;
  singularLabel: string;
  pluralLabel: string;
  businessCardFields: readonly string[];
  /** Present once somebody customized the card: exactly those fields, or no card at all. */
  businessCard?: { shown: boolean };
  fields: readonly FieldDefinition[];
  layout: readonly LayoutSection[];
  /** The organization moved fields: forms follow the layout, not the order the module comes with. */
  layoutArranged?: true;
  /** Active rules only; absent without any. */
  validationRules?: readonly ValidationRule[];
  /** Active layout rules; absent without any. */
  layoutRules?: readonly LayoutRule[];
  /** Lists that multi-select lookups of other modules add to a record page; absent without any. */
  linkedLists?: readonly LinkedList[];
  linkedListDefaultColumns?: Readonly<Record<string, readonly string[]>>;
  relatedListColumns?: RelatedListColumns;
  relatedListSorts?: RelatedListSorts;
  picklistHistoryLists?: readonly PicklistHistoryList[];
  /** Columns and parent for a history module, in their related-list order. */
  picklistHistory?: {
    parent: string;
    parentField: string;
    valueField: string;
    columns: readonly string[];
  };
  /** Fields whose options follow another field; absent without any. */
  fieldDependencies?: readonly FieldDependency[];
}

/** One atomic, organization-bound settings read; record engine integration is separate. */
export interface ModuleReadProjection extends ModuleMetadata {
  displayNameField?: string;
  revision: string;
  layoutId: string;
  fields: readonly (FieldDefinition & { id: string; custom: boolean })[];
  views: readonly ListView[];
}

export interface ModuleMetadataReader {
  getModuleProjection(module: ModuleApiName): Promise<ModuleReadProjection>;
}

/** Everything a reader may see of one module in a single pass, for reports and dashboards. */
export interface RecordReader {
  readAll(
    module: ModuleApiName,
    query: {
      filters?: Criteria;
      /** When supplied, apply this visible saved view as well as the filters. */
      viewId?: string;
      fields: readonly string[];
      /** The first of them only, for a preview. */
      limit?: number;
    },
  ): Promise<readonly RecordData[]>;
}

/** A whole view at once, for exports. */
export interface RecordViewReader {
  /**
   * The rows of a view, in its order, as they were when it was opened: later writes neither
   * repeat nor drop one. Other work of the process gets its turn in between. The rows are read,
   * never changed. Null instead of a view: every record, also one that no view shows by itself,
   * such as a converted lead.
   */
  openView(
    module: ModuleApiName,
    query: Pick<ListQuery, "filters"> & { viewId: string | null },
  ): Promise<AsyncIterable<RecordData> & { total: number }>;
}

/** Many records of a module one after the other, for work that looks at each of them once. */
export interface RecordScanner {
  /**
   * Every record the person may see, without the fields hidden from them, by rising id; with `ids`
   * those records alone. Null stands for a record that is not theirs to see, so that the loop can
   * let other work in between; reading stops with the loop.
   */
  scan(
    module: ModuleApiName,
    query?: { ids?: ReadonlySet<string> },
  ): Promise<Iterable<RecordData | null>>;
}

export interface RecordData {
  id: RecordId;
  /** Keys are field API names, including owner and creation/modification fields. */
  fields: Readonly<Record<string, FieldValue>>;
  /** Viewer's record access level (ADR 0017 §8); only present when access control applies. */
  $access?: "read" | "read_write" | "read_write_delete";
}

/** Saved-view wire literals plus interim filter-panel comparators. */
export type Comparator =
  | "equal"
  | "contains"
  | "not_contains"
  | "less_equal"
  | "not_equal"
  | "starts_with"
  | "ends_with"
  | "is_empty"
  | "is_not_empty"
  | "less_than"
  | "greater_than"
  | "greater_equal"
  | "between"
  | "not_between";

/** Interim age/due and relative panel units (UTC calendar rules). */
export type CriteriaUnit = "days" | "weeks" | "months";

/** Calendar periods in the reader's time zone; TODAY retains its existing standalone token. */
export type CriteriaPeriod =
  | "TOMORROW"
  | "YESTERDAY"
  | "TILL_YESTERDAY"
  | "STARTING_TOMORROW"
  | "THIS_WEEK"
  | "PREVIOUS_WEEK"
  | "THIS_MONTH"
  | "PREVIOUS_MONTH"
  | "THIS_YEAR"
  | "PREVIOUS_YEAR"
  | "NEXT_YEAR"
  | "CURRENT_FY"
  | "PREVIOUS_FY"
  | "NEXT_FY"
  | "CURRENT_FQ"
  | "PREVIOUS_FQ"
  | "NEXT_FQ";

/** A `${…}` value of a view definition; the adapter resolves it when the query runs. */
export type CriteriaToken =
  | { token: "CURRENTUSER" }
  | { token: "TODAY" }
  | { token: "CURRENTTIME" }
  | { token: "NEXT7DAYS" }
  | { token: "TODAYANDOVERDUE" }
  | { token: "AGEINDAYS"; offset: number; unit?: CriteriaUnit }
  | { token: "CATEGORY"; name: string }
  | { token: "DUEINDAYS"; offset: number; unit?: CriteriaUnit }
  | {
      token: "RELATIVE";
      direction: "previous" | "next";
      count: number;
      unit: CriteriaUnit;
    }
  | { token: "PERIOD"; name: CriteriaPeriod }
  | RollingWindow;

/**
 * The time just before or after the moment of the query: "in the last 3 hours", "due in 2 weeks".
 * A date-time field compares instants, a date field whole days with today among them. Only the
 * server builds it, for the date queues of the work queue; the wire has no form for it.
 */
export type RollingWindow = {
  token: "WITHIN";
  direction: "last" | "next";
  count: number;
  unit: "hours" | "days" | "weeks";
};

export type CriteriaValue = FieldValue | readonly FieldValue[] | CriteriaToken;

export type Criteria =
  | { field: string; comparator: Comparator; value: CriteriaValue }
  | { groupOperator: "and" | "or"; group: readonly Criteria[] };

export interface SortSpec {
  field: string;
  order: "asc" | "desc";
}

export interface ListView {
  id: string;
  name: string;
  systemDefined: boolean;
  isDefault: boolean;
  columns: readonly string[];
  criteria: Criteria | null;
  sort: SortSpec | null;
  /** The remaining facts are answers to one viewer about a saved view; system views do not carry them. */
  category?: ViewCategory;
  favorite?: boolean;
  /** The viewer's own choice for this module, unlike `isDefault`. */
  userDefault?: boolean;
  lastUsedAt?: string | null;
  /** The filters the viewer saved on this view. */
  savedFilters?: readonly SavedListFilter[];
  /** Whether the view has a tab in the viewer's list, and since when. */
  tab?: ViewTab | null;
  tabAt?: string | null;
  /** The order the viewer gave the rows, instead of the view's own. */
  userSort?: SortSpec | null;
  /** The viewer chose a dropdown instead of tabs; the same for every view of a module. */
  asDropdown?: boolean;
  /** How the viewer set up this view, the lists of the module and lists as a whole. */
  settings?: ListSettings;
  /** Of a ready-made view an administrator locked; `binds` everybody else to its own columns. */
  readyLock?: { binds: boolean };
  /** Whether the viewer may change, share and delete the view. */
  editable?: boolean;
  /** The view filters by a field the viewer may not read; `criteria` is null here. */
  criteriaHidden?: true;
  /** Conditions on related records, all of which hold besides `criteria`. */
  relatedModules?: readonly RelatedModuleFilter[];
  details?: ViewDetails;
}

/** A view without what it filters, sorts and shows. */
export type ListViewSummary = Omit<ListView, "columns" | "criteria" | "sort" | "relatedModules">;

export type ActivityKind = "task" | "meeting" | "call" | "appointment";
export type ActivityDueRange = "today" | "tomorrow" | "next_7_days" | "today_overdue";
export type ActivityFilterValue =
  | { choice: "without_open_activity" | "overdue" | "without_any_activity" | "activity_done" }
  | { choice: "activity_due"; range: ActivityDueRange };
export interface ActivitySummary {
  kind: ActivityKind;
  activityId: RecordId;
  date: string | null;
}

export type CampaignFilterValue = {
  campaignIds: readonly string[];
  memberStatuses?: readonly string[];
};

export interface FilterPeriod {
  from: string;
  to: string;
}
export type RecordActionKind = "created" | "updated" | "converted" | "merged";
export type RelatedActionKind = "added" | "updated" | "deleted";
export interface SystemFiltersValue {
  locked?: { locked: boolean };
  recordAction?: { action: RecordActionKind; actorIds?: readonly string[]; period: FilterPeriod };
  relatedRecordsAction?: {
    module: string;
    action: RelatedActionKind;
    actorIds?: readonly string[];
    period: FilterPeriod;
  };
  touched?: { actorIds?: readonly string[]; period: FilterPeriod };
  untouched?: { actorIds?: readonly string[]; period: FilterPeriod };
  latestEmail?: LatestEmailFilter;
  cadences?: CadenceFilter;
}

/** A single field condition (a leaf of `Criteria`), evaluated on a child module's fields. */
export type FieldCriterion = Extract<Criteria, { field: string }>;
/** Wire name of a relation; `related-module-filters.ts` says which records it links. */
export type RelatedFilterModule =
  | "Appointments"
  | "Calls"
  | "Cases"
  | "Child_Campaigns"
  | "Contact_Roles"
  | "Contacts"
  | "Converted_Leads"
  | "Deal_Registrations"
  | "Deals"
  | "Emails"
  | "Invited_Meetings"
  | "Invoices"
  | "Meetings"
  | "Member_Accounts"
  | "Notes"
  | "Partner_Accounts"
  | "Partner_Contacts"
  | "Partner_Leads"
  | "Products"
  | "Projects"
  | "Purchase_Orders"
  | "Quotes"
  | "Reporting_Contacts"
  | "Sales_Orders"
  | "Tasks";
export interface RelatedModuleFilter {
  module: RelatedFilterModule;
  presence: "with" | "without";
  criteria: readonly FieldCriterion[];
}

export interface ListQuery {
  viewId: string;
  /** One-based page number. */
  page: number;
  /** One of the six page sizes documented in the list specification. */
  perPage: number;
  /** Field projection; id is always included. Omitted returns all fields. */
  fields?: readonly string[];
  /** A non-empty search may request descending relevance for lookup suggestions. */
  sort?: SortSpec;
  filters?: Criteria;
  search?: string;
  systemFilters?: SystemFiltersValue;
  relatedModules?: readonly RelatedModuleFilter[];
  activityFilter?: ActivityFilterValue;
  campaignFilter?: CampaignFilterValue;
  includeActivitySummary?: boolean;
}

export type SummaryInterval = "day" | "week" | "month" | "quarter" | "year";
export type SummaryAggregate = "sum" | "avg" | "min" | "max";
export type SummaryQuery = Pick<
  ListQuery,
  | "viewId"
  | "filters"
  | "search"
  | "activityFilter"
  | "campaignFilter"
  | "systemFilters"
  | "relatedModules"
> & {
  /** A picklist, user, yes/no, date or date-time field. */
  groupBy: string;
  /** Length of a date group; a day when omitted. */
  interval?: SummaryInterval;
  /** Numeric field to add up. */
  sum?: string;
  /** What `sum` does with its field; adds up when omitted. */
  aggregate?: SummaryAggregate;
};

export interface GroupSummary {
  /** Stored value; the first day of the period for dates. Null: the records without a value. */
  value: string | null;
  count: number;
  /** Null without `sum`, or when no record has a value to average or compare. */
  sum: number | null;
}

export interface ListResult {
  activitySummaries?: Readonly<Record<RecordId, ActivitySummary>>;
  /** Those of the records that are shared one by one, and how; absent without any. */
  shared?: Readonly<Record<RecordId, "private" | "public">>;
  records: readonly RecordData[];
  page: number;
  perPage: number;
  moreRecords: boolean;
  /** The order the adapter applied: query sort, else view sort, else the default. */
  sort: SortSpec;
}

/**
 * What a write changed of what the server held: of rows the ids of those added, changed or
 * removed, of any other value whether it is another one now.
 */
export type WrittenValues = Readonly<Record<string, readonly string[] | boolean>>;
/** The types of the lists in an answer, so that who remembers them compares them as the server does. */
export type ListTypes = Readonly<Record<string, FieldDataType>>;
/** Required by schema-coordinated adapters; conversion supplies every target module token. */
export interface RecordWriteOptions {
  /** The projected values the editor saw of the fields it sends; one without is not compared. */
  seen?: RecordInput;
  /** Update only: hears what this write itself changed of the fields it was given. */
  changes?: (changed: WrittenValues) => void;
  /** API update precondition, retaining the original precision of the header. */
  unmodifiedSince?: { seconds: number; fraction: string };
  /** API row replacements can omit cells of existing rows. */
  patchRows?: boolean;
  expectedRevision?: string | Readonly<Record<string, string>>;
  /**
   * Source timestamps kept by a data import (ISO 8601, UTC). Only the import path sets them;
   * Only create stores `createdTime` on the row. An activity can use it to date a parent touch.
   */
  sourceTimes?: { createdTime?: string; modifiedTime?: string; lastActivityTime?: string };
  /** Internal identifier of the import that owns the lock, including during its undo. */
  importJobId?: string;
  /** Create only: the upload that makes this attachment stores its content right after. */
  attachedFile?: true;
  /** Create only. Import a manual lock in the same write as the record. */
  sourceLocked?: true;
  /** Source audit actors resolved by an import. The history entry still uses the writer. */
  sourceActors?: { createdBy?: string; modifiedBy?: string };
  /** Create only: mapped image fields take unused uploads or are left empty with a warning. */
  sourceImages?: readonly string[];
  /** Create only: numbers mapped by an import, with a receipt for each replaced duplicate. */
  sourceAutoNumbers?: {
    values: Readonly<Record<string, string>>;
    onDuplicate(field: string): void;
  };
  /** Allows imported quotes or invoices to be stored without line items (ADR 0016 §9). */
  allowEmptyLines?: boolean;
  /** Imported line positions whose explicitly mapped tax selections use today's rates. */
  importLineTaxRows?: readonly number[];
  /** Internal import receipt. The caller reads only the ID, so the response has no fields. */
  importIdOnly?: true;
  /** Optional idempotency key for deduplication across retried operations. */
  idempotencyKey?: string;
  /**
   * Create only: runs in the transaction that stores the record, both or neither. Not called where
   * records are not stored.
   */
  alongside?: (tx: OrgTransaction, id: RecordId) => Promise<void>;
  /**
   * Create only: the record of the same module being cloned. Links the caller was shown as
   * restricted are copied from it by the server.
   */
  cloneFrom?: RecordId;
  /** The write takes over a reviewed web form submission; its history entry says so. */
  webformSubmission?: { formName: string };
  /**
   * An assignment rule chose the owner in this write, so the assignment thresholds of the module
   * hold for it. Never taken from a request.
   */
  assignment?: RuleAssignment;
  /** What took the person out of the mailings with this write; "Manual" when omitted. */
  optOutMode?: "Unsubscribe link" | "Manual" | "Consent form" | "Campaigns";
  /** Change of owner only: the teams of the deals end with it. Without it they stay. */
  removeTeam?: boolean;
}

export type RecordInput = Readonly<Record<string, FieldValue>>;

/** Search sort field that ranks matches by relevance, then Modified_Time desc, then id desc. */
export const SEARCH_RELEVANCE_SORT_FIELD = "$relevance" as const;

export interface SearchQuery {
  text: string;
  /** Only the record name field; tags arrive with Module 6. */
  scope?: "all" | "nameOrTags";
  /** Omitted means every registered module. */
  modules?: readonly ModuleApiName[];
  filters?: Criteria;
  sort?: SortSpec;
  /** One-based, applied to each module group. */
  page?: number;
  perPage?: number;
  fields?: readonly string[];
}
export interface SearchGroup {
  module: ModuleApiName;
  total: number;
  records: readonly RecordData[];
}
export interface MergeInput {
  masterId: RecordId;
  /** One or two other records of the same module. */
  duplicateIds: readonly RecordId[];
  /** Omitted fields retain the master's values. */
  values: RecordInput;
  /**
   * Fields taken over from one of the merged records: field name to record id. The server copies
   * the stored value, so links the caller cannot see survive.
   */
  sources?: Readonly<Record<string, RecordId>>;
}
export interface DuplicateGroup {
  records: readonly RecordData[];
  /** Fields whose non-empty values differ in the group. */
  conflictFields: readonly string[];
}
export interface DeduplicateResult {
  mergedGroups: number;
  removedRecords: number;
  conflicts: readonly DuplicateGroup[];
}

/** The organization's home currency. `symbol` is configured display text, never derived from a locale. */
export interface CurrencyDefinition {
  /** ISO 4217 code; the argument `formatCurrency` expects. */
  isoCode: string;
  symbol: string;
  name: string;
  /** True when the symbol is written before the amount. */
  prefixSymbol: boolean;
}

export type ConvertTarget = { reuseId: string; update?: RecordInput } | { create: RecordInput };
export interface ConvertLeadInput {
  account?: ConvertTarget;
  contact?: ConvertTarget;
  deal?: ConvertTarget;
  /** Role of the contact on the new deal; ignored without a deal. */
  contactRole?: string | null;
}
export interface ConvertLeadResult {
  accountId: string | null;
  contactId: string | null;
  dealId: string | null;
}

/** What a delete would take along, and why it would be refused. */
export interface DeletePreview {
  /** Related records by module that the reader may see; the stage history of a deal goes unnamed. */
  related: readonly { module: ModuleApiName; count: number }[];
  refusal?: ErrorText;
}

/** What undoing an import would delete now. */
export interface ImportUndoEffect {
  /** Records of the import that are still there and would be deleted. */
  imported: number;
  /**
   * Other records that go with them, by module, each once; only those the reader may see. Imported
   * history comes with the name of its list, which is no module with a name of its own.
   */
  related: readonly { module: ModuleApiName; count: number; label?: string }[];
  /** There are more of them, which the reader may not see. */
  hidden?: true;
  refusal?: ErrorText;
  /** Names exactly this set of records: the undo takes it back as the confirmation. */
  fingerprint: string;
}

/**
 * update, massUpdate, changeOwner and delete reject Locked__s === true with
 * RecordLockedError. Batch operations validate all targets before writing;
 * a locked target leaves every target unchanged.
 */
export interface RecordService {
  search(query: SearchQuery): Promise<readonly SearchGroup[]>;
  findDuplicateGroups(
    module: ModuleApiName,
    fields: readonly string[],
  ): Promise<readonly DuplicateGroup[]>;
  merge(
    module: ModuleApiName,
    input: MergeInput,
    options?: RecordWriteOptions,
  ): Promise<RecordData>;
  /** Converts a lead into account/contact/deal targets under one history operation. */
  convertLead(
    leadId: string,
    input: ConvertLeadInput,
    options?: RecordWriteOptions,
  ): Promise<ConvertLeadResult>;
  /** Creates one invoice from a quote in one atomic write (ADR 0016 §7); returns the invoice id. */
  convertQuoteToInvoice?(quoteId: string, options?: RecordWriteOptions): Promise<string>;
  /**
   * Creates one document from another in one atomic write (ADR 0022 §3): quote to sales order,
   * quote to invoice, sales order to invoice. Returns the new id.
   */
  convertDocument?(
    source: ConvertibleModule,
    id: RecordId,
    target: ConversionTarget,
    options?: RecordWriteOptions,
  ): Promise<RecordId>;
  /** Rejects a registered deal, or makes the deal of the partner; for the organization only. */
  decideRegistration?(
    id: RecordId,
    verdict: RegistrationVerdict,
  ): Promise<{ dealId: RecordId | null }>;
  /** What the document may still be converted to; empty once it has been. */
  conversionTargets?(source: ConvertibleModule, id: RecordId): Promise<readonly ConversionTarget[]>;
  /** The active price books a line of this product may use, with its list price. */
  priceBooksOf?(productId: RecordId): Promise<ProductPriceBooks>;
  /** The product lines as saving the document would store them, without storing anything. */
  /** The switched-on guided flows for the lines of a module. */
  guidedFlows?(module: ModuleApiName): Promise<readonly OfferedFlow[]>;
  /** The products that fit the answers given so far. */
  guidedProducts?(
    module: ModuleApiName,
    flowId: string,
    answers: readonly GuidedAnswer[],
  ): Promise<{ products: readonly GuidedProduct[]; total: number }>;
  previewLines?(module: ModuleApiName, draft: LinesDraft): Promise<LinesPreview>;
  /** Taxes of the organisation; every member reads them, `admin.manageCurrencies` changes them. */
  listTaxes?(): Promise<readonly TaxDefinition[]>;
  saveTaxes?(taxes: readonly TaxDefinition[]): Promise<readonly TaxDefinition[]>;
  /** How appointments are booked, with the opening hours that apply. */
  bookingSettings?(): Promise<BookingSettings>;
  /** Needs `admin.moduleCustomization`. */
  saveBookingPreferences?(preferences: BookingPreferences): Promise<BookingPreferences>;
  /** Times a service can be booked at, without telling what keeps its members busy. */
  bookingTimes?(serviceId: RecordId, query: BookingTimesQuery): Promise<readonly BookingSlot[]>;
  /** Appointments of a service that start at or after `from` and are still to be held. */
  pendingAppointments?(serviceId: RecordId, from: string): Promise<readonly RecordId[]>;
  deduplicate(
    module: ModuleApiName,
    fields: readonly string[],
    options?: RecordWriteOptions,
  ): Promise<DeduplicateResult>;
  /**
   * Runs several writes of this organization as one: all are kept or none. Other writers wait
   * and readers see nothing until it ends. `work` can run again from the start when another
   * process wrote meanwhile. Adapters without durable storage just run it.
   */
  atomically?<T>(work: () => Promise<T>): Promise<T>;
  /**
   * Stores `key` with the running unit, so that a caller who never got its answer can ask later
   * whether it was stored. Kept for the days given and then dropped by the next mark.
   */
  markUnit?(key: string, days: number): Promise<void>;
  /** Whether other writes wait for the unit of the caller to end. */
  othersWait?(): boolean;
  /**
   * Runs `work` in the transaction that stores the running unit: both are stored or neither is.
   * False where units are not stored; `work` does not run then. `undo` takes it back when the
   * unit is refused after it was stored.
   */
  storeWithUnit?(
    work: (tx: OrgTransaction) => Promise<void>,
    undo?: (tx: OrgTransaction) => Promise<void>,
  ): boolean;
  unitStored?(key: string): Promise<boolean>;
  /** The points each scoring rule gave the record, for a reader who may see its score. */
  ruleScores?(module: ModuleApiName, id: RecordId): Promise<readonly RecordRuleScore[]>;
  /** The segment of the record, for a reader who may see its fields. */
  recordSegment?(module: ModuleApiName, id: RecordId): Promise<RecordSegment | null>;
  /** Gives a record the names of people in the order the reader chose. */
  recordNamer?(): Promise<(module: ModuleApiName, record: RecordData) => RecordData>;
  /** Labels and segments of account-based marketing; null for a record outside of it. */
  recordAbm?(module: ModuleApiName, id: RecordId): Promise<RecordAbm | null>;
  /** The territories of records while the organization uses them (ADR 0040). */
  readonly territories?: RecordTerritoryService;
  /** The teams of deals and their splits (ADR 0049). */
  readonly dealTeams?: DealTeamService;
  /** Whether the assignment thresholds leave room for one more record; `id` is the record at hand. */
  assignmentPermit?(
    module: ModuleApiName,
    ownerId: string,
    calendar: ThresholdCalendar,
    id?: RecordId,
  ): Promise<AssignmentPermit>;
  getHomeCurrency(): Promise<CurrencyDefinition>;
  getModule(module: ModuleApiName, options?: { forLookupWrite?: true }): Promise<ModuleMetadata>;
  listViews(module: ModuleApiName): Promise<readonly ListView[]>;
  getView(module: ModuleApiName, viewId: string): Promise<ListView>;
  list(module: ModuleApiName, query: ListQuery): Promise<ListResult>;
  count(
    module: ModuleApiName,
    query: Pick<
      ListQuery,
      | "viewId"
      | "filters"
      | "search"
      | "activityFilter"
      | "campaignFilter"
      | "systemFilters"
      | "relatedModules"
    >,
  ): Promise<number>;
  summarize(module: ModuleApiName, query: SummaryQuery): Promise<readonly GroupSummary[]>;
  get(module: ModuleApiName, id: RecordId): Promise<RecordData>;
  create(
    module: ModuleApiName,
    input: RecordInput,
    options?: RecordWriteOptions,
  ): Promise<RecordData>;
  update(
    module: ModuleApiName,
    id: RecordId,
    input: RecordInput,
    options?: RecordWriteOptions,
  ): Promise<RecordData>;
  massUpdate(
    module: ModuleApiName,
    ids: readonly RecordId[],
    input: RecordInput,
    options?: RecordWriteOptions,
  ): Promise<void>;
  changeOwner(
    module: ModuleApiName,
    ids: readonly RecordId[],
    ownerId: string,
    options?: RecordWriteOptions,
  ): Promise<void>;
  /** Whether the importer can map the manual-lock field for this module. */
  canImportLock?(module: ModuleApiName): Promise<boolean>;
  canImportHistory?(module: string): Promise<boolean>;
  writeImportedHistory?(
    module: string,
    job: string,
    parentId: string,
    fields: RecordInput,
  ): Promise<RecordId>;
  undoImportedHistory?(module: string, job: string, ids: readonly RecordId[]): Promise<void>;
  /** Changes nothing; `ids` are the records the import made, those that are gone included. */
  previewImportUndo?(
    module: ModuleApiName,
    job: string,
    ids: readonly RecordId[],
  ): Promise<ImportUndoEffect>;
  /**
   * Deletes the records with their related records (delete-cascade.ts) in one atomic write: all
   * of them go to the Recycle Bin or none.
   */
  delete(
    module: ModuleApiName,
    ids: readonly RecordId[],
    options?: RecordWriteOptions,
  ): Promise<void>;
  /** Changes nothing; `delete` checks everything again. */
  previewDelete?(module: ModuleApiName, ids: readonly RecordId[]): Promise<DeletePreview>;
  /** Saved views need `tools.manageViews`; changing one also its owner or an administrator. */
  createView?(module: ModuleApiName, input: CustomViewInput): Promise<ListView>;
  updateView?(module: ModuleApiName, id: string, input: CustomViewInput): Promise<ListView>;
  deleteView?(module: ModuleApiName, id: string): Promise<void>;
  listKanbanViews(module: ModuleApiName): Promise<readonly KanbanView[]>;
  getKanbanView(module: ModuleApiName, id: string): Promise<KanbanView>;
  createKanbanView(module: ModuleApiName, input: KanbanViewInput): Promise<KanbanView>;
  updateKanbanView(module: ModuleApiName, id: string, input: KanbanViewInput): Promise<KanbanView>;
}

export type RecordServiceFactory = (ctx: OrgContext) => RecordService;

export interface WebformActorRef {
  readonly kind: "webform";
  /** Who made the form: a visitor is nobody here, so the record names this person as its creator. */
  readonly createdBy: string;
  readonly formId: string;
  readonly versionId: string;
  readonly module?: string;
  readonly allowedFields?: ReadonlySet<string> | readonly string[];
  readonly formName?: string;
}

export interface ExecutionActorRef {
  readonly kind: "cadence" | "journey";
  readonly id: string;
  readonly versionId: string;
  readonly module?: string;
  readonly allowedModules?: readonly string[];
  readonly enrolledBy?: string;
}

/**
 * Portal identity (ADR 0019a §4.3): not a membership, no AccessSnapshot, not the system
 * bypass. The record service accepts it only for portal reads (`portalSelect`), the
 * identity's own Contact edit and Case create, and throws for every other operation.
 */
export interface PortalActorRef {
  readonly kind: "portal";
  readonly identityId: string;
  readonly userTypeId: string;
  /** The identity's linked record: a Contact `C`, or the contact of a partner company. */
  readonly contactId: string;
  readonly contactModule: "Contacts" | "Partner_Contacts";
  /** Field keys the user type projects in `edit` mode, per writable module. */
  readonly editableFields: Readonly<Partial<Record<string, readonly string[]>>>;
}

export type ActorRef = WebformActorRef | ExecutionActorRef | PortalActorRef;

/** All allowed targets; a single-target field retains its existing default. */
export function lookupTargetModules(field: FieldDefinition): readonly ModuleApiName[] {
  return field.lookup?.modules ?? (field.lookup ? [field.lookup.module] : []);
}
