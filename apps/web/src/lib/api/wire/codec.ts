import { PICKLIST_COLORS } from "@crm/core/customization/field-types";
import { type ErrorText, errorText, numberTooLarge, ValidationError } from "@crm/core/errors";
import { losesNumericDigits } from "@crm/core/format";
import type {
  Comparator,
  Criteria,
  CriteriaPeriod,
  CriteriaToken,
  CriteriaValue,
  CurrencyDefinition,
  CustomViewInput,
  FieldDefinition,
  FieldDependency,
  FieldValue,
  LayoutRule,
  ListResult,
  ListView,
  ListViewSummary,
  ModuleMetadata,
  PicklistColor,
  RecordData,
  RecordInput,
  SubformFormat,
  ValidationRule,
  ViewAccess,
} from "@crm/core/records";
import {
  baselineFieldId,
  baselineLayoutId,
  isJsonArray,
  isJsonObject,
  lookupTargetModules,
  VIEW_ACCESS,
} from "@crm/core/records";
import { validateActivityFilter } from "@crm/core/records/activities";
import { validateCampaignFilter } from "@crm/core/records/campaigns";
import { LINE_NUMBER_FIELDS } from "@crm/core/records/line-items";
import {
  MAX_RELATED_MODULE_CRITERIA,
  MAX_RELATED_MODULE_FILTERS,
  validateRelatedModules,
} from "@crm/core/records/related-module-filters";
import { validateSystemFilters } from "@crm/core/records/system-filters";
import { holdsRows } from "@crm/core/records/write-conflict";
import type { RecordAccess } from "@/lib/access/permissions";
import { onlyKeys } from "../only-keys";
import { encodeListSettings, readListSettings } from "./list-settings";
import type {
  WireCriteria,
  WireCriteriaValue,
  WireCurrency,
  WireField,
  WireFieldDependency,
  WireInfo,
  WireLayout,
  WireLayoutRule,
  WireMember,
  WireModule,
  WireRecord,
  WireSubform,
  WireValidationRule,
  WireValue,
  WireView,
  WireViewSummary,
} from "./types";

const roundedNumbers = new WeakMap<object, Set<string>>();

/** JSON parsing exposes the source before its digits are lost to the number conversion. */
export function parseRequestJson(text: string): unknown {
  return JSON.parse(
    text,
    function (this: object, key, value: unknown, context?: { source?: string }) {
      if (
        typeof value === "number" &&
        context?.source &&
        losesNumericDigits(context.source, value)
      ) {
        const rounded = roundedNumbers.get(this) ?? new Set<string>();
        rounded.add(key);
        roundedNumbers.set(this, rounded);
      }
      return value;
    },
  );
}

export function invalid(
  key: string,
  message: string | ErrorText = errorText("invalidValue", "Invalid value."),
): never {
  throw new ValidationError({ [key]: [message] });
}
export function object(value: unknown, key: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) invalid(key);
  return value as Record<string, unknown>;
}
export function referenceKeys(ref: Record<string, unknown>, keys: readonly string[], key: string) {
  if (Object.keys(ref).some((name) => !keys.includes(name)))
    invalid(key, errorText("unknownReferenceKey", "Unknown reference key."));
}
function readFieldValue(value: unknown, key: string): FieldValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const ref = object(value, key);
  referenceKeys(ref, ["module", "id", "name"], key);
  if (typeof ref.module === "string" && typeof ref.id === "string")
    return { module: ref.module, id: ref.id, ...referenceName(ref, key) };
  return invalid(key);
}
function referenceName(ref: Record<string, unknown>, key: string): { name?: string } {
  if (ref.name === undefined) return {};
  if (typeof ref.name !== "string") invalid(key);
  return { name: ref.name };
}
function encodeValue(
  field: FieldDefinition,
  value: FieldValue,
  members: readonly WireMember[],
): WireValue {
  if (value === null) return null;
  if (field.dataType === "ownerlookup" && typeof value === "string") {
    const member = members.find((candidate) => candidate.userId === value);
    return member ? { id: value, name: member.name, email: member.email } : { id: value };
  }
  if (field.dataType === "lookup") {
    const ref = object(value, field.apiName);
    if (
      typeof ref.id !== "string" ||
      typeof ref.module !== "string" ||
      !lookupTargetModules(field).includes(ref.module)
    )
      invalid(field.apiName);
    return {
      id: ref.id,
      ...(field.lookup?.modules ? { module: ref.module as string } : {}),
      ...referenceName(ref, field.apiName),
    };
  }
  if (field.acceptsJsonArray) {
    if (!isJsonArray(value)) invalid(field.apiName);
    return structuredClone(value);
  }
  if (field.dataType === "ALARM" || field.dataType === "RRULE") {
    if (!isJsonObject(value)) invalid(field.apiName);
  }
  return structuredClone(value);
}
/** A lookup cell of a subform row may be sent by ID alone, as a lookup field may. */
function withTargetModules(field: FieldDefinition, rows: readonly unknown[]): unknown[] {
  const lookups = (field.subform?.columns ?? []).flatMap((column) =>
    column.dataType === "lookup" && column.lookup
      ? [[column.apiName, column.lookup.module] as const]
      : [],
  );
  return rows.map((row) => {
    if (typeof row !== "object" || row === null || Array.isArray(row)) return row;
    const cells: Record<string, unknown> = { ...row };
    for (const [name, module] of lookups) {
      const cell = cells[name];
      if (typeof cell === "object" && cell !== null && !("module" in cell))
        cells[name] = { ...cell, module };
    }
    return cells;
  });
}
function decodeValue(field: FieldDefinition, value: unknown): FieldValue {
  if (value === null) return null;
  if (field.dataType === "ownerlookup" && !field.acceptsJsonArray) {
    const ref = object(value, field.apiName);
    referenceKeys(ref, ["id", "name", "email"], field.apiName);
    return typeof ref.id === "string" ? ref.id : invalid(field.apiName);
  }
  if (field.dataType === "lookup") {
    const ref = object(value, field.apiName);
    referenceKeys(
      ref,
      field.lookup?.modules ? ["module", "id", "name"] : ["id", "name"],
      field.apiName,
    );
    if (typeof ref.id !== "string" || !field.lookup) invalid(field.apiName);
    const module = field.lookup.modules ? ref.module : field.lookup.module;
    if (typeof module !== "string" || !lookupTargetModules(field).includes(module))
      invalid(field.apiName);
    return { module, id: ref.id, ...referenceName(ref, field.apiName) };
  }
  if (field.acceptsJsonArray || (field.dataType === "profileimage" && Array.isArray(value))) {
    if (!isJsonArray(value)) invalid(field.apiName);
    const sent = structuredClone(value);
    return field.dataType === "subform" ? (withTargetModules(field, sent) as FieldValue) : sent;
  }
  if (field.dataType === "ALARM" || field.dataType === "RRULE") {
    if (!isJsonObject(value)) invalid(field.apiName);
    return structuredClone(value);
  }
  return readFieldValue(value, field.apiName);
}

const RECORD_ACCESS: readonly unknown[] = [
  "read",
  "read_write",
  "read_write_delete",
] satisfies RecordAccess[];

