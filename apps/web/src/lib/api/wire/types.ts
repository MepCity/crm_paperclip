import type {
  Comparator,
  FieldDataType,
  FieldDefinition,
  FieldValue,
  LinkedList,
  RelatedListColumns,
  RelatedListSorts,
  RollupFunction,
  SavedListFilter,
  SortSpec,
  SubformFormat,
  ViewAccess,
  ViewCategory,
  ViewTab,
} from "@crm/core/records";

/** Structural subset of listMembers: no core runtime or database dependency. */
export type WireMember = { userId: string; name: string; email: string };
export type WireOwner = { id: string; name?: string; email?: string };
export type WireValue = FieldValue | WireOwner;
export type WireRecord = { id: string } & Record<string, WireValue>;
export type WireCriteriaValue = FieldValue | readonly FieldValue[] | { name: "${CURRENTUSER}" };
export type WireCriteria =
  | { field: { api_name: string }; comparator: Comparator; value: WireCriteriaValue }
  | { group_operator: "AND" | "OR"; group: readonly WireCriteria[] };
export type WireField = {
  history_tracking?: FieldDefinition["historyTracking"];
  encrypted?: boolean;
  address_part?: FieldDefinition["addressPart"];
  id: string;
  custom_field: boolean;
  accepts_json_array?: boolean;
  product_lines?: true;
  api_name: string;
  field_label: string;
  /** A percentage is a decimal and a user field an owner lookup underneath. */
  data_type: FieldDataType | "percent" | "userlookup" | "formula" | "rollup_summary";
  system_mandatory: boolean;
  read_only: boolean;
  mass_update: boolean;
  unique: { enforced?: boolean };
  view_type: { view: boolean; create: boolean; edit: boolean; quick_create: boolean };
  length?: number;
  default_value?: FieldValue;
  tooltip?: string;
  /** The value is behind a mask; `open` says that the reader may lift it. */
  masked?: { data_type: FieldDataType; open: boolean };
  auto_number?: { prefix: string; start_number: number; suffix: string };
  formula?: {
    return_type: FieldDataType;
    expression: string;
    blank: "empty" | "zero";
    auto_refresh?: true;
  };
  rollup_summary?: {
    return_type: FieldDataType;
    related_module: { api_name: string };
    /** The lookup of the related module that names the record. */
    related_field: { api_name: string };
    function: RollupFunction;
    aggregate_field?: { api_name: string };
    criteria?: WireCriteria;
    /** The related rows are those of a subform of the module itself. */
    subform?: true;
  };
  subform?: WireSubform;
  /** Limits of an image or file field. */
  upload?: { max_files: number };
  radio?: { style: "radio" | "group"; show: "all" | "selected" };
  decimal_place?: number;
  pick_list_values?: readonly {
    display_value: string;
    actual_value: string;
    color?: string;
    probability?: number;
    forecast_category?: { name: string };
    deal_category?: string;
  }[];
  /** The shared list of values the field takes its own from. */
  global_picklist?: { api_name: string; id: string };
  pick_list_values_sorted_lexically?: true;
  lookup?: {
    module: { api_name: string };
    modules?: readonly { api_name: string }[];
    /** Multi-select lookups: the title of their list on the page of a linked record. */
    related_label?: string;
  };
};
export type WireModule = {
  api_name: string;
  singular_label: string;
  plural_label: string;
  business_card_fields: readonly { api_name: string }[];
  /** Only for a customized card. */
  show_business_card?: boolean;
  related_list_columns?: RelatedListColumns;
  related_list_sorts?: RelatedListSorts;
  /** Lists that multi-select lookups of other modules add to a record page. */
  linked_lists?: readonly LinkedList[];
  linked_list_default_columns?: Readonly<Record<string, readonly string[]>>;
  picklist_history?: import("@crm/core/records").ModuleMetadata["picklistHistory"];
  picklist_history_lists?: import("@crm/core/records").ModuleMetadata["picklistHistoryLists"];
};
export type WireSubform = {
  type: "standard" | "fixed";
  max_rows: number;
  allow_reorder: boolean;
  system_defined?: true;
  bulk_add_field?: { api_name: string };
  title_field?: { api_name: string };
  fields: readonly {
    api_name: string;
    field_label: string;
    data_type: FieldDataType;
    system_mandatory: boolean;
    /** The rows of a fixed subform bring the value with them. */
    given: boolean;
    length?: number;
    decimal_place?: number;
    percent?: true;
    tooltip?: string;
    lookup?: { module: { api_name: string } };
    upload?: { max_files: number };
    formula?: { expression: string; blank: "empty" | "zero" };
    pick_list_values?: readonly {
      display_value: string;
      actual_value: string;
      color?: string;
    }[];
  }[];
  rows?: SubformFormat["rows"];
};
export type WireValidationRule = {
  id: string;
  field: { api_name: string };
  criteria: WireCriteria;
  alert_message: string;
  executes_on: import("@crm/core/records").RuleOccasion;
};
export type WireLayoutRule = {
  id: string;
  name: string;
  primary_field: { api_name: string };
  conditions: readonly {
    criteria: WireCriteria;
    show_fields: readonly { api_name: string }[];
    show_sections: readonly { id: string; fields: readonly { api_name: string }[] }[];
    set_mandatory_fields: readonly { api_name: string }[];
  }[];
};
export type WireFieldDependency = {
  parent: { api_name: string };
  child: { api_name: string };
  /** A parent value that is not listed offers every value. */
  values: readonly { parent_value: string; child_values: readonly string[] }[];
  /** The child values come in the order listed. */
  ordered?: true;
};
export type WireLayout<Field extends { api_name: string } = WireField> = {
  id: string;
  default: true;
  /** The organization moved fields of the module. */
  arranged?: true;
  /** The active rules of the module, for the forms; absent without any. */
  validation_rules?: readonly WireValidationRule[];
  layout_rules?: readonly WireLayoutRule[];
  field_dependencies?: readonly WireFieldDependency[];
  sections: readonly {
    id?: string;
    display_label: string;
    column_count: number;
    columns: readonly (readonly string[])[];
    fields: readonly Field[];
  }[];
};
export type WireView = {
  id: string;
  name: string;
  system_defined: boolean;
  default: boolean;
  fields: readonly { api_name: string }[];
  criteria: WireCriteria | null;
  related_modules?: readonly WireRelatedModule[];
  sort_by: string | null;
  sort_order: "asc" | "desc" | null;
  /** Only for views of the organization, not for the ready-made ones. */
  category?: ViewCategory;
  editable?: boolean;
  /** The criteria use a field the reader may not see; the view still filters by them. */
  criteria_hidden?: true;
  access_type?: ViewAccess;
  shared_to?: readonly { type: "users" | "roles"; id: string }[];
  created_by?: { id: string };
  created_time?: string;
  modified_by?: { id: string };
  modified_time?: string;
  locked?: boolean;
  /** The reader's own choices. */
  favorite?: boolean;
  user_default?: boolean;
  last_accessed_time?: string | null;
  saved_filters?: readonly SavedListFilter[];
  tab?: ViewTab | null;
  tab_time?: string | null;
  user_sort?: SortSpec | null;
  tabs_as_dropdown?: boolean;
  list_settings?: Readonly<Record<string, unknown>>;
  ready_lock?: { binds: boolean };
};
export type WireInfo = {
  revision?: string;
  per_page: number;
  count: number;
  page: number;
  sort_by: string;
  sort_order: "asc" | "desc";
  more_records: boolean;
};
export type WireUser = { id: string; full_name: string; email: string; status?: "inactive" };
export type WireWriteBody = { data: readonly Record<string, WireValue>[] };
export type WireWriteResult = {
  data: readonly {
    code: "SUCCESS";
    details: { id: string } & Record<string, WireValue>;
    message: string;
    status: "success";
    /** Of an upsert. */
    action?: "insert" | "update";
    /** The field that found the record an upsert changed. */
    duplicate_field?: string | null;
  }[];
};

