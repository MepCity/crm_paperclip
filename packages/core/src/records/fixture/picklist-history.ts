import { createHash } from "node:crypto";
import type { StoredCustomization } from "../../customization/memory";
import { type FieldDefinition, type FieldValue, isCalculated, type RecordData } from "../contract";
import { CURRENCY_FIELD, EXCHANGE_RATE_FIELD } from "../currencies";
import { baselineFieldId } from "../metadata";
import {
  HISTORY_DAYS,
  HISTORY_HOURS,
  HISTORY_MOVED_TO,
  HISTORY_PARENT,
  STAGE_HISTORY_COLUMNS,
} from "../picklist-history";
import { type Dependencies, definitionText, dependenciesOf } from "../rollup";
import { sameValue } from "../same-value";
import type { FixtureModuleStore } from "./hooks";
import { linkedTo } from "./list-query";
import type { FixtureModuleBundle } from "./registry";
import { pointsAt } from "./rollups";

type Definition = NonNullable<FieldDefinition["historyTracking"]> & {
  apiName: string;
  parent: string;
  fieldId: string;
  retired: boolean;
};

const definitions = new WeakMap<
  ReadonlyMap<string, StoredCustomization>,
  ReadonlyMap<string, Definition>
>();

export function historyDefinitions(customization: ReadonlyMap<string, StoredCustomization>) {
  const cached = definitions.get(customization);
  if (cached) return cached;
  const found = new Map<string, Definition>();
  for (const [parent, { snapshot }] of customization) {
    const fields = new Map(snapshot.fields.map((field) => [field.id, field]));
    for (const fieldId of new Set([...fields.keys(), ...Object.keys(snapshot.fieldPatches)])) {
      const field = fields.get(fieldId);
      const setting = snapshot.fieldPatches[fieldId]?.historyTracking ?? field?.historyTracking;
      if (setting?.apiName && setting.apiName !== "DealHistory")
        found.set(setting.apiName, {
          ...setting,
          apiName: setting.apiName,
          parent,
          fieldId,
          retired: field?.lifecycle === "retired",
        });
    }
  }
  definitions.set(customization, found);
  return found;
}

const systemFields = [
  [HISTORY_PARENT, "Parent Record", "lookup"],
  [HISTORY_DAYS, "Duration (Days)", "integer"],
  [HISTORY_HOURS, "Duration (Hours)", "double"],
  [HISTORY_MOVED_TO, "Moved To", "picklist"],
  ["Modified_By", "Modified By", "ownerlookup"],
  ["Modified_Time", "Modified Time", "datetime"],
  ["Last_Activity_Time", "Last Activity Time", "datetime"],
  ["id", "Record Id", "bigint"],
] as const;

export const STAGE_HISTORY_DAYS = "Stage_Duration_Calendar_Days";
const STAGE_COLUMNS: readonly string[] = STAGE_HISTORY_COLUMNS;
const reserved = new Set<string>(systemFields.map(([name]) => name));
const bundles = new WeakMap<
  Definition,
  WeakMap<readonly FieldDefinition[], ReturnType<typeof buildHistoryBundle>>
>();
export function historyBundle(definition: Definition, parentFields: readonly FieldDefinition[]) {
  let byFields = bundles.get(definition);
  if (!byFields) {
    byFields = new WeakMap();
    bundles.set(definition, byFields);
  }
  const cached = byFields.get(parentFields);
  if (cached) return cached;
  const built = buildHistoryBundle(definition, parentFields);
  byFields.set(parentFields, built);
  return built;
}
const views = { view: true, create: false, edit: false, quickCreate: false };
const column = (
  apiName: string,
  label: string,
  dataType: FieldDefinition["dataType"],
): FieldDefinition => ({
  apiName,
  label,
  dataType,
  readOnly: true,
  required: false,
  unique: false,
  massUpdate: false,
  views,
});