export function encodeRecord(
  record: RecordData,
  metadata: ModuleMetadata,
  members: readonly WireMember[] = [],
): WireRecord {
  const { $access } = record;
  // What the reader may do with this one record; absent when nothing but the profile limits it.
  const result: WireRecord = { id: record.id, ...($access ? { $access } : {}) };
  for (const [name, value] of Object.entries(record.fields)) {
    if (name === "id") continue;
    const field = metadata.fields.find((candidate) => candidate.apiName === name);
    if (!field) throw new Error(`Record field is absent from metadata: ${name}`);
    Object.defineProperty(result, name, {
      value: encodeValue(field, value, members),
      enumerable: true,
      writable: true,
    });
  }
  return result;
}
export function encodeInput(
  input: RecordInput,
  metadata: ModuleMetadata,
): Record<string, WireValue> {
  const result: Record<string, WireValue> = Object.create(null);
  for (const [name, value] of Object.entries(input)) {
    const field = metadata.fields.find((candidate) => candidate.apiName === name);
    if (!field) invalid(name, errorText("unknownField", "Unknown field."));
    if (
      field.dataType === "ownerlookup" &&
      !field.acceptsJsonArray &&
      value !== null &&
      typeof value !== "string"
    )
      invalid(name, errorText("expectedUserId", "Expected a user ID."));
    result[name] = encodeValue(field, value, []);
  }
  return result;
}
function assertExactInput(
  source: object,
  field: Pick<FieldDefinition, "apiName" | "dataType">,
  path: string,
) {
  if (field.dataType === "integer" || field.dataType === "double" || field.dataType === "currency")
    if (roundedNumbers.get(source)?.has(field.apiName)) invalid(path, numberTooLarge());
}

export function decodeInput(row: unknown, metadata: ModuleMetadata, omitId = false): RecordInput {
  let source = object(row, "data");
  if (metadata.apiName === "Notes" && Object.hasOwn(source, "$se_module")) {
    const module = source.$se_module;
    const parent = object(source.Parent_Id, "Parent_Id");
    const field = metadata.fields.find((candidate) => candidate.apiName === "Parent_Id");
    if (typeof module !== "string" || !field || !lookupTargetModules(field).includes(module))
      invalid("$se_module");
    if (parent.module !== undefined && parent.module !== module) invalid("Parent_Id");
    source = { ...source, Parent_Id: { ...parent, module } };
    delete source.$se_module;
  }
  const result: Record<string, FieldValue> = Object.create(null);
  for (const [name, value] of Object.entries(source)) {
    if (omitId && name === "id") continue;
    const field = metadata.fields.find((candidate) => candidate.apiName === name);
    if (!field) invalid(name, errorText("unknownField", "Unknown field."));
    if (field.views.view && !field.readOnly && field.masked?.open !== false) {
      assertExactInput(row as object, field, name);
      if (Array.isArray(value) && holdsRows(field)) {
        for (const [index, entry] of value.entries()) {
          if (!entry || typeof entry !== "object" || !roundedNumbers.has(entry)) continue;
          const path = `${name}[${index}]`;
          if (field.subform) {
            for (const column of field.subform.columns)
              assertExactInput(entry, column, `${path}.${column.apiName}`);
          } else {
            for (const cell of LINE_NUMBER_FIELDS)
              if (roundedNumbers.get(entry)?.has(cell))
                invalid(`${path}.${cell}`, numberTooLarge());
          }
        }
      }
    }
    result[name] = decodeValue(field, value);
  }
  return result;
}
export function decodeRecord(row: WireRecord, metadata: ModuleMetadata): RecordData {
  if (typeof row.id !== "string") invalid("id");
  const { $access, ...fields } = row;
  const record = { id: row.id, fields: decodeInput(fields, metadata) };
  return RECORD_ACCESS.includes($access)
    ? Object.assign(record, { $access: $access as RecordAccess })
    : record;
}

const encodeSubform = (subform: SubformFormat): WireSubform => ({
  type: subform.type,
  max_rows: subform.maxRows,
  allow_reorder: subform.reorder,
  ...(subform.system ? { system_defined: true as const } : {}),
  ...(subform.bulkAdd ? { bulk_add_field: { api_name: subform.bulkAdd } } : {}),
  ...(subform.title ? { title_field: { api_name: subform.title } } : {}),
  fields: subform.columns.map((column) => ({
    api_name: column.apiName,
    field_label: column.label,
    data_type: column.dataType,
    system_mandatory: column.required === true,
    given: column.given === true,
    ...(column.maxLength === undefined ? {} : { length: column.maxLength }),
    ...(column.decimalPlaces === undefined ? {} : { decimal_place: column.decimalPlaces }),
    ...(column.percent ? { percent: true as const } : {}),
    ...(column.tooltip ? { tooltip: column.tooltip } : {}),
    ...(column.lookup ? { lookup: { module: { api_name: column.lookup.module } } } : {}),
    ...(column.upload ? { upload: { max_files: column.upload.maxFiles } } : {}),
    ...(column.formula
      ? { formula: { expression: column.formula.expression, blank: column.formula.blank } }
      : {}),
    ...(column.picklist
      ? {
          pick_list_values: column.picklist.map((option) => ({
            display_value: option.displayValue,
            actual_value: option.storedValue,
            ...(option.color ? { color: option.color } : {}),
          })),
        }
      : {}),
  })),
  ...(subform.rows ? { rows: subform.rows.map((row) => ({ ...row })) } : {}),
});
const decodeSubform = (subform: WireSubform): SubformFormat => ({
  type: subform.type,
  maxRows: subform.max_rows,
  reorder: subform.allow_reorder,
  ...(subform.system_defined ? { system: true as const } : {}),
  ...(subform.bulk_add_field ? { bulkAdd: subform.bulk_add_field.api_name } : {}),
  ...(subform.title_field ? { title: subform.title_field.api_name } : {}),
  columns: subform.fields.map((column) => ({
    apiName: column.api_name,
    label: column.field_label,
    dataType: column.data_type,
    ...(column.system_mandatory ? { required: true as const } : {}),
    ...(column.given ? { given: true as const } : {}),
    ...(column.length === undefined ? {} : { maxLength: column.length }),
    ...(column.decimal_place === undefined ? {} : { decimalPlaces: column.decimal_place }),
    ...(column.percent ? { percent: true as const } : {}),
    ...(column.tooltip ? { tooltip: column.tooltip } : {}),
    ...(column.lookup ? { lookup: { module: column.lookup.module.api_name } } : {}),
    ...(column.upload ? { upload: { maxFiles: column.upload.max_files } } : {}),
    ...(column.formula ? { formula: { ...column.formula } } : {}),
    ...(column.pick_list_values
      ? {
          picklist: column.pick_list_values.map((option) => ({
            displayValue: option.display_value,
            storedValue: option.actual_value,
            ...decodeColor(option.color),
          })),
        }
      : {}),
  })),
  ...(subform.rows ? { rows: subform.rows } : {}),
});

