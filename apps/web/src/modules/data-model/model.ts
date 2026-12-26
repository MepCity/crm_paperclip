import type { FieldDefinition } from "@crm/core/records";
import {
  isPicklistHistoryModule,
  isSubform,
  lookupTargetModules,
  subformColumns,
} from "@crm/core/records";
import { isMadeModule } from "@crm/core/records/made-modules";
import { RECORD_LINK_RELATIONS } from "@crm/core/records/record-links";
import { listModule } from "@/modules/canvas/list-modules";
import { isAllowedSettingsModule, typeLabel } from "@/modules/settings-modules/fields-model";

/**
 * The data model as entities and connections. It is worked out from the stored definitions each
 * time the page opens; nothing of it is stored.
 */
export const ENTITY_KINDS = [
  "system",
  "made",
  "subform",
  "linking",
  "history",
  "attached",
] as const;
export type EntityKind = (typeof ENTITY_KINDS)[number];
export const CONNECTION_KINDS = ["lookup", "multiLookup", "subform", "manyToMany", "list"] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

export interface ModelField {
  apiName: string;
  label: string;
  /** The name of the type in the words of the field settings. */
  type: string;
  custom?: true;
  required?: true;
  unique?: true;
  /** Modules a lookup can name; a lookup of users has none. */
  targets?: readonly string[];
  multiple?: true;
  /** Columns of a subform. */
  columns?: readonly ModelField[];
}
/** What the server sends of one module. */
export interface ModelModule {
  apiName: string;
  label?: string;
  fields: readonly ModelField[];
  hidden?: true;
}

export interface Entity {
  id: string;
  kind: EntityKind;
  /** The module it is, or the one its rows belong to. */
  module: string;
  apiName: string;
  /** Name of the field that holds a subform. */
  field: ModelField | null;
  label?: string;
  fields: readonly ModelField[];
  hidden: boolean;
}
export interface Connection {
  id: string;
  kind: ConnectionKind;
  /** The entity that holds the field; of the other kinds, the one on whose page it shows. */
  from: string;
  to: string;
  field: ModelField | null;
  /** Related lists that show this connection on the page of the record it names. */
  lists: readonly { id: string; title: string; on: string }[];
}
export interface DataModel {
  entities: readonly Entity[];
  connections: readonly Connection[];
}
/** The related lists of the record page of a module, as the page defines them. */
export type StandardLists = (
  module: string,
) => readonly { id: string; title: string; linkedModule?: string }[];

const KINDS: Readonly<Record<string, EntityKind>> = {
  Campaign_Members: "linking",
  Contact_Roles: "linking",
  DealHistory: "history",
  Notes: "attached",
  Attachments: "attached",
  Project_Milestones: "attached",
  Project_Time_Logs: "attached",
};
const kindOf = (module: string): EntityKind =>
  isMadeModule(module)
    ? "made"
    : isPicklistHistoryModule(module)
      ? "history"
      : (KINDS[module] ?? "system");
export const subformId = (module: string, field: string) => `${module}.${field}`;

type Source = Omit<FieldDefinition, "custom"> & { custom?: boolean };
/** The part of a definition the page needs. */
export function modelField(field: Source): ModelField {
  const targets = lookupTargetModules(field);
  const columns = isSubform(field) ? subformColumns(field) : (LINE_COLUMNS[field.apiName] ?? []);
  return {
    apiName: field.apiName,
    label: field.label,
    type: typeLabel(field),
    ...(field.custom ? { custom: true } : {}),
    ...(field.required ? { required: true } : {}),
    ...(field.unique ? { unique: true } : {}),
    ...(targets.length ? { targets } : {}),
    ...(field.dataType === "multiselectlookup" ? { multiple: true } : {}),
    ...(field.dataType === "subform"
      ? { columns: columns.map((column) => ({ ...modelField(column), ...ownColumn(field) })) }
      : {}),
  };
}
const ownColumn = (field: Source): { custom?: true } => (field.custom ? { custom: true } : {});

/** Rows that are part of the application have no stored columns (ADR 0016, 0022). */
const line = (
  apiName: string,
  label: string,
  dataType: FieldDefinition["dataType"],
  module?: string,
): Source => ({
  ...{ apiName, label, dataType, required: false, readOnly: false, unique: false },
  massUpdate: false,
  views: { view: true, create: true, edit: true, quickCreate: false },
  ...(module ? { lookup: { module } } : {}),
});
const PRODUCT_LINE: readonly Source[] = [
  line("Product_Name", "Product Name", "lookup", "Products"),
  line("Description", "Description", "textarea"),
  line("Quantity", "Quantity", "double"),
  line("List_Price", "List Price", "currency"),
  line("Total", "Amount", "currency"),
  line("Discount", "Discount", "currency"),
  line("Tax", "Tax", "currency"),
  line("Net_Total", "Net Total", "currency"),
  line("Price_Book_Name", "Price Book Name", "lookup", "Price_Books"),
];
const LINE_COLUMNS: Readonly<Record<string, readonly Source[]>> = {
  Quoted_Items: PRODUCT_LINE,
  Ordered_Items: PRODUCT_LINE,
  Purchase_Items: PRODUCT_LINE,
  Invoiced_Items: PRODUCT_LINE,
  Pricing_Details: [
    line("From_Range", "From Range", "double"),
    line("To_Range", "To Range", "double"),
    line("Discount", "Discount", "double"),
  ],
};

