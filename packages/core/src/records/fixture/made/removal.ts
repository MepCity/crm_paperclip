import { activityParentIds, activityRules } from "../../activities";
import type { RecordData } from "../../contract";
import { isPicklistHistoryModule } from "../../picklist-history";
import { attachmentParent } from "../attachments/hooks";
import type { FixtureModuleStore } from "../hooks";
import { purgeLinks } from "../links";
import { historyDefinitions } from "../picklist-history";
import type { FixtureStore, RecordState } from "../store";

/** What goes with a module that is deleted for good. */
export interface ModuleContents {
  records: number;
  /** Records of the module that wait in the recycle bin. */
  deletedRecords: number;
  notes: number;
  attachments: number;
  activities: number;
  views: number;
  blueprints: number;
}

type Readable = Pick<
  RecordState,
  | "modules"
  | "views"
  | "blueprints"
  | "deletions"
  | "links"
  | "history"
  | "kanban"
  | "blueprintRecords"
>;
type Refs = ReadonlyMap<string, ReadonlySet<string>>;

export const rowsOf = (store: FixtureModuleStore | undefined): RecordData[] => [
  ...(store?.records.values() ?? []),
  ...(store?.deletedRecords?.values() ?? []),
];

/** Ids of the module and of everything a delete of its records takes along, deleted or not. */
function recordsWith(state: Readable, module: string): Refs {
  const gone = new Map<string, Set<string>>([
    [module, new Set(rowsOf(state.modules.get(module)).map(({ id }) => id))],
  ]);
  const add = (name: string, belongs: (row: RecordData) => boolean) => {
    const ids = rowsOf(state.modules.get(name))
      .filter(belongs)
      .map(({ id }) => id);
    gone.set(name, new Set(ids));
  };
  for (const name of Object.keys(activityRules))
    add(name, (row) => activityParentIds(module, row).length > 0);
  const child = (row: RecordData) => {
    const parent = attachmentParent(row.fields.Parent_Id);
    return (
      parent !== null && parent !== undefined && Boolean(gone.get(parent.module)?.has(parent.id))
    );
  };
  // Notes come first: a file can hang on a note of a record or of one of its activities.
  add("Notes", child);
  add("Attachments", child);
  for (const name of state.modules.keys())
    if (name !== "DealHistory" && isPicklistHistoryModule(name)) add(name, child);
  return gone;
}

export function contentsOf(state: Readable, module: string): ModuleContents {
  const gone = recordsWith(state, module);
  const count = (name: string) => gone.get(name)?.size ?? 0;
  const deletedRecords = state.modules.get(module)?.deletedRecords?.size ?? 0;
  return {
    records: count(module) - deletedRecords,
    deletedRecords,
    notes: count("Notes"),
    attachments: count("Attachments"),
    activities: Object.keys(activityRules).reduce((sum, name) => sum + count(name), 0),
    views: [...state.views.values()].filter((view) => view.module === module).length,
    blueprints: [...state.blueprints.values()].filter((one) => one.module === module).length,
  };
}

export const without = <Key, Value>(
  map: ReadonlyMap<Key, Value>,
  drop: (value: Value, key: Key) => boolean,
): Map<Key, Value> => new Map([...map].filter(([key, value]) => !drop(value, key)));

/** Takes the rows out of one module, wherever they are kept, and hands their files to cleanup. */
export function withoutRows(
  store: FixtureModuleStore,
  ids: ReadonlySet<string>,
): FixtureModuleStore {
  const drop = (_value: unknown, id: string) => ids.has(id);
  const files = rowsOf(store).filter((row) => ids.has(row.id) && row.fields.$type === "file");
  const next: FixtureModuleStore = {
    ...store,
    records: without(store.records, drop),
    ...(store.deletedRecords ? { deletedRecords: without(store.deletedRecords, drop) } : {}),
    ...(store.tagLinks ? { tagLinks: without(store.tagLinks, drop) } : {}),
    ...(store.deletedTagLinks ? { deletedTagLinks: without(store.deletedTagLinks, drop) } : {}),
  };
  if (!files.length) return next;
  // A copied file shares its bytes; they stay as long as one row still names them.
  const used = new Set(rowsOf(next).map((row) => row.fields.$storage_key));
  next.attachmentCleanupIntents = [
    ...(store.attachmentCleanupIntents ?? []),
    ...files
      .filter((row) => row.fields.$storage_key == null || !used.has(row.fields.$storage_key))
      .map((row) => ({
        attachmentId: row.id,
        storageKey: typeof row.fields.$storage_key === "string" ? row.fields.$storage_key : null,
      })),
  ];
  return next;
}

/** Removes a module and what belongs to it from the record state, inside one commit. */
export function removeModuleState(store: FixtureStore, module: string): void {
  const gone = recordsWith(store, module);
  const isGone = (ref: { module: string; id: string }) =>
    Boolean(gone.get(ref.module)?.has(ref.id));
  const modules = new Map(store.modules);
  for (const [name, ids] of gone) {
    const rows = modules.get(name);
    if (rows && ids.size && name !== module) modules.set(name, withoutRows(rows, ids));
  }
  modules.delete(module);
  for (const [name, definition] of historyDefinitions(store.customization))
    if (definition.parent === module) modules.delete(name);
  store.modules = modules;
  store.links = purgeLinks(
    store.links,
    [...gone].flatMap(([name, ids]) => [...ids].map((id) => ({ module: name, id }))),
  );
  store.deletions = new Map(
    [...store.deletions].flatMap(([key, manifest]) => {
      const graph = manifest.graph.filter((ref) => !isGone(ref));
      const { entry } = manifest;
      if (isGone({ module: entry.module, id: entry.recordId })) return [];
      return [[key, graph.length === manifest.graph.length ? manifest : { ...manifest, graph }]];
    }),
  );
  store.history = without(store.history, ({ stream, subject }) =>
    [stream, subject].some((ref) => isGone({ module: ref.module, id: ref.recordId })),
  );
  store.kanban = without(store.kanban, (_state, name) => name === module);
  store.views = without(store.views, (view) => view.module === module);
  store.blueprints = without(store.blueprints, (one) => one.module === module);
  store.blueprintRecords = without(store.blueprintRecords, (_one, key) =>
    key.startsWith(`${module}:`),
  );
  store.locking = without(store.locking, (_one, name) => name === module);
  const ofGone = (_one: unknown, key: string) =>
    [...gone].some(
      ([name, ids]) => key.startsWith(`${name}/`) && ids.has(key.slice(name.length + 1)),
    );
  store.locks = without(store.locks, ofGone);
  store.recordShares = without(store.recordShares, ofGone);
  store.customization = without(store.customization, (_one, name) => name === module);
}