export function encodeField(
  field: FieldDefinition & Partial<{ id: string; custom: boolean }>,
): WireField {
  return {
    id: field.id ?? baselineFieldId(field.apiName),
    custom_field: field.custom ?? false,
    ...(field.addressPart ? { address_part: field.addressPart } : {}),
    api_name: field.apiName,
    field_label: field.label,
    data_type: field.formula
      ? "formula"
      : field.rollup
        ? "rollup_summary"
        : field.percent
          ? "percent"
          : field.custom && field.dataType === "ownerlookup"
            ? "userlookup"
            : field.dataType,
    ...(field.productLines ? { product_lines: true as const } : {}),
    ...(field.acceptsJsonArray === undefined ? {} : { accepts_json_array: field.acceptsJsonArray }),
    system_mandatory: field.required,
    read_only: field.readOnly,
    mass_update: field.massUpdate,
    unique: field.unique ? { enforced: true } : {},
    view_type: {
      view: field.views.view,
      create: field.views.create,
      edit: field.views.edit,
      quick_create: field.views.quickCreate,
    },
    ...(field.maxLength === undefined ? {} : { length: field.maxLength }),
    ...(field.defaultValue === undefined ? {} : { default_value: field.defaultValue }),
    ...(field.tooltip ? { tooltip: field.tooltip } : {}),
    ...(field.masked ? { masked: { data_type: field.masked.type, open: field.masked.open } } : {}),
    ...(field.autoNumber
      ? {
          auto_number: {
            prefix: field.autoNumber.prefix,
            start_number: field.autoNumber.start,
            suffix: field.autoNumber.suffix,
          },
        }
      : {}),
    ...(field.formula
      ? {
          formula: {
            return_type: field.dataType,
            expression: field.formula.expression,
            blank: field.formula.blank,
            ...(field.formula.autoRefresh ? { auto_refresh: true as const } : {}),
          },
        }
      : {}),
    ...(field.rollup
      ? {
          rollup_summary: {
            return_type: field.dataType,
            related_module: { api_name: field.rollup.module },
            related_field: { api_name: field.rollup.field },
            function: field.rollup.function,
            ...(field.rollup.aggregate
              ? { aggregate_field: { api_name: field.rollup.aggregate } }
              : {}),
            ...(field.rollup.criteria ? { criteria: encodeCriteria(field.rollup.criteria) } : {}),
            ...(field.rollup.subform ? { subform: true as const } : {}),
          },
        }
      : {}),
    ...(field.subform ? { subform: encodeSubform(field.subform) } : {}),
    ...(field.upload ? { upload: { max_files: field.upload.maxFiles } } : {}),
    ...(field.radio ? { radio: { ...field.radio } } : {}),
    ...(field.decimalPlaces === undefined ? {} : { decimal_place: field.decimalPlaces }),
    ...(field.picklist === undefined
      ? {}
      : {
          pick_list_values: field.picklist.map((option) => ({
            display_value: option.displayValue,
            actual_value: option.storedValue,
            ...(option.color ? { color: option.color } : {}),
            ...(option.stage === undefined
              ? {}
              : {
                  probability: option.stage.probability,
                  forecast_category: { name: option.stage.forecastCategory },
                  deal_category: option.stage.category,
                }),
          })),
        }),
    ...(field.encrypted ? { encrypted: true } : {}),
    ...(field.historyTracking ? { history_tracking: field.historyTracking } : {}),
    ...(field.globalSet
      ? { global_picklist: { api_name: field.globalSet, id: field.globalSet } }
      : {}),
    ...(field.alphabetical ? { pick_list_values_sorted_lexically: true as const } : {}),
    ...(field.lookup === undefined
      ? {}
      : {
          lookup: {
            module: { api_name: field.lookup.module },
            ...(field.lookup.modules
              ? { modules: field.lookup.modules.map((api_name) => ({ api_name })) }
              : {}),
            ...(field.relatedLabel ? { related_label: field.relatedLabel } : {}),
          },
        }),
  };
}
function decodeColor(color: string | undefined): { color?: PicklistColor } {
  if (color === undefined) return {};
  const known = PICKLIST_COLORS.find((name) => name === color);
  return known ? { color: known } : invalid("pick_list_values");
}

function decodeStage(option: NonNullable<WireField["pick_list_values"]>[number]): {
  stage?: import("@crm/core/records").PicklistStageMeta;
} {
  const keys = ["probability", "forecast_category", "deal_category"];
  if (!keys.some((key) => Object.hasOwn(option, key))) return {};
  if (
    !Number.isInteger(option.probability) ||
    typeof option.probability !== "number" ||
    option.probability < 0 ||
    option.probability > 100
  )
    invalid("pick_list_values");
  const forecast = object(option.forecast_category, "pick_list_values");
  if (typeof forecast.name !== "string") invalid("pick_list_values");
  if (
    option.deal_category !== "Open" &&
    option.deal_category !== "Closed Won" &&
    option.deal_category !== "Closed Lost"
  )
    invalid("pick_list_values");
  return {
    stage: {
      probability: option.probability,
      forecastCategory: forecast.name,
      category: option.deal_category,
    },
  };
}

