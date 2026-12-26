import type { ActionItem } from "../../automation/model";
import type { BlueprintDefinition } from "../../blueprints/model";
import { type FieldRename, nameAfter } from "../../customization/field-rename";
import { refusal } from "../../customization/refusals";
import type { RecordData } from "../contract";
import { isJsonObject } from "../json";
import { relatedFilterRelations } from "../related-module-filters";
import { renameCriteria } from "../validation-rules";
import type { CustomView } from "./custom-views";
import type { FixtureStore } from "./store";

/** Build the next state before publishing any collection, including in plain memory. */
export function renameStoredField(
  store: FixtureStore,
  rename: FieldRename,
  historyColumns: ReadonlyMap<string, ReadonlyMap<string, string>> = new Map(),
): void {
  const { module, names } = rename;
  const name = nameAfter(rename);
  const destinations = new Set(names.values());
  const usesName = (fields: Readonly<Record<string, unknown>>) =>
    Object.keys(fields).some((field) => names.has(field));
  const rekey = <T>(fields: Readonly<Record<string, T>>) => {
    let changed = false;
    const entries = Object.entries(fields).map(([field, value]) => {
      if (destinations.has(field))
        throw refusal("apiName", "Stored values already use this name.", "fieldRenameStoredValues");
      const newName = name(field);
      changed ||= newName !== field;
      return [newName, value] as const;
    });
    return changed ? Object.fromEntries(entries) : fields;
  };
  const row = (record: RecordData): RecordData => {
    const fields = rekey(record.fields);
    return fields === record.fields ? record : { ...record, fields };
  };
  const related = (view: CustomView) => {
    const filters = view.relatedModules?.map((filter) => {
      if (relatedFilterRelations[filter.module].module !== module) return filter;
      return {
        ...filter,
        criteria: filter.criteria.map((leaf) => ({ ...leaf, field: name(leaf.field) })),
      };
    });
    return filters ? { relatedModules: filters } : {};
  };
  const rows = <T extends { rows: readonly { field: string }[] }>(criteria: T | null): T | null =>
    criteria?.rows.some(({ field }) => names.has(field))
      ? { ...criteria, rows: criteria.rows.map((leaf) => ({ ...leaf, field: name(leaf.field) })) }
      : criteria;
  const rules = <T extends { criteria: Parameters<typeof rows>[0] }>(rule: T): T => {
    const criteria = rows(rule.criteria);
    return criteria === rule.criteria ? rule : { ...rule, criteria };
  };
  const action = (item: ActionItem): ActionItem => {
    switch (item.kind) {
      case "field_update":
        return { ...item, field: name(item.field) };
      case "webhook":
        return { ...item, fields: item.fields.map(name) };
      case "function":
        return {
          ...item,
          arguments: item.arguments.map((arg) =>
            arg.from.kind === "field"
              ? { ...arg, from: { ...arg.from, field: name(arg.from.field) } }
              : arg,
          ),
        };
      default:
        return item;
    }
  };
  const process = <T extends BlueprintDefinition>(definition: T | null): T | null =>
    definition && {
      ...rules(definition),
      transitions: definition.transitions.map((transition) => ({
        ...transition,
        before: rules(transition.before),
        during: transition.during.map((item) =>
          item.kind === "field"
            ? {
                ...item,
                field: name(item.field),
                validation: item.validation && rules(item.validation),
              }
            : item,
        ),
        after: transition.after.map(action),
      })),
    };

  // A delivery may already be executing in another process with the old snapshot.
  for (const entry of store.events.values()) {
    if (
      entry.writes.some(
        (write) =>
          write.module === module &&
          (usesName(write.record.fields) ||
            usesName(write.previous?.fields ?? {}) ||
            write.transition?.actions.some(
              (item) => JSON.stringify(item) !== JSON.stringify(action(item)),
            )),
      ) ||
      [...entry.deletions, ...(entry.restored ?? [])].some(
        (move) => move.module === module && move.records?.some(({ fields }) => usesName(fields)),
      )
    )
      throw refusal("apiName", "Record automation is still running.", "fieldRenamePending");
  }

  const current = store.modules.get(module);
  const modules = new Map(store.modules);
  if (current) {
    const records = new Map([...current.records].map(([id, record]) => [id, row(record)]));
    const deletedRecords =
      current.deletedRecords &&
      new Map([...current.deletedRecords].map(([id, record]) => [id, row(record)]));
    modules.set(module, {
      ...current,
      records,
      ...(deletedRecords ? { deletedRecords } : {}),
      ...(current.addedAutoNumbers ? { addedAutoNumbers: rekey(current.addedAutoNumbers) } : {}),
    });
  }
  for (const [history, names] of historyColumns) {
    const current = modules.get(history);
    if (!current) continue;
    const rewriteFields = (fields: RecordData["fields"]): RecordData["fields"] =>
      Object.fromEntries(
        Object.entries(fields).map(([key, value]) => [
          names.get(key) ?? key,
          key === "$historyReplaced" && Array.isArray(value)
            ? value.map((row) => (isJsonObject(row) ? rewriteFields(row) : row))
            : value,
        ]),
      );
    const rewriteRows = (rows: typeof current.records) =>
      new Map([...rows].map(([id, row]) => [id, { ...row, fields: rewriteFields(row.fields) }]));
    modules.set(history, {
      ...current,
      records: rewriteRows(current.records),
      ...(current.deletedRecords ? { deletedRecords: rewriteRows(current.deletedRecords) } : {}),
    });
  }
  const history = new Map(store.history);
  for (const [id, event] of history)
    if (event.subject.module === module && event.changes.some(({ apiName }) => names.has(apiName)))
      history.set(id, {
        ...event,
        changes: event.changes.map((change) =>
          names.has(change.apiName) ? { ...change, apiName: name(change.apiName) } : change,
        ),
      });
  const views = new Map(store.views);
  for (const [id, view] of views) {
    if (view.module === module)
      views.set(id, {
        ...view,
        ...related(view),
        columns: view.columns.map(name),
        criteria: view.criteria && renameCriteria(view.criteria, name),
        sort: view.sort && { ...view.sort, field: name(view.sort.field) },
      });
    else if (
      view.relatedModules?.some(
        ({ module: relation, criteria }) =>
          relatedFilterRelations[relation].module === module &&
          criteria.some(({ field }) => names.has(field)),
      )
    )
      views.set(id, { ...view, ...related(view) });
  }
  const kanban = new Map(store.kanban);
  const board = kanban.get(module);
  if (board)
    kanban.set(module, {
      ...board,
      views: board.views.map((view) => ({
        ...view,
        categorizeBy: name(view.categorizeBy),
        aggregateBy: view.aggregateBy && name(view.aggregateBy),
        fields: view.fields.map(name),
      })),
    });
  const locking = new Map(store.locking);
  const lock = locking.get(module);
  if (lock)
    locking.set(module, {
      ...lock,
      rules: lock.rules.map((rule) => ({ ...rule, criteria: renameCriteria(rule.criteria, name) })),
      editableFields: lock.editableFields.map(name),
    });
  const scoring = new Map(store.scoringRules);
  for (const [id, rule] of scoring)
    if (rule.module === module)
      scoring.set(id, { ...rule, fieldRules: rule.fieldRules.map(rules) });
  const thresholds = new Map(store.thresholds);
  const threshold = thresholds.get(module);
  if (threshold)
    thresholds.set(module, {
      ...threshold,
      exemption: rows(threshold.exemption),
      backlog: threshold.backlog && rules(threshold.backlog),
    });
  const territories = new Map(store.territories);
  for (const [id, territory] of territories) {
    const own = module as keyof typeof territory.rules;
    const criteria = territory.rules[own];
    if (criteria && rows(criteria) !== criteria)
      territories.set(id, { ...territory, rules: { ...territory.rules, [own]: rows(criteria) } });
  }
  const segmentations = new Map(store.segmentations);
  for (const [id, segment] of segmentations) {
    const next = segment.module === module ? rules(segment) : segment;
    segmentations.set(
      id,
      segment.source === module
        ? {
            ...next,
            sourceCriteria: rows(segment.sourceCriteria),
            link: name(segment.link),
            recencyField: name(segment.recencyField),
            frequencyField: segment.frequencyField && name(segment.frequencyField),
            monetaryField: name(segment.monetaryField),
          }
        : next,
    );
  }
  const blueprints = new Map(store.blueprints);
  for (const [id, blueprint] of blueprints)
    if (blueprint.module === module)
      blueprints.set(id, {
        ...blueprint,
        field: name(blueprint.field),
        draft: process(blueprint.draft),
        published: process(blueprint.published),
      });
  const cpq = new Map(store.cpqRules);
  for (const [id, rule] of cpq)
    if (rule.kind === "guided") {
      if (
        rule.questions.some(({ inputs }) =>
          inputs.some((input) => input.module === module && names.has(input.field)),
        )
      )
        cpq.set(id, {
          ...rule,
          questions: rule.questions.map((question) => ({
            ...question,
            inputs: question.inputs.map((input) =>
              input.module === module ? { ...input, field: name(input.field) } : input,
            ),
          })),
        });
    } else if (rule.module === module || module === "Products") {
      const next = rule.module === module ? rules(rule) : rule;
      cpq.set(
        id,
        module === "Products"
          ? ({ ...next, products: rule.products.map(rules) } as typeof rule)
          : next,
      );
    }

  const { persistence } = store;
  if (persistence) store.alsoInCommit((tx) => persistence.renameField(tx, rename));
  store.modules = modules;
  store.history = history;
  store.views = views;
  store.kanban = kanban;
  store.locking = locking;
  store.scoringRules = scoring;
  store.thresholds = thresholds;
  store.territories = territories;
  store.segmentations = segmentations;
  store.blueprints = blueprints;
  store.cpqRules = cpq;
}