export function buildModel(modules: readonly ModelModule[], lists: StandardLists): DataModel {
  const entities: Entity[] = [];
  const connections = new Map<string, Connection>();
  const known = new Set(modules.map(({ apiName }) => apiName));
  const connect = (
    from: string,
    to: string,
    kind: ConnectionKind,
    field: ModelField | null,
    name: string,
  ) => {
    const id = `${from}:${name}:${to}`;
    connections.set(id, { id, kind, from, to, field, lists: [] });
  };
  const lookups = (from: string, fields: readonly ModelField[]) => {
    for (const field of fields)
      for (const target of field.targets ?? [])
        if (known.has(target))
          connect(from, target, field.multiple ? "multiLookup" : "lookup", field, field.apiName);
  };
  for (const { apiName, fields, hidden, label } of modules) {
    entities.push({
      ...{ id: apiName, kind: kindOf(apiName), module: apiName, apiName, field: null, fields },
      hidden: hidden === true,
      ...(label ? { label } : {}),
    });
    lookups(apiName, fields);
    for (const field of fields) {
      if (!field.columns) continue;
      const id = subformId(apiName, field.apiName);
      entities.push({
        ...{ id, kind: "subform", module: apiName, apiName: field.apiName, field },
        ...{ fields: field.columns, hidden: hidden === true },
      });
      connect(apiName, id, "subform", field, field.apiName);
      lookups(id, field.columns);
    }
  }
  for (const { holder, item } of RECORD_LINK_RELATIONS)
    if (known.has(holder) && known.has(item)) connect(holder, item, "manyToMany", null, "linked");

  for (const { apiName: module } of modules)
    for (const list of lists(module)) {
      const other = list.linkedModule ?? listModule(list.id);
      if (!other || !known.has(other)) continue;
      const entry = { id: list.id, title: list.title, on: module };
      const found = [...connections.values()].filter(
        ({ from, to, kind, field }) =>
          (from === other && to === module && kind !== "subform" && !field?.custom) ||
          (kind === "manyToMany" && from === module && to === other),
      );
      // A list that no field explains, such as the members of a campaign, is its own connection.
      if (!found.length) connect(module, other, "list", null, "list");
      for (const connection of found.length
        ? found
        : [connections.get(`${module}:list:${other}`) as Connection])
        connections.set(connection.id, { ...connection, lists: [...connection.lists, entry] });
    }
  return { entities, connections: [...connections.values()] };
}

/** Which modules have pages in the settings. */
export const isEditableModule = (module: string): boolean =>
  isMadeModule(module) || isAllowedSettingsModule(module);

/** The page that changes a field, a subform or the field behind a connection. */
export function fieldPage(orgSlug: string, entity: Entity, field: ModelField | null) {
  if (!isEditableModule(entity.module)) return null;
  // A column is changed in the dialog of the field that holds the rows.
  const name = entity.field?.apiName ?? field?.apiName;
  const base = `/crm/${orgSlug}/settings/modules/${entity.module}/fields`;
  return name ? `${base}?field=${encodeURIComponent(name)}` : base;
}
export const layoutPage = (orgSlug: string, entity: Entity): string | null =>
  isEditableModule(entity.module)
    ? `/crm/${orgSlug}/settings/modules/${entity.module}/layouts`
    : null;

export type FieldFilter = "links" | "all" | "required" | "custom" | "none";
export const FIELD_FILTERS: readonly FieldFilter[] = ["links", "all", "required", "custom", "none"];
export const filterFields = (fields: readonly ModelField[], filter: FieldFilter) =>
  filter === "all"
    ? fields
    : fields.filter((field) =>
        filter === "links"
          ? field.targets || field.columns
          : filter === "required"
            ? field.required
            : filter === "custom" && field.custom,
      );

export interface Selection {
  /** Null shows everything. */
  chosen: ReadonlySet<string> | null;
  /** Shows what is connected to the chosen ones too. */
  neighbours: boolean;
  entityKinds: ReadonlySet<EntityKind>;
  connectionKinds: ReadonlySet<ConnectionKind>;
}
/** The part of the model that is shown. What somebody chose by name shows whatever its kind. */
export function select(model: DataModel, selection: Selection): DataModel {
  const { chosen, neighbours, entityKinds, connectionKinds } = selection;
  const links = model.connections.filter(({ kind }) => connectionKinds.has(kind));
  const near = new Set(chosen ?? []);
  if (chosen && neighbours)
    for (const { from, to } of links) {
      if (chosen.has(from)) near.add(to);
      if (chosen.has(to)) near.add(from);
    }
  const entities = model.entities.filter(
    ({ id, kind }) => chosen?.has(id) || ((!chosen || near.has(id)) && entityKinds.has(kind)),
  );
  const shown = new Set(entities.map(({ id }) => id));
  return {
    entities,
    connections: links.filter(({ from, to }) => shown.has(from) && shown.has(to)),
  };
}