export function decodeField(field: WireField): FieldDefinition {
  return {
    apiName: field.api_name,
    label: field.field_label,
    dataType:
      field.data_type === "formula"
        ? (field.formula?.return_type ?? invalid("formula"))
        : field.data_type === "rollup_summary"
          ? (field.rollup_summary?.return_type ?? invalid("rollup_summary"))
          : field.data_type === "percent"
            ? "double"
            : field.data_type === "userlookup"
              ? "ownerlookup"
              : field.data_type,
    ...(field.data_type === "percent" ? { percent: true as const } : {}),
    ...(field.product_lines ? { productLines: true as const } : {}),
    ...(field.accepts_json_array === undefined
      ? {}
      : { acceptsJsonArray: field.accepts_json_array }),
    required: field.system_mandatory,
    readOnly: field.read_only,
    massUpdate: field.mass_update,
    unique: field.unique.enforced === true,
    views: {
      view: field.view_type.view,
      create: field.view_type.create,
      edit: field.view_type.edit,
      quickCreate: field.view_type.quick_create,
    },
    ...(field.length === undefined ? {} : { maxLength: field.length }),
    ...(field.default_value === undefined ? {} : { defaultValue: field.default_value }),
    ...(field.tooltip ? { tooltip: field.tooltip } : {}),
    ...(field.masked ? { masked: { type: field.masked.data_type, open: field.masked.open } } : {}),
    ...(field.custom_field ? { custom: true } : {}),
    ...(field.address_part ? { addressPart: field.address_part } : {}),
    ...(field.auto_number
      ? {
          autoNumber: {
            prefix: field.auto_number.prefix,
            start: field.auto_number.start_number,
            suffix: field.auto_number.suffix,
          },
        }
      : {}),
    ...(field.formula
      ? {
          formula: {
            expression: field.formula.expression,
            blank: field.formula.blank,
            ...(field.formula.auto_refresh ? { autoRefresh: true as const } : {}),
          },
        }
      : {}),
    ...(field.rollup_summary
      ? {
          rollup: {
            module: field.rollup_summary.related_module.api_name,
            field: field.rollup_summary.related_field.api_name,
            function: field.rollup_summary.function,
            ...(field.rollup_summary.aggregate_field
              ? { aggregate: field.rollup_summary.aggregate_field.api_name }
              : {}),
            ...(field.rollup_summary.criteria
              ? { criteria: decodeCriteria(field.rollup_summary.criteria) }
              : {}),
            ...(field.rollup_summary.subform ? { subform: true as const } : {}),
          },
        }
      : {}),
    ...(field.subform ? { subform: decodeSubform(field.subform) } : {}),
    ...(field.upload ? { upload: { maxFiles: field.upload.max_files } } : {}),
    ...(field.radio ? { radio: { style: field.radio.style, show: field.radio.show } } : {}),
    ...(field.decimal_place === undefined ? {} : { decimalPlaces: field.decimal_place }),
    ...(field.pick_list_values === undefined
      ? {}
      : {
          picklist: field.pick_list_values.map((option) => ({
            displayValue: option.display_value,
            storedValue: option.actual_value,
            ...decodeColor(option.color),
            ...decodeStage(option),
          })),
        }),
    ...(field.encrypted ? { encrypted: true } : {}),
    ...(field.history_tracking ? { historyTracking: field.history_tracking } : {}),
    ...(field.global_picklist ? { globalSet: field.global_picklist.api_name } : {}),
    ...(field.pick_list_values_sorted_lexically ? { alphabetical: true as const } : {}),
    ...(field.lookup === undefined
      ? {}
      : {
          lookup: {
            module: field.lookup.module.api_name,
            ...(field.lookup.modules
              ? { modules: field.lookup.modules.map((module) => module.api_name) }
              : {}),
          },
          ...(field.lookup.related_label ? { relatedLabel: field.lookup.related_label } : {}),
        }),
  };
}
export function encodeModule(metadata: ModuleMetadata): WireModule {
  return {
    api_name: metadata.apiName,
    singular_label: metadata.singularLabel,
    plural_label: metadata.pluralLabel,
    business_card_fields: metadata.businessCardFields.map((api_name) => ({ api_name })),
    ...(metadata.businessCard ? { show_business_card: metadata.businessCard.shown } : {}),
    ...(metadata.picklistHistory ? { picklist_history: metadata.picklistHistory } : {}),
    ...(metadata.picklistHistoryLists?.length
      ? { picklist_history_lists: metadata.picklistHistoryLists }
      : {}),
    ...(metadata.linkedLists?.length ? { linked_lists: metadata.linkedLists } : {}),
    ...(metadata.linkedListDefaultColumns
      ? { linked_list_default_columns: metadata.linkedListDefaultColumns }
      : {}),
    ...(metadata.relatedListColumns ? { related_list_columns: metadata.relatedListColumns } : {}),
    ...(metadata.relatedListSorts ? { related_list_sorts: metadata.relatedListSorts } : {}),
  };
}
type LayoutMetadata = ModuleMetadata & { layoutId?: string };

export function encodeLayout(metadata: LayoutMetadata): WireLayout;
export function encodeLayout<Field extends { api_name: string }>(
  metadata: LayoutMetadata,
  fieldForSection: (field: FieldDefinition) => Field,
): WireLayout<Field>;
export function encodeLayout(
  metadata: LayoutMetadata,
  fieldForSection: (field: FieldDefinition) => { api_name: string } = encodeField,
): WireLayout<{ api_name: string }> {
  return {
    id: metadata.layoutId ?? baselineLayoutId(metadata.apiName),
    default: true,
    ...(metadata.layoutArranged ? { arranged: true } : {}),
    sections: metadata.layout.map((section) => ({
      ...(section.id ? { id: section.id } : {}),
      display_label: section.label,
      column_count: section.columnCount,
      columns: section.columns.map((column) => [...column]),
      fields: section.fields.map((name) => {
        const field = metadata.fields.find((candidate) => candidate.apiName === name);
        if (!field) throw new Error(`Layout field is absent from metadata: ${name}`);
        return fieldForSection(field);
      }),
    })),
    ...(metadata.validationRules?.length
      ? { validation_rules: metadata.validationRules.map(encodeValidationRule) }
      : {}),
    ...(metadata.layoutRules?.length
      ? { layout_rules: metadata.layoutRules.map(encodeLayoutRule) }
      : {}),
    ...(metadata.fieldDependencies?.length
      ? { field_dependencies: metadata.fieldDependencies.map(encodeDependency) }
      : {}),
  };
}
const encodeNames = (names: readonly string[]) => names.map((api_name) => ({ api_name }));
const decodeNames = (fields: readonly { api_name: string }[]) =>
  fields.map((field) => field.api_name);
