import {
  type LeafBlock,
  linkOf,
  linkSource,
  type TemplateDefinition,
} from "../inventory-templates/model";
import { DATE_ONLY_SUFFIX, DOCUMENT_MERGE_FIELD } from "../mail/merge";
import {
  type FieldDefinition,
  lookupTargetModules,
  type RelatedListSort,
} from "../records/contract";
import { criteriaRows } from "../records/criteria-pattern";
import { renameFormulaFields } from "../records/formula/parse";
import { historyFieldName, isPicklistHistoryModule } from "../records/picklist-history";
import {
  linkedRelatedColumnKey,
  linkedRelatedColumnKeys,
  lookupRelatedListId,
} from "../records/related-list-ids";
import { renameCriteria } from "../records/validation-rules";
import type { CustomizationSnapshot, FieldProperties } from "./types";

export interface FieldRename {
  module: string;
  /** The parent and any derived fields, by their stable identities. */
  fieldIds: ReadonlySet<string>;
  /** New API name by old API name. */
  names: ReadonlyMap<string, string>;
  hiddenModules?: readonly string[];
}

export const nameAfter =
  ({ names }: FieldRename) =>
  (name: string) =>
    names.get(name) ?? name;

/** Both a field presentation and the lookup that reaches it follow an API name change. */
export function renamedTemplate(
  definition: TemplateDefinition,
  owner: string,
  rename: FieldRename,
  sources: ReadonlyMap<string, string>,
): TemplateDefinition {
  const name = nameAfter(rename);
  const path = (source: string, reference: string) => {
    const lookup = linkOf(owner, source);
    const nextSource = owner === rename.module && lookup ? linkSource(owner, name(lookup)) : source;
    const target = source === owner ? owner : (sources.get(source) ?? sources.get(nextSource));
    if (target !== rename.module) return `${nextSource}.${reference}`;
    const suffix = reference.endsWith(DATE_ONLY_SUFFIX) ? DATE_ONLY_SUFFIX : "";
    const field = suffix ? reference.slice(0, -suffix.length) : reference;
    return `${nextSource}.${name(field)}${suffix}`;
  };
  let changed = false;
  const track = (before: string, after: string) => {
    changed ||= before !== after;
    return after;
  };
  const text = (value: string) =>
    track(
      value,
      value.replace(
        DOCUMENT_MERGE_FIELD,
        (_, source: string, field: string) => `\${${path(source, field)}}`,
      ),
    );
  const leaf = (block: LeafBlock): LeafBlock => {
    if (block.type === "field") {
      const [source = "", field = ""] = block.field.split(".");
      return { ...block, field: track(block.field, path(source, field)) };
    }
    if (block.type === "text") return { ...block, html: text(block.html) };
    if (block.type === "table") return { ...block, rows: block.rows.map((row) => row.map(text)) };
    return block;
  };
  let next: TemplateDefinition;
  switch (definition.kind) {
    case "html":
      next = { ...definition, html: text(definition.html) };
      break;
    case "text":
      next = { ...definition, text: text(definition.text) };
      break;
    case "design":
      next = {
        ...definition,
        header: definition.header.map(leaf),
        body: definition.body.map((block) =>
          block.type === "columns"
            ? { ...block, columns: block.columns.map((column) => column.map(leaf)) }
            : leaf(block),
        ),
        footer: definition.footer.map(leaf),
      };
      break;
    default:
      return definition;
  }
  return changed ? next : definition;
}

export function renamedRelatedListKeys(
  parent: string,
  module: string,
  field: FieldDefinition,
  apiName: string,
  fields: readonly FieldDefinition[],
) {
  if (field.dataType === "lookup" && lookupTargetModules(field).includes(parent))
    return {
      before: [lookupRelatedListId(module, field.apiName)],
      after: lookupRelatedListId(module, apiName),
    };
  if (field.dataType === "multiselectlookup") {
    const link = linkedRelatedColumnKeys(parent, module, fields).find(
      (one) => one.field === field.apiName,
    );
    if (link)
      return {
        before: link.legacy ? [link.key, link.legacy] : [link.key],
        after: linkedRelatedColumnKey(module, apiName),
      };
  }
}

/** The new path of a saved order: its field, one that a lookup leads to, or one in a history. */
export function renamedOrder(
  { module: listed, field }: RelatedListSort,
  owner: string,
  rename: FieldRename,
  fieldsOf: (module: string) => readonly FieldDefinition[] | undefined,
): string {
  const { module } = rename;
  const name = nameAfter(rename);
  const [first = "", leaf] = field.split(".");
  // The history has the fields of the record under names of its own.
  const stage = listed === "DealHistory";
  const history = isPicklistHistoryModule(listed);
  const named = (one: string) => (history ? historyFieldName(one, stage) : one);
  const source = history ? owner : listed;
  const link = fieldsOf(source)?.find(({ apiName }) => named(apiName) === first);
  const own = link && source === module ? named(name(link.apiName)) : first;
  if (leaf === undefined) return own;
  return `${own}.${link?.lookup?.module === module ? name(leaf) : leaf}`;
}

