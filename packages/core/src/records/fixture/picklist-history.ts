import type { StoredCustomization } from "../../customization/memory";
import type { FieldDefinition, RecordData } from "../contract";
import { CURRENCY_FIELD, EXCHANGE_RATE_FIELD } from "../currencies";
import { baselineFieldId } from "../metadata";
import {
  HISTORY_DAYS,
  HISTORY_HOURS,
  HISTORY_MOVED_TO,
  HISTORY_PARENT,
  STAGE_HISTORY_COLUMNS,
} from "../picklist-history";
import { gatheredFrom } from "../rollup";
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
  const sources = new Map(followed.map(({ field, name }) => [name, field.apiName]));
  const gathered = gatheredFrom(parentFields, definition.parent);
  const modules = new Map(
    followed.flatMap(({ field, name }) => {
      const from = gathered.get(field.apiName);
      return from ? [[name, from] as const] : [];
    }),
  );
  sources.set(valueName, value);
  sources.set(HISTORY_MOVED_TO, value);
  sources.set(HISTORY_DAYS, value);
  sources.set(HISTORY_HOURS, value);
  return {
    ...definition,
    value,
    valueName,
    followed,
    currency,
    sources,
    /** The columns that hold what records of other modules came to, with those modules. */
    gathered: modules,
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
  return {
    ...options,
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
  const snapshot = history.followed.length ? read().fields : record.fields;
  target.records.set(id, {
    id,
    fields: {
      ...Object.fromEntries(
        history.followed.map(({ field, name }) => [name, snapshot[field.apiName] ?? null]),
      ),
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