const encodeDependency = (dependency: FieldDependency): WireFieldDependency => ({
  parent: { api_name: dependency.parent },
  child: { api_name: dependency.child },
  values: Object.entries(dependency.values).map(([parent_value, child_values]) => ({
    parent_value,
    child_values: [...child_values],
  })),
  ...(dependency.ordered ? { ordered: true } : {}),
});
const decodeDependency = (dependency: WireFieldDependency): FieldDependency => ({
  parent: dependency.parent.api_name,
  child: dependency.child.api_name,
  values: Object.fromEntries(
    dependency.values.map(({ parent_value, child_values }) => [parent_value, child_values]),
  ),
  ...(dependency.ordered ? { ordered: true } : {}),
});
const encodeLayoutRule = (rule: LayoutRule): WireLayoutRule => ({
  id: rule.id,
  name: rule.name,
  primary_field: { api_name: rule.primaryField },
  conditions: rule.conditions.map((condition) => ({
    criteria: encodeCriteria(condition.criteria),
    show_fields: encodeNames(condition.showFields),
    show_sections: condition.showSections.map(({ id, fields }) => ({
      id,
      fields: encodeNames(fields),
    })),
    set_mandatory_fields: encodeNames(condition.requireFields),
  })),
});
const decodeLayoutRule = (rule: WireLayoutRule): LayoutRule => ({
  id: rule.id,
  name: rule.name,
  primaryField: rule.primary_field.api_name,
  conditions: rule.conditions.map((condition) => ({
    criteria: decodeCriteria(condition.criteria),
    showFields: decodeNames(condition.show_fields),
    showSections: condition.show_sections.map(({ id, fields }) => ({
      id,
      fields: decodeNames(fields),
    })),
    requireFields: decodeNames(condition.set_mandatory_fields),
  })),
});
const encodeValidationRule = (rule: ValidationRule): WireValidationRule => ({
  id: rule.id,
  field: { api_name: rule.field },
  criteria: encodeCriteria(rule.criteria),
  alert_message: rule.message,
  executes_on: rule.executesOn,
});
const decodeValidationRule = (rule: WireValidationRule): ValidationRule => ({
  id: rule.id,
  field: rule.field.api_name,
  criteria: decodeCriteria(rule.criteria),
  message: rule.alert_message,
  executesOn: rule.executes_on,
});
export function decodeModule(
  module: WireModule,
  fields: readonly WireField[],
  layout: WireLayout<{ api_name: string }>,
): ModuleMetadata {
  return {
    ...(module.picklist_history ? { picklistHistory: module.picklist_history } : {}),
    ...(module.picklist_history_lists?.length
      ? { picklistHistoryLists: module.picklist_history_lists }
      : {}),
    ...(module.linked_lists?.length ? { linkedLists: module.linked_lists } : {}),
    ...(module.linked_list_default_columns
      ? { linkedListDefaultColumns: module.linked_list_default_columns }
      : {}),
    ...(module.related_list_columns ? { relatedListColumns: module.related_list_columns } : {}),
    ...(module.related_list_sorts ? { relatedListSorts: module.related_list_sorts } : {}),
    apiName: module.api_name,
    singularLabel: module.singular_label,
    pluralLabel: module.plural_label,
    businessCardFields: module.business_card_fields
      .map((field) => field.api_name)
      .filter((name) => fields.some((field) => field.api_name === name)),
    ...(module.show_business_card === undefined
      ? {}
      : { businessCard: { shown: module.show_business_card } }),
    fields: fields.map(decodeField),
    ...(layout.arranged ? { layoutArranged: true } : {}),
    layout: layout.sections.map((section) => ({
      ...(section.id ? { id: section.id } : {}),
      label: section.display_label,
      columnCount: section.column_count,
      columns: section.columns.map((column) =>
        column.filter((name) => fields.some((field) => field.api_name === name)),
      ),
      fields: section.fields
        .map((field) => field.api_name)
        .filter((name) => fields.some((field) => field.api_name === name)),
    })),
    ...(layout.validation_rules?.length
      ? { validationRules: layout.validation_rules.map(decodeValidationRule) }
      : {}),
    ...(layout.layout_rules?.length
      ? { layoutRules: layout.layout_rules.map(decodeLayoutRule) }
      : {}),
    ...(layout.field_dependencies?.length
      ? { fieldDependencies: layout.field_dependencies.map(decodeDependency) }
      : {}),
  };
}
const criteriaUnits = new Set(["days", "weeks", "months"]);
const criteriaPeriods = new Set<CriteriaPeriod>([
  "TOMORROW",
  "YESTERDAY",
  "TILL_YESTERDAY",
  "STARTING_TOMORROW",
  "THIS_WEEK",
  "PREVIOUS_WEEK",
  "THIS_MONTH",
  "PREVIOUS_MONTH",
  "THIS_YEAR",
  "PREVIOUS_YEAR",
  "NEXT_YEAR",
  "CURRENT_FY",
  "PREVIOUS_FY",
  "NEXT_FY",
  "CURRENT_FQ",
  "PREVIOUS_FQ",
  "NEXT_FQ",
]);
function ageDueWirePrefix(token: "AGEINDAYS" | "DUEINDAYS", unit: string): string {
  if (token === "AGEINDAYS") {
    if (unit === "weeks") return "AGEINWEEKS";
    if (unit === "months") return "AGEINMONTHS";
    return "AGEINDAYS";
  }
  if (unit === "weeks") return "DUEINWEEKS";
  if (unit === "months") return "DUEINMONTHS";
  return "DUEINDAYS";
}

function encodeCriteriaValue(value: CriteriaValue): WireCriteriaValue {
  if (typeof value === "object" && value !== null && "token" in value) {
    const token = value as CriteriaToken;
    switch (token.token) {
      case "CURRENTUSER":
        if (Object.keys(value).length !== 1) return invalid("filters", "Invalid token shape.");
        return { name: `\${CURRENTUSER}` };
      case "NEXT7DAYS":
      case "TODAYANDOVERDUE":
        if (Object.keys(value).length !== 1) return invalid("filters", "Invalid token shape.");
        return `\${${token.token}}`;
      case "CURRENTTIME":
      case "TODAY":
        if (Object.keys(value).length !== 1) return invalid("filters", "Invalid token shape.");
        return `\${${token.token}}`;
      case "AGEINDAYS":
      case "DUEINDAYS": {
        const keys = Object.keys(value);
        if (keys.length < 2 || keys.length > 3) return invalid("filters", "Invalid token shape.");
        if (!Number.isInteger(token.offset) || token.offset < 0)
          return invalid("filters", "Invalid day offset.");
        const unit = token.unit ?? "days";
        if (token.unit !== undefined && !criteriaUnits.has(token.unit))
          return invalid("filters", "Unknown unit.");
        return `\${${ageDueWirePrefix(token.token, unit)}}+${token.offset}`;
      }
      case "CATEGORY":
        if (Object.keys(value).length !== 2) return invalid("filters", "Invalid token shape.");
        if (typeof token.name !== "string") return invalid("filters", "Invalid category token.");
        return `\${CATEGORY.${token.name}}`;
      case "RELATIVE": {
        if (Object.keys(value).length !== 4) return invalid("filters", "Invalid token shape.");
        if (token.direction !== "previous" && token.direction !== "next")
          return invalid("filters", "Unknown direction.");
        if (!Number.isInteger(token.count) || token.count < 1)
          return invalid("filters", "Invalid relative count.");
        if (!criteriaUnits.has(token.unit)) return invalid("filters", "Unknown unit.");
        const segment = token.direction === "previous" ? "PREVIOUS" : "NEXT";
        const unitWire =
          token.unit === "days" ? "DAYS" : token.unit === "weeks" ? "WEEKS" : "MONTHS";
        return `\${${segment}.${unitWire}}+${token.count}`;
      }
      case "PERIOD":
        if (Object.keys(value).length !== 2) return invalid("filters", "Invalid token shape.");
        if (!criteriaPeriods.has(token.name)) return invalid("filters", "Unknown period.");
        return `\${PERIOD.${token.name}}`;
      default:
        return invalid("filters", "Unknown token.");
    }
  }
  return structuredClone(value);
}
function decodeCriteriaValue(value: unknown): CriteriaValue {
  if (typeof value === "string") {
    if (value === `\${NEXT7DAYS}`) return { token: "NEXT7DAYS" };
    if (value === `\${TODAYANDOVERDUE}`) return { token: "TODAYANDOVERDUE" };
    if (value === `\${CURRENTTIME}`) return { token: "CURRENTTIME" };
    if (value === `\${TODAY}`) return { token: "TODAY" };
    const age = /^\$\{AGEINDAYS\}([+-]\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/.exec(value);
    if (age?.[0] === value && Number.isFinite(Number(age[1])))
      return { token: "AGEINDAYS", offset: Number(age[1]) };
    const category = /^\$\{CATEGORY\.([^{}\r\n]+)\}$/.exec(value);
    if (category?.[0] === value) return { token: "CATEGORY", name: category[1] as string };
    const due = /^\$\{DUEINDAYS\}\+(\d+(?:e[+]?\d+)?)$/.exec(value);
    if (due?.[0] === value && Number.isInteger(Number(due[1])) && Number(due[1]) >= 0)
      return { token: "DUEINDAYS", offset: Number(due[1]) };
    const ageWeeks = /^\$\{AGEINWEEKS\}\+(\d+(?:e[+]?\d+)?)$/.exec(value);
    if (
      ageWeeks?.[0] === value &&
      Number.isInteger(Number(ageWeeks[1])) &&
      Number(ageWeeks[1]) >= 0
    )
      return { token: "AGEINDAYS", offset: Number(ageWeeks[1]), unit: "weeks" };
    const ageMonths = /^\$\{AGEINMONTHS\}\+(\d+(?:e[+]?\d+)?)$/.exec(value);
    if (
      ageMonths?.[0] === value &&
      Number.isInteger(Number(ageMonths[1])) &&
      Number(ageMonths[1]) >= 0
    )
      return { token: "AGEINDAYS", offset: Number(ageMonths[1]), unit: "months" };
    const dueWeeks = /^\$\{DUEINWEEKS\}\+(\d+(?:e[+]?\d+)?)$/.exec(value);
    if (
      dueWeeks?.[0] === value &&
      Number.isInteger(Number(dueWeeks[1])) &&
      Number(dueWeeks[1]) >= 0
    )
      return { token: "DUEINDAYS", offset: Number(dueWeeks[1]), unit: "weeks" };
    const dueMonths = /^\$\{DUEINMONTHS\}\+(\d+(?:e[+]?\d+)?)$/.exec(value);
    if (
      dueMonths?.[0] === value &&
      Number.isInteger(Number(dueMonths[1])) &&
      Number(dueMonths[1]) >= 0
    )
      return { token: "DUEINDAYS", offset: Number(dueMonths[1]), unit: "months" };
    const relative = /^\$\{(PREVIOUS|NEXT)\.(DAYS|WEEKS|MONTHS)\}\+(\d+(?:e[+]?\d+)?)$/.exec(value);
    if (relative?.[0] === value) {
      const count = Number(relative[3]);
      if (!Number.isInteger(count) || count < 1) return invalid("filters", "Unknown token.");
      const direction = relative[1] === "PREVIOUS" ? "previous" : "next";
      const unit = relative[2] === "DAYS" ? "days" : relative[2] === "WEEKS" ? "weeks" : "months";
      return { token: "RELATIVE", direction, count, unit };
    }
    const period = /^\$\{PERIOD\.([^{}]+)\}$/.exec(value);
    if (period && criteriaPeriods.has(period[1] as CriteriaPeriod))
      return { token: "PERIOD", name: period[1] as CriteriaPeriod };
    if (
      value.startsWith(`\${PERIOD.`) ||
      value.startsWith(`\${DUEINDAYS}`) ||
      value.startsWith(`\${AGEINWEEKS}`) ||
      value.startsWith(`\${AGEINMONTHS}`) ||
      value.startsWith(`\${DUEINWEEKS}`) ||
      value.startsWith(`\${DUEINMONTHS}`) ||
      value.startsWith(`\${PREVIOUS.`) ||
      value.startsWith(`\${NEXT.`)
    )
      return invalid("filters", "Unknown token.");
    if (
      /^\$\{[^{}]+\}$/.test(value) &&
      !value.startsWith(`\${CATEGORY.`) &&
      value !== `\${AGEINDAYS}` &&
      value !== `\${CURRENTUSER}`
    )
      return invalid("filters", "Unknown token.");
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_CRITERIA_GROUP_SIZE)
      invalid("filters", "Send at most 500 criteria values.");
    return value.map((entry) => readFieldValue(entry, "filters"));
  }
  if (
    typeof value === "object" &&
    value !== null &&
    Object.keys(value).length === 1 &&
    "name" in value &&
    value.name === `\${CURRENTUSER}`
  )
    return { token: "CURRENTUSER" };
  return readFieldValue(value, "filters");
}
function comparator(value: unknown): Comparator {
  if (
    value === "equal" ||
    value === "contains" ||
    value === "not_contains" ||
    value === "less_equal" ||
    value === "not_equal" ||
    value === "starts_with" ||
    value === "ends_with" ||
    value === "is_empty" ||
    value === "is_not_empty" ||
    value === "less_than" ||
    value === "greater_than" ||
    value === "greater_equal" ||
    value === "between" ||
    value === "not_between"
  )
    return value;
  return invalid("filters", "Unknown comparator.");
}
const wireGroupOperator = (operator: "and" | "or"): "AND" | "OR" =>
  operator === "and" ? "AND" : "OR";