function buildHistoryBundle(definition: Definition, parentFields: readonly FieldDefinition[]) {
  const byId = new Map(
    parentFields.map((field) => [
      "id" in field ? String(field.id) : baselineFieldId(field.apiName),
      field,
    ]),
  );
  const tracked = byId.get(definition.fieldId);
  const value = tracked?.apiName ?? "Value";
  const stage = definition.apiName === "DealHistory";
  const prefix = "History_Field_";
  const snapshotName = (name: string) =>
    reserved.has(name) || name.startsWith(prefix) || (stage && name === "Potential_Name")
      ? `${prefix}${name}`
      : name;
  const valueName = snapshotName(value);
  const followed = definition.fields.flatMap((id) => {
    const field = byId.get(id);
    return !field ||
      field.encrypted ||
      (stage && STAGE_COLUMNS.includes(field.apiName)) ||
      field.apiName === CURRENCY_FIELD ||
      field.apiName === EXCHANGE_RATE_FIELD
      ? []
      : [{ field, name: snapshotName(field.apiName), id }];
  });
  const currency = parentFields.filter(
    ({ apiName }) => apiName === CURRENCY_FIELD || apiName === EXCHANGE_RATE_FIELD,
  );
  const readOnlyField = (
    {
      apiName,
      label,
      dataType,
      picklist,
      lookup,
      maxLength,
      custom,
      decimalPlaces,
      percent,
      globalSet,
      acceptsJsonArray,
      subform,
      upload,
      alphabetical,
    }: FieldDefinition,
    name = apiName,
  ) => ({
    ...column(name, label, dataType),
    picklist,
    lookup,
    maxLength,
    custom,
    decimalPlaces,
    percent,
    globalSet,
    acceptsJsonArray,
    subform,
    upload,
    alphabetical,
  });
  const fields = [
    ...systemFields.map(([name, label, type]) => ({
      ...column(name, label, type),
      ...(name === HISTORY_PARENT ? { lookup: { module: definition.parent } } : {}),
      ...(name === HISTORY_MOVED_TO
        ? { picklist: tracked?.picklist, globalSet: tracked?.globalSet }
        : {}),
      ...(name === HISTORY_HOURS ? { decimalPlaces: 2 } : {}),
    })),
    tracked ? readOnlyField(tracked, valueName) : column(valueName, valueName, "picklist"),
    ...followed.map(({ field, name }) => readOnlyField(field, name)),
    ...currency.map((field) => readOnlyField(field)),
  ];
  const columns = [
    valueName,
    HISTORY_DAYS,
    HISTORY_HOURS,
    HISTORY_MOVED_TO,
    "Modified_By",
    "Modified_Time",
    ...followed.map(({ name }) => name),
  ];
  const names = fields.map(({ apiName }) => apiName);
  const sources = new Map<string, readonly string[]>(
    followed.map(({ field: { apiName }, name }) => [name, [apiName]]),
  );
  sources.set(valueName, [value]);
  sources.set(HISTORY_MOVED_TO, [value]);
  sources.set(HISTORY_DAYS, [value]);
  sources.set(HISTORY_HOURS, [value]);
  return {
    ...definition,
    value,
    valueName,
    followed,
    currency,
    sources,
    bundle: {
      readOnly: true,
      childModule: true,
      metadata: {
        apiName: definition.apiName,
        singularLabel: definition.label,
        pluralLabel: definition.label,
        fields,
        layout: [{ label: definition.label, columnCount: 1, fields: names, columns: [names] }],
        businessCardFields: [],
        picklistHistory: {
          parent: definition.parent,
          parentField: HISTORY_PARENT,
          valueField: valueName,
          columns,
        },
      },
      views: [
        {
          id: "all-picklist-history",
          name: definition.label,
          isDefault: true,
          systemDefined: true,
          columns,
          criteria: null,
          sort: { field: "Modified_Time", order: "desc" },
        },
      ],
      displayNameField: valueName,
      generateSeed: () => [],
      fullName: (fields) => String(fields[valueName] ?? ""),
      managedFields: new Set(names),
      searchFields: [],
      initialNextId: 1n,
      createDefaults: () => ({}),
      orderRows: (rows) => {
        rows.reverse();
      },
    } satisfies FixtureModuleBundle,
  };
}

export type PicklistHistory = ReturnType<typeof historyBundle>;

/** By column: what a calculated value was worked out with when the row was written. */
const WORKED_OUT = "$workedOut";
type FieldsOf = (module: string) => readonly FieldDefinition[] | undefined;