export type WireViewSummary = Omit<
  WireView,
  "fields" | "criteria" | "related_modules" | "sort_by" | "sort_order"
>;
export type WirePageInfo = Pick<WireInfo, "per_page" | "count" | "page" | "more_records">;
export type WireModuleResponse = {
  revision: string;
  modules: readonly WireModule[];
  capabilities?: { fields: boolean; layouts: boolean; module: boolean };
};
export type WireFieldsResponse = { revision: string; fields: readonly WireField[] };
export type WireLayoutsResponse<Field extends { api_name: string } = WireField> = {
  revision: string;
  layouts: readonly WireLayout<Field>[];
};
export type WireViewsResponse = {
  custom_views: readonly WireViewSummary[];
  info: WirePageInfo & { default?: string; revision?: string };
};
export type WireViewResponse = { revision: string; custom_views: readonly WireView[] };
export type WireActivitySummaries = Readonly<
  Record<
    string,
    { kind: import("@crm/core/records").ActivityKind; activity_id: string; date: string | null }
  >
>;
export type WireBulkResponse = {
  data: readonly WireRecord[];
  info: WireInfo;
  activity_summaries?: WireActivitySummaries;
  shared_records?: NonNullable<import("@crm/core/records").ListResult["shared"]>;
};
export type WireCountResponse = { count: number };
export type WireRecordResponse = { data: readonly WireRecord[] };
export type WireUsersResponse = { users: readonly WireUser[]; info: WirePageInfo };
export interface WireSystemFilters {
  locked?: { locked: boolean };
  record_action?: {
    action: import("@crm/core/records").RecordActionKind;
    actor_ids?: readonly string[];
    period: import("@crm/core/records").FilterPeriod;
  };
  related_records_action?: {
    module: string;
    action: import("@crm/core/records").RelatedActionKind;
    actor_ids?: readonly string[];
    period: import("@crm/core/records").FilterPeriod;
  };
  touched?: { actor_ids?: readonly string[]; period: import("@crm/core/records").FilterPeriod };
  untouched?: { actor_ids?: readonly string[]; period: import("@crm/core/records").FilterPeriod };
  latest_email?: import("@crm/core/records/outside-filters").LatestEmailFilter;
  cadences?: {
    standing: import("@crm/core/records/outside-filters").CadenceStanding;
    cadence_ids?: readonly string[];
  };
}
export interface WireRelatedModule {
  module: import("@crm/core/records").RelatedFilterModule;
  presence: "with" | "without";
  criteria: readonly WireCriteria[];
}
export type WireRestrictions = {
  system_filters?: WireSystemFilters;
  campaign_filter?: { campaign_ids: readonly string[]; member_statuses?: readonly string[] };
  related_modules?: readonly WireRelatedModule[];
  filters?: WireCriteria;
  search?: string;
  activity_filter?: import("@crm/core/records").ActivityFilterValue;
  include_activity_summary?: boolean;
};

export interface WireCurrency {
  symbol: string;
  iso_code: string;
  name: string;
  prefix_symbol: boolean;
}
export interface WireCurrenciesResponse {
  currencies: [WireCurrency];
}