export function encodeCriteria(criteria: Criteria): WireCriteria {
  if ("group" in criteria)
    return {
      group_operator: wireGroupOperator(criteria.groupOperator),
      group: criteria.group.map(encodeCriteria),
    };
  return {
    field: { api_name: criteria.field },
    comparator: comparator(criteria.comparator),
    value: encodeCriteriaValue(criteria.value),
  };
}
// Match the existing 500-item bulk operation limit.
export const MAX_CRITERIA_GROUP_SIZE = 500;
// Allow many full groups while bounding work across the entire tree.
export const MAX_CRITERIA_NODES = 10_000;
export function decodeCriteria(value: unknown, depth = 0): Criteria {
  return decodeCriteriaNode(value, depth, { remaining: MAX_CRITERIA_NODES });
}
function decodeCriteriaNode(
  value: unknown,
  depth: number,
  budget: { remaining: number },
): Criteria {
  if (budget.remaining-- <= 0) invalid("filters", "Send at most 10000 criteria nodes.");
  if (depth > 32) invalid("filters", "Criteria are too deeply nested.");
  const criteria = object(value, "filters");
  if ("group" in criteria) {
    const operator = criteria.group_operator;
    if (!Array.isArray(criteria.group) || (operator !== "AND" && operator !== "OR"))
      invalid("filters");
    if (criteria.group.length > MAX_CRITERIA_GROUP_SIZE)
      invalid("filters", "Send at most 500 criteria per group.");
    return {
      groupOperator: operator === "AND" ? "and" : "or",
      group: criteria.group.map((child) => decodeCriteriaNode(child, depth + 1, budget)),
    };
  }
  const field = object(criteria.field, "filters");
  if (typeof field.api_name !== "string") invalid("filters");
  return {
    field: field.api_name,
    comparator: comparator(criteria.comparator),
    value: decodeCriteriaValue(criteria.value),
  };
}
export function encodeViewSummary(view: ListViewSummary): WireViewSummary {
  const { details } = view;
  return {
    id: view.id,
    name: view.name,
    system_defined: view.systemDefined,
    default: view.isDefault,
    ...(view.category ? { category: view.category } : {}),
    ...(view.editable === undefined ? {} : { editable: view.editable }),
    ...(view.criteriaHidden ? { criteria_hidden: true as const } : {}),
    ...(details
      ? {
          access_type: details.sharing.access,
          shared_to: [
            ...details.sharing.userIds.map((id) => ({ type: "users" as const, id })),
            ...details.sharing.roleIds.map((id) => ({ type: "roles" as const, id })),
          ],
          created_by: { id: details.createdBy },
          created_time: details.createdTime,
          modified_by: { id: details.modifiedBy },
          modified_time: details.modifiedTime,
          locked: details.locked,
        }
      : {}),
    ...(view.favorite === undefined ? {} : { favorite: view.favorite }),
    ...(view.userDefault === undefined ? {} : { user_default: view.userDefault }),
    ...(view.lastUsedAt === undefined ? {} : { last_accessed_time: view.lastUsedAt }),
    ...(view.savedFilters === undefined ? {} : { saved_filters: view.savedFilters }),
    ...(view.tab === undefined ? {} : { tab: view.tab, tab_time: view.tabAt ?? null }),
    ...(view.userSort === undefined ? {} : { user_sort: view.userSort }),
    ...(view.asDropdown === undefined ? {} : { tabs_as_dropdown: view.asDropdown }),
    ...(view.settings === undefined ? {} : { list_settings: encodeListSettings(view.settings) }),
    ...(view.readyLock ? { ready_lock: view.readyLock } : {}),
  };
}
export function decodeViewSummary(view: WireViewSummary): ListViewSummary {
  const shared = (type: "users" | "roles") =>
    (view.shared_to ?? []).filter((item) => item.type === type).map((item) => item.id);
  return {
    id: view.id,
    name: view.name,
    systemDefined: view.system_defined,
    isDefault: view.default,
    ...(view.category ? { category: view.category } : {}),
    ...(view.editable === undefined ? {} : { editable: view.editable }),
    ...(view.criteria_hidden ? { criteriaHidden: true as const } : {}),
    ...(view.access_type
      ? {
          details: {
            sharing: {
              access: view.access_type,
              userIds: shared("users"),
              roleIds: shared("roles"),
            },
            createdBy: view.created_by?.id ?? "",
            createdTime: view.created_time ?? "",
            modifiedBy: view.modified_by?.id ?? "",
            modifiedTime: view.modified_time ?? "",
            locked: view.locked ?? false,
          },
        }
      : {}),
    ...(view.favorite === undefined ? {} : { favorite: view.favorite }),
    ...(view.user_default === undefined ? {} : { userDefault: view.user_default }),
    ...(view.last_accessed_time === undefined ? {} : { lastUsedAt: view.last_accessed_time }),
    ...(view.saved_filters === undefined ? {} : { savedFilters: view.saved_filters }),
    ...(view.tab === undefined ? {} : { tab: view.tab, tabAt: view.tab_time ?? null }),
    ...(view.user_sort === undefined ? {} : { userSort: view.user_sort }),
    ...(view.tabs_as_dropdown === undefined ? {} : { asDropdown: view.tabs_as_dropdown }),
    ...(view.list_settings === undefined ? {} : { settings: readListSettings(view.list_settings) }),
    ...(view.ready_lock ? { readyLock: view.ready_lock } : {}),
  };
}
export function encodeViewInput(view: CustomViewInput): Record<string, unknown> {
  return {
    name: view.name,
    fields: view.columns.map((api_name) => ({ api_name })),
    // An omitted key keeps the stored criteria.
    ...(view.criteria === undefined
      ? {}
      : { criteria: view.criteria ? encodeCriteria(view.criteria) : null }),
    ...(view.relatedModules ? { related_modules: encodeRelatedModules(view.relatedModules) } : {}),
    sort_by: view.sort?.field ?? null,
    sort_order: view.sort?.order ?? null,
    access_type: view.sharing.access,
    shared_to: [
      ...view.sharing.userIds.map((id) => ({ type: "users", id })),
      ...view.sharing.roleIds.map((id) => ({ type: "roles", id })),
    ],
    ...(view.locked === undefined ? {} : { locked: view.locked }),
  };
}
export function decodeViewInput(value: unknown): CustomViewInput {
  const view = onlyKeys(object(value, "custom_views"), [
    ...["name", "fields", "criteria", "related_modules"],
    ...["sort_by", "sort_order", "access_type", "shared_to", "locked"],
  ]);
  if (typeof view.name !== "string") invalid("name", "Enter a name.");
  if (!Array.isArray(view.fields)) invalid("columns", "Choose at least one column.");
  const columns = view.fields.map((field) => {
    const name = object(field, "columns").api_name;
    return typeof name === "string" ? name : invalid("columns", "Choose known field API names.");
  });
  const direction = view.sort_order ?? "asc";
  const order: "asc" | "desc" =
    direction === "asc" || direction === "desc"
      ? direction
      : invalid("sort", "Unknown sort field or order.");
  const sort: CustomViewInput["sort"] =
    view.sort_by === null || view.sort_by === undefined
      ? null
      : typeof view.sort_by === "string"
        ? { field: view.sort_by, order }
        : invalid("sort", "Unknown sort field or order.");
  const access = view.access_type ?? "only_me";
  if (!(VIEW_ACCESS as readonly unknown[]).includes(access))
    invalid("sharing", "Choose who can see this view.");
  const shared = view.shared_to ?? [];
  if (!Array.isArray(shared)) invalid("sharing");
  const targets = shared.map((item) => {
    const { type, id } = object(item, "sharing");
    return (type === "users" || type === "roles") && typeof id === "string"
      ? { type, id }
      : invalid("sharing");
  });
  if (view.locked !== undefined && typeof view.locked !== "boolean") invalid("locked");
  const ids = (type: string) => targets.filter((item) => item.type === type).map(({ id }) => id);
  return {
    name: view.name,
    columns,
    ...(view.criteria === undefined
      ? {}
      : { criteria: view.criteria === null ? null : decodeCriteria(view.criteria) }),
    ...(view.related_modules === undefined
      ? {}
      : { relatedModules: decodeRelatedModules(view.related_modules) }),
    sort,
    sharing: { access: access as ViewAccess, userIds: ids("users"), roleIds: ids("roles") },
    ...(view.locked === undefined ? {} : { locked: view.locked }),
  };
}
export function encodeView(view: ListView): WireView {
  return {
    ...encodeViewSummary(view),
    fields: view.columns.map((api_name) => ({ api_name })),
    criteria: view.criteria ? encodeCriteria(view.criteria) : null,
    ...(view.relatedModules ? { related_modules: encodeRelatedModules(view.relatedModules) } : {}),
    sort_by: view.sort?.field ?? null,
    sort_order: view.sort?.order ?? null,
  };
}
export function decodeView(view: WireView): ListView {
  return {
    ...decodeViewSummary(view),
    columns: view.fields.map((field) => field.api_name),
    criteria: view.criteria ? decodeCriteria(view.criteria) : null,
    ...(view.related_modules ? { relatedModules: decodeRelatedModules(view.related_modules) } : {}),
    sort:
      view.sort_by === null || view.sort_order === null
        ? null
        : { field: view.sort_by, order: view.sort_order },
  };
}
export function encodeInfo(
  page: Pick<ListResult, "page" | "perPage" | "moreRecords" | "sort">,
  count: number,
): WireInfo {
  return {
    per_page: page.perPage,
    count,
    page: page.page,
    sort_by: page.sort.field,
    sort_order: page.sort.order,
    more_records: page.moreRecords,
  };
}
export function decodeList(
  data: readonly WireRecord[],
  info: WireInfo,
  metadata: ModuleMetadata,
): ListResult {
  return {
    records: data.map((row) => decodeRecord(row, metadata)),
    page: info.page,
    perPage: info.per_page,
    moreRecords: info.more_records,
    sort: { field: info.sort_by, order: info.sort_order },
  };
}