type Followed = Pick<PicklistHistory, "followed" | "parent">;
interface WorkedOut {
  /** By column with a calculated value: the present definition, in short. */
  definitions: Readonly<Record<string, string>>;
  /** By column: what its values are made of. */
  madeOf: ReadonlyMap<string, Dependencies>;
}
const workedOut = new WeakMap<
  Followed["followed"],
  { basis: readonly (readonly [string, unknown])[]; found: WorkedOut }
>();
/** How the columns of a history come about: worked out once for as long as no definition changes. */
export function workedOutOf({ followed, parent }: Followed, fieldsOf: FieldsOf): WorkedOut {
  const known = workedOut.get(followed);
  if (known?.basis.every(([module, fields]) => fieldsOf(module) === fields)) return known.found;
  const basis = new Map<string, unknown>();
  const noted: FieldsOf = (module) => {
    const fields = fieldsOf(module);
    basis.set(module, fields);
    return fields;
  };
  const found = {
    definitions: Object.fromEntries(
      followed
        .filter(({ field }) => isCalculated(field))
        .map(({ field: { apiName }, name }) => [
          name,
          createHash("sha256")
            .update(definitionText(apiName, parent, noted))
            .digest("hex"),
        ]),
    ),
    madeOf: new Map(
      followed.map(({ field: { apiName }, name }) => [
        name,
        dependenciesOf(apiName, parent, noted),
      ]),
    ),
  };
  workedOut.set(followed, { basis: [...basis], found });
  return found;
}

/** What a new row keeps of the chosen fields, with how the calculated ones came about. */
export function followedValues(
  history: Followed,
  record: RecordData,
  fieldsOf: FieldsOf,
): RecordData["fields"] {
  const { definitions: now } = workedOutOf(history, fieldsOf);
  return {
    ...Object.fromEntries(
      history.followed.map(({ field, name }) => [name, record.fields[field.apiName] ?? null]),
    ),
    ...(Object.keys(now).length ? { [WORKED_OUT]: now } : {}),
  };
}

export const withoutDefinitions = (record: RecordData): RecordData =>
  Object.hasOwn(record.fields, WORKED_OUT)
    ? {
        ...record,
        fields: Object.fromEntries(
          Object.entries(record.fields).filter(([name]) => name !== WORKED_OUT),
        ),
      }
    : record;

/**
 * The row without the values of another definition than the present one, or of one that nobody
 * wrote down: what went into them cannot be told any more. The other values of the row stay.
 */
export function withoutOutdated(
  record: RecordData,
  definitions: readonly (readonly [column: string, definition: string])[],
): RecordData {
  const { fields } = record;
  const kept = fields[WORKED_OUT] as Readonly<Record<string, string>> | undefined;
  let known: Record<string, FieldValue> | undefined;
  for (const [name, definition] of definitions)
    if (fields[name] != null && kept?.[name] !== definition) {
      known ??= { ...fields };
      known[name] = null;
    }
  return known ? { ...record, fields: known } : record;
}

const stageDetails = new WeakMap<
  readonly FieldDefinition[],
  ReturnType<typeof buildStageDetails>
>();
export function stageHistoryDetails(parentFields: readonly FieldDefinition[]) {
  const known = stageDetails.get(parentFields);
  if (known) return known;
  const built = buildStageDetails(parentFields);
  stageDetails.set(parentFields, built);
  return built;
}

function buildStageDetails(parentFields: readonly FieldDefinition[]) {
  const tracking = parentFields.find(({ apiName }) => apiName === "Stage")?.historyTracking;
  const options = historyBundle(
    {
      fields: [],
      label: "Stage History",
      enabled: true,
      ...tracking,
      apiName: "DealHistory",
      parent: "Deals",
      fieldId: baselineFieldId("Stage"),
      retired: false,
    },
    parentFields,
  );
  const known = new Set(parentFields.map(({ apiName }) => apiName));
  return {
    ...options,
    value: "Stage",
    /** The fixed columns follow the fields of the deal just like the chosen ones. */
    sources: new Map([
      ...options.sources,
      ...STAGE_COLUMNS.filter((name) => known.has(name)).map((name) => [name, [name]] as const),
      ...["Stage", "Stage_Duration_Calendar_Days", "Moved_To__s"].map(
        (name) => [name, ["Stage"]] as const,
      ),
    ]),
    columns: [...STAGE_COLUMNS, ...options.followed.map(({ name }) => name)],
    parentField: "Potential_Name",
    valueField: "Stage",
  };
}