/** Layouts, business cards, validation/layout rules and dependencies already use stable IDs. */
export function renamedDefinition(
  snapshot: CustomizationSnapshot,
  owner: string,
  rename: FieldRename,
  listKeys?: ReturnType<typeof renamedRelatedListKeys>,
  /** The new path of a saved order that goes by a renamed field. */
  sortedBy: (sort: RelatedListSort) => string = ({ field }) => field,
): CustomizationSnapshot {
  const { module, names, fieldIds } = rename;
  const prefix = `${module}.`;
  const name = nameAfter(rename);
  const rewrite = <T extends Partial<FieldProperties>>(properties: T): T => {
    let next = properties;
    const { formula, rollup } = properties;
    if (owner === module && formula) {
      const expression = renameFormulaFields(formula.expression, (ref) =>
        ref.startsWith(prefix) ? prefix + name(ref.slice(prefix.length)) : name(ref),
      );
      if (expression !== formula.expression)
        next = { ...next, formula: { ...formula, expression } };
    }
    if (rollup?.module === module) {
      const { field, aggregate, criteria, subform } = rollup;
      if (
        names.has(field) ||
        (!subform &&
          ((aggregate !== undefined && names.has(aggregate)) ||
            criteriaRows(criteria ?? null).some((row) => names.has(row.field))))
      )
        next = {
          ...next,
          rollup: {
            ...rollup,
            field: name(field),
            ...(!subform && aggregate !== undefined ? { aggregate: name(aggregate) } : {}),
            ...(!subform && criteria ? { criteria: renameCriteria(criteria, name) } : {}),
          },
        };
    }
    return next;
  };
  const fields = snapshot.fields.map((field) => {
    const next = rewrite(field);
    const apiName =
      owner === module && fieldIds.has(field.id) ? name(field.apiName) : field.apiName;
    return apiName === field.apiName ? next : { ...next, apiName };
  });
  const patches = Object.entries(snapshot.fieldPatches).map(
    ([id, properties]) => [id, rewrite(properties)] as const,
  );
  let mapping = snapshot.conversionMapping;
  if (owner === "Leads" && mapping) {
    const next = { ...mapping };
    for (const [target, pairs] of Object.entries(mapping)) {
      if (
        !Object.entries(pairs).some(
          ([key, value]) =>
            (target === module && names.has(key)) ||
            (module === "Leads" && value !== null && names.has(value)),
        )
      )
        continue;
      next[target as keyof typeof next] = Object.fromEntries(
        Object.entries(pairs).map(([key, value]) => [
          target === module ? name(key) : key,
          module === "Leads" && value !== null ? name(value) : value,
        ]),
      );
      mapping = next;
    }
  }
  /** Settings of related lists with the new names of fields, and of the list itself. */
  const lists = <T extends { module: string }>(
    settings: Readonly<Record<string, T>> | undefined,
    renamed: (setting: T) => T,
    /** Settings that can name a field of another module than the listed one. */
    everywhere = false,
  ) => {
    if (!settings) return settings;
    const next: Record<string, T> = { ...settings };
    for (const [id, setting] of Object.entries(settings))
      if (everywhere || setting.module === module) next[id] = renamed(setting);
    if (listKeys) {
      const prior = listKeys.before.find((id) => next[id]?.module === module);
      const setting = prior ? next[prior] : undefined;
      if (setting) {
        for (const id of listKeys.before) if (next[id]?.module === module) delete next[id];
        next[listKeys.after] = setting;
      }
    }
    return Object.entries(next).some(([id, setting]) => settings[id] !== setting) ? next : settings;
  };
  const columns = lists(snapshot.relatedListColumns, (selection) =>
    selection.fields.some((field) => names.has(field))
      ? { ...selection, fields: selection.fields.map(name) }
      : selection,
  );
  const sorts = lists(
    snapshot.relatedListSorts,
    (sort) => {
      const field = sortedBy(sort);
      return field === sort.field ? sort : { ...sort, field };
    },
    true,
  );
  if (
    fields.every((field, i) => field === snapshot.fields[i]) &&
    patches.every(([id, properties]) => properties === snapshot.fieldPatches[id]) &&
    mapping === snapshot.conversionMapping &&
    columns === snapshot.relatedListColumns &&
    sorts === snapshot.relatedListSorts
  )
    return snapshot;
  return {
    ...snapshot,
    fields,
    fieldPatches: Object.fromEntries(patches),
    ...(mapping ? { conversionMapping: mapping } : {}),
    ...(columns ? { relatedListColumns: columns } : {}),
    ...(sorts ? { relatedListSorts: sorts } : {}),
    revision: snapshot.revision + 1,
  };
}