export function encodeWriteResult(
  ids: readonly string[],
  message: string,
): import("./types").WireWriteResult {
  return {
    data: ids.map((id) => ({ code: "SUCCESS", details: { id }, message, status: "success" })),
  };
}

export function encodeRecordWriteResult(
  record: RecordData,
  metadata: ModuleMetadata,
  members: readonly WireMember[],
  message: string,
): import("./types").WireWriteResult {
  const row = encodeRecord(record, metadata, members);
  const result = encodeWriteResult([record.id], message);
  const entry = result.data[0];
  if (!entry) throw new Error("Missing write result.");
  for (const name of ["Modified_Time", "Modified_By", "Created_Time", "Created_By"]) {
    const value = row[name];
    if (value !== undefined) entry.details[name] = value;
  }
  return result;
}

export function encodeCurrency(currency: CurrencyDefinition): WireCurrency {
  return {
    symbol: currency.symbol,
    iso_code: currency.isoCode,
    name: currency.name,
    prefix_symbol: currency.prefixSymbol,
  };
}

export function decodeCurrency(value: unknown): CurrencyDefinition {
  const currency = object(value, "currencies");
  const keys = ["symbol", "iso_code", "name", "prefix_symbol"];
  onlyKeys(currency, keys);
  if (typeof currency.iso_code !== "string" || !/^[A-Z]{3}$/.test(currency.iso_code))
    invalid("iso_code");
  if (typeof currency.symbol !== "string" || !currency.symbol.trim()) invalid("symbol");
  if (typeof currency.name !== "string" || !currency.name.trim()) invalid("name");
  if (typeof currency.prefix_symbol !== "boolean") invalid("prefix_symbol");
  return {
    isoCode: currency.iso_code,
    symbol: currency.symbol,
    name: currency.name,
    prefixSymbol: currency.prefix_symbol,
  };
}