export function stageHistoryBundle(
  bundle: FixtureModuleBundle,
  details: ReturnType<typeof stageHistoryDetails>,
): FixtureModuleBundle {
  const extra = new Set(details.followed.map(({ name }) => name));
  const fields = [
    ...bundle.metadata.fields.map((field) =>
      field.picklist
        ? {
            ...field,
            picklist:
              details.bundle.metadata.fields.find(({ apiName }) => apiName === HISTORY_MOVED_TO)
                ?.picklist ?? field.picklist,
          }
        : field,
    ),
    ...details.bundle.metadata.fields.filter(({ apiName }) => extra.has(apiName)),
  ];
  const fieldNames = fields.map(({ apiName }) => apiName);
  return {
    ...bundle,
    views: bundle.views.map((view) => ({ ...view, columns: [...view.columns, ...extra] })),
    metadata: {
      ...bundle.metadata,
      singularLabel: details.label,
      pluralLabel: details.label,
      fields,
      layout: [{ label: details.label, columnCount: 1, columns: [fieldNames], fields: fieldNames }],
      picklistHistory: {
        parent: details.parent,
        parentField: details.parentField,
        valueField: details.valueField,
        columns: details.columns,
      },
    },
  };
}

export function picklistHistoryRows(
  store: FixtureModuleStore,
  field: string,
  parent: string,
  id: string,
): RecordData[] {
  return linkedTo(store.records, field, id).filter((row) =>
    pointsAt(row.fields[field], parent, id),
  );
}

/** An imported set can arrive in any order; the latest open interval is the one that ends. */
export function latestOpenHistory(
  rows: readonly RecordData[],
  days: string,
): RecordData | undefined {
  let latest: RecordData | undefined;
  for (const row of rows) {
    if (row.fields[days] != null || row.fields[HISTORY_HOURS] != null) continue;
    if (!latest || String(row.fields.Modified_Time) >= String(latest.fields.Modified_Time))
      latest = row;
  }
  return latest;
}

export function historyHours(previous: RecordData, current: RecordData): number | null {
  const elapsed =
    Date.parse(String(current.fields.Modified_Time)) -
    Date.parse(String(previous.fields.Modified_Time));
  return Number.isFinite(elapsed) ? Math.max(0, elapsed) / 3_600_000 : null;
}

export function appendPicklistHistory(
  history: PicklistHistory,
  store: () => FixtureModuleStore,
  record: RecordData,
  before: RecordData | undefined,
  importedParent: boolean,
  read: () => RecordData,
  fieldsOf: FieldsOf,
) {
  const picked = (row: RecordData) => {
    const value = row.fields[history.value];
    return value === "" || value === "-None-" ? null : (value ?? null);
  };
  const value = picked(record);
  if (before ? sameValue(picked(before), value) : value === null) return;
  const target = store();
  const previous = latestOpenHistory(
    picklistHistoryRows(target, HISTORY_PARENT, history.parent, record.id),
    HISTORY_DAYS,
  );
  if (previous) {
    const hours = historyHours(previous, record);
    target.records.set(previous.id, {
      ...previous,
      fields: {
        ...previous.fields,
        [HISTORY_MOVED_TO]: value,
        [HISTORY_DAYS]: hours === null ? null : Math.floor(hours / 24),
        [HISTORY_HOURS]: hours,
      },
    });
  }
  const id = String(target.nextId++);
  const snapshot = history.followed.length ? read() : record;
  target.records.set(id, {
    id,
    fields: {
      ...followedValues(history, snapshot, fieldsOf),
      ...Object.fromEntries(
        history.currency.map(({ apiName }) => [apiName, record.fields[apiName] ?? null]),
      ),
      id,
      [HISTORY_PARENT]: { module: history.parent, id: record.id },
      [history.valueName]: value,
      [HISTORY_DAYS]: null,
      [HISTORY_HOURS]: null,
      [HISTORY_MOVED_TO]: null,
      Modified_By: record.fields.Modified_By ?? null,
      Modified_Time: record.fields.Modified_Time ?? null,
      Last_Activity_Time: record.fields.Last_Activity_Time ?? null,
      ...(importedParent && !before ? { $historySeed: true } : {}),
    },
  });
}