/** Interim additive activity wire fields, pending observed request evidence. */
export function decodeActivityFilter(
  value: unknown,
): import("@crm/core/records").ActivityFilterValue {
  validateActivityFilter(value);
  return structuredClone(value);
}
export const encodeActivityFilter = decodeActivityFilter;
export function encodeActivitySummaries(value: NonNullable<ListResult["activitySummaries"]>) {
  return Object.fromEntries(
    Object.entries(value).map(([id, summary]) => [
      id,
      {
        kind: summary.kind,
        activity_id: summary.activityId,
        date: summary.date,
      },
    ]),
  );
}
export function decodeActivitySummaries(
  value: import("./types").WireActivitySummaries,
): NonNullable<ListResult["activitySummaries"]> {
  return Object.fromEntries(
    Object.entries(value).map(([id, summary]) => [
      id,
      {
        kind: summary.kind,
        activityId: summary.activity_id,
        date: summary.date,
      },
    ]),
  );
}

export function decodeCampaignFilter(
  value: unknown,
): import("@crm/core/records").CampaignFilterValue {
  const wire = object(value, "campaignFilter");
  if (Object.keys(wire).some((key) => !["campaign_ids", "member_statuses"].includes(key)))
    invalid("campaignFilter");
  const filter = {
    campaignIds: wire.campaign_ids,
    ...(wire.member_statuses === undefined ? {} : { memberStatuses: wire.member_statuses }),
  };
  validateCampaignFilter(filter);
  return filter;
}
export function encodeCampaignFilter(value: import("@crm/core/records").CampaignFilterValue) {
  validateCampaignFilter(value);
  return {
    campaign_ids: [...value.campaignIds],
    ...(value.memberStatuses === undefined ? {} : { member_statuses: [...value.memberStatuses] }),
  };
}

const systemFilterNames = {
  locked: "locked",
  record_action: "recordAction",
  related_records_action: "relatedRecordsAction",
  touched: "touched",
  untouched: "untouched",
  latest_email: "latestEmail",
  cadences: "cadences",
} as const;
/** Parts of a system filter; a name that is not in here is refused. */
const systemFilterParts = {
  locked: "locked",
  action: "action",
  module: "module",
  actor_ids: "actorIds",
  period: "period",
  status: "status",
  standing: "standing",
  cadence_ids: "cadenceIds",
} as const;
export function decodeSystemFilters(
  value: unknown,
): import("@crm/core/records").SystemFiltersValue {
  const body = object(value, "systemFilters.filters");
  const decoded: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(body)) {
    if (!Object.hasOwn(systemFilterNames, key)) invalid(`systemFilters.${key}`);
    const name = systemFilterNames[key as keyof typeof systemFilterNames];
    const entry = object(item, `systemFilters.${name}`);
    const result: Record<string, unknown> = {};
    for (const [field, content] of Object.entries(entry)) {
      if (!Object.hasOwn(systemFilterParts, field)) invalid(`systemFilters.${name}`);
      result[systemFilterParts[field as keyof typeof systemFilterParts]] = content;
    }
    decoded[name] = result;
  }
  validateSystemFilters(decoded);
  return decoded;
}
export function encodeSystemFilters(
  value: import("@crm/core/records").SystemFiltersValue,
): import("./types").WireSystemFilters {
  validateSystemFilters(value);
  return Object.fromEntries(
    Object.entries(systemFilterNames).flatMap(([wire, domain]) => {
      const entry = value[domain];
      return entry === undefined
        ? []
        : [
            [
              wire,
              Object.fromEntries(
                Object.entries(systemFilterParts).flatMap(([part, name]) =>
                  Object.hasOwn(entry, name)
                    ? [[part, (entry as Record<string, unknown>)[name]]]
                    : [],
                ),
              ),
            ],
          ];
    }),
  ) as import("./types").WireSystemFilters;
}

export function decodeRelatedModules(
  value: unknown,
): import("@crm/core/records").RelatedModuleFilter[] {
  if (!Array.isArray(value)) invalid("relatedModules");
  const rows = value as unknown[];
  if (rows.length > MAX_RELATED_MODULE_FILTERS)
    invalid("relatedModules", "Send at most 3 related-module conditions.");
  const decoded = rows.map((row): import("@crm/core/records").RelatedModuleFilter => {
    const wire = object(row, "relatedModules");
    if (Object.keys(wire).some((key) => !["module", "presence", "criteria"].includes(key)))
      invalid("relatedModules");
    const criteria = wire.criteria === undefined ? [] : wire.criteria;
    if (!Array.isArray(criteria)) invalid("relatedModules");
    if ((criteria as unknown[]).length > MAX_RELATED_MODULE_CRITERIA)
      invalid("relatedModules", "Send at most 5 criteria per related-module condition.");
    return {
      module: wire.module as import("@crm/core/records").RelatedFilterModule,
      presence: wire.presence as "with" | "without",
      criteria: (criteria as unknown[]).map(
        (item) => decodeCriteria(item) as import("@crm/core/records").FieldCriterion,
      ),
    };
  });
  validateRelatedModules(decoded);
  return decoded;
}
export function encodeRelatedModules(
  value: readonly import("@crm/core/records").RelatedModuleFilter[],
): import("./types").WireRelatedModule[] {
  validateRelatedModules(value);
  return value.map((row) => ({
    module: row.module,
    presence: row.presence,
    criteria: row.criteria.map(encodeCriteria),
  }));
}
