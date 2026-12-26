import { activityParentIds, activityRules } from "../activities";
import type { FieldValue, RecordData } from "../contract";
import type { RecordHistoryEvent } from "../history";
import { lockKey } from "../locking";
import { HISTORY_PARENT, isPicklistHistoryModule } from "../picklist-history";
import { attachmentParent } from "./attachments/hooks";
import type { FixtureModuleStore } from "./hooks";
import { purgeLinks } from "./links";
import { rowsOf, without, withoutRows } from "./made/removal";
import { addressOf } from "./people";
import type { FixtureStore } from "./store";

export interface RecordRef {
  module: string;
  id: string;
}

/** What an erasure took and what an administrator still has to look at. */
export interface Erasure {
  /** Everything that is gone, notes, files and roles included. */
  gone: RecordRef[];
  /** Attachments whose bytes are still to be deleted. */
  attachmentFiles: string[];
  /** Ids of files that fields of the erased records held. */
  fileIds: string[];
  notes: number;
  attachments: number;
  /** Other records that lost a link to the person. */
  unlinked: number;
  /** Other records whose own text still holds the address or the full name. */
  mentions: (RecordRef & { name: string })[];
}

/** Rows that say nothing without the person: a role in a deal, a place in a campaign. */
const JOINS = ["Contact_Roles", "Campaign_Members"] as const;
const MENTIONS_SHOWN = 100;
/** Shorter names are words of their own too often. */
const SHORTEST_NAME = 5;

type Gone = ReadonlyMap<string, ReadonlySet<string>>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The records of the person, with what belongs to nobody else, live or in the recycle bin. */
function takenAlong(store: Pick<FixtureStore, "modules">, roots: readonly RecordRef[]): Gone {
  const gone = new Map<string, Set<string>>();
  const add = (module: string, id: string) => {
    const ids = gone.get(module) ?? new Set<string>();
    gone.set(module, ids.add(id));
  };
  for (const { module, id } of roots) add(module, id);
  const names = (value: unknown) => {
    const ref = attachmentParent(value as FieldValue);
    return Boolean(ref && gone.get(ref.module)?.has(ref.id));
  };
  // A file can hang on a note, so notes come first.
  for (const [module, history] of store.modules)
    if (isPicklistHistoryModule(module))
      for (const row of rowsOf(history))
        if (names(row.fields[module === "DealHistory" ? "Potential_Name" : HISTORY_PARENT]))
          add(module, row.id);
  for (const module of ["Notes", "Attachments"])
    for (const row of rowsOf(store.modules.get(module)))
      if (names(row.fields.Parent_Id)) add(module, row.id);
  for (const module of JOINS)
    for (const row of rowsOf(store.modules.get(module)))
      if (names(row.fields.Contact) || names(row.fields.Lead)) add(module, row.id);
  return gone;
}

/** A value without links to erased records and without entries that hold the address. */
function unlinked(value: unknown, gone: Gone, emails: readonly string[]): unknown {
  if (Array.isArray(value)) {
    const kept = value.flatMap((item) => {
      const next = unlinked(item, gone, emails);
      return next === null && item !== null ? [] : [next];
    });
    if (kept.length === value.length && kept.every((item, index) => item === value[index]))
      return value;
    return kept.length ? kept : null;
  }
  if (!isObject(value)) return value;
  if (
    typeof value.module === "string" &&
    typeof value.id === "string" &&
    gone.get(value.module)?.has(value.id)
  )
    return null;
  // A participant of an event is named by type and id, somebody else by the address.
  if (typeof value.type === "string") {
    const module = { contact: "Contacts", lead: "Leads" }[value.type.toLowerCase()];
    if (
      (module && gone.get(module)?.has(String(value.id ?? ""))) ||
      emails.includes(addressOf(value.email))
    )
      return null;
  }
  let changed = false;
  const next = Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      const kept = unlinked(item, gone, emails);
      if (kept !== item) changed = true;
      return [key, kept];
    }),
  );
  return changed ? next : value;
}

const holds = (value: unknown, words: readonly string[]): boolean =>
  typeof value === "string"
    ? words.some((word) => value.toLowerCase().includes(word))
    : Array.isArray(value)
      ? value.some((item) => holds(item, words))
      : isObject(value) && Object.values(value).some((item) => holds(item, words));

/** The story of another record: it keeps what happened and loses with whom. */
function anonymous(
  event: RecordHistoryEvent,
  gone: Gone,
  emails: readonly string[],
): RecordHistoryEvent {
  const clean = (value: unknown) => unlinked(value, gone, emails);
  const names = (value: unknown) => clean(value) !== value || holds(value, emails);
  const changes = event.changes.map((change) => {
    const old = names(change.old);
    const next = names(change.new);
    const rows = change.rows && clean(change.rows);
    if (!old && !next && rows === change.rows) return change;
    return {
      ...change,
      ...(old ? { old: null, oldDisplay: null } : {}),
      ...(next ? { new: null, newDisplay: null } : {}),
      ...(rows === undefined ? {} : { rows: rows as typeof change.rows }),
    };
  });
  const payload = event.payload && names(event.payload) ? clean(event.payload) : event.payload;
  const same = changes.every((change, index) => change === event.changes[index]);
  return same && payload === event.payload
    ? event
    : {
        ...event,
        changes,
        payload:
          payload && holds(payload, emails) ? null : (payload as RecordHistoryEvent["payload"]),
      };
}

/**
 * Removes a person from the record state for good, inside one commit: the records, their notes,
 * files, roles, links, tags and story, the entries of the recycle bin, and every link other
 * records have to them. Activities, deals and all other records stay without that link.
 */
export function eraseFromState(
  store: FixtureStore,
  roots: readonly RecordRef[],
  {
    emails,
    names,
    nameField,
  }: {
    /** In lower case. */
    emails: readonly string[];
    names: readonly string[];
    nameField: (module: string) => string | undefined;
  },
): Erasure {
  const gone = takenAlong(store, roots);
  const isGone = (module: string, id: string) => Boolean(gone.get(module)?.has(id));
  const erasedRows = [...gone].flatMap(([module, ids]) =>
    rowsOf(store.modules.get(module)).filter((row) => ids.has(row.id)),
  );
  const words = [
    ...emails,
    ...names
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name.length >= SHORTEST_NAME),
  ];

  let unlinkedRecords = 0;
  const mentions: Erasure["mentions"] = [];
  const modules = new Map(store.modules);
  const kept = (module: string, rows: Map<string, RecordData>) => {
    let changed: Map<string, RecordData> | undefined;
    for (const [id, row] of rows) {
      const fields = unlinked(row.fields, gone, emails) as RecordData["fields"];
      if (fields !== row.fields) {
        changed ??= new Map(rows);
        changed.set(id, { ...row, fields });
        unlinkedRecords++;
      }
      if (mentions.length < MENTIONS_SHOWN && holds(fields, words))
        mentions.push({ module, id, name: String(fields[nameField(module) ?? ""] ?? "") });
    }
    return changed ?? rows;
  };
  for (const [module, before] of store.modules) {
    const ids = gone.get(module);
    const rest: FixtureModuleStore = ids?.size ? withoutRows(before, ids) : before;
    const records = kept(module, rest.records);
    const deletedRecords = rest.deletedRecords && kept(module, rest.deletedRecords);
    const requests =
      rest.idempotencyMap && [...rest.idempotencyMap.values()].some((id) => ids?.has(id))
        ? without(rest.idempotencyMap, (id) => Boolean(ids?.has(id)))
        : rest.idempotencyMap;
    if (
      rest !== before ||
      records !== rest.records ||
      deletedRecords !== rest.deletedRecords ||
      requests !== rest.idempotencyMap
    )
      modules.set(module, {
        ...rest,
        records,
        ...(deletedRecords ? { deletedRecords } : {}),
        ...(requests ? { idempotencyMap: requests } : {}),
      });
  }
  store.modules = modules;

  const all = [...gone].flatMap(([module, ids]) => [...ids].map((id) => ({ module, id })));
  store.links = purgeLinks(store.links, all);
  store.deletions = new Map(
    [...store.deletions].flatMap(([key, manifest]) => {
      const { entry } = manifest;
      const graph = manifest.graph.filter((ref) => !isGone(ref.module, ref.id));
      if (graph.length === manifest.graph.length) return [[key, manifest]];
      if (!graph.length) return [];
      // What was deleted together with the person can still be restored, under its own name.
      const [first] = graph;
      if (!first || !isGone(entry.module, entry.recordId)) return [[key, { ...manifest, graph }]];
      const row = modules.get(first.module)?.deletedRecords?.get(first.id);
      const name = String(row?.fields[nameField(first.module) ?? ""] ?? "");
      return [
        [
          key,
          {
            ...manifest,
            graph,
            entry: { ...entry, module: first.module, recordId: first.id, name },
          },
        ],
      ];
    }),
  );
  const history = new Map<string, RecordHistoryEvent>();
  for (const [key, event] of store.history) {
    if ([event.stream, event.subject].some((ref) => isGone(ref.module, ref.recordId))) continue;
    history.set(key, anonymous(event, gone, emails));
  }
  store.history = history;
  store.blueprintRecords = without(store.blueprintRecords, (one) =>
    isGone(one.module, one.recordId),
  );
  // A lock keeps the reason somebody typed, also for a record in the recycle bin.
  const erasedKeys = new Set(all.map(({ module, id }) => lockKey(module, id)));
  store.locks = without(store.locks, (_lock, key) => erasedKeys.has(key));
  store.recordShares = without(store.recordShares, (_share, key) => erasedKeys.has(key));
  // Rules that had not heard of a write yet never will: it tells of somebody who is gone.
  store.events = new Map(
    [...store.events].map(([key, entry]) => {
      const sets = (list: typeof entry.deletions) =>
        list.flatMap((set) => {
          const ids = set.ids.filter((id) => !isGone(set.module, id));
          if (ids.length === set.ids.length) return [set];
          const records = set.records?.filter((row) => !isGone(set.module, row.id));
          return ids.length ? [{ ...set, ids, ...(records ? { records } : {}) }] : [];
        });
      return [
        key,
        {
          ...entry,
          writes: entry.writes.filter((write) => !isGone(write.module, write.record.id)),
          deletions: sets(entry.deletions),
          ...(entry.restored ? { restored: sets(entry.restored) } : {}),
        },
      ];
    }),
  );

  const text = JSON.stringify(erasedRows.map((row) => row.fields));
  return {
    gone: all,
    attachmentFiles: (modules.get("Attachments")?.attachmentCleanupIntents ?? []).flatMap(
      ({ attachmentId }) => (isGone("Attachments", attachmentId) ? [attachmentId] : []),
    ),
    fileIds: [
      ...new Set([...text.matchAll(/"(file-[0-9a-f-]{36})"/g)].map((found) => found[1] ?? "")),
    ],
    notes: gone.get("Notes")?.size ?? 0,
    attachments: gone.get("Attachments")?.size ?? 0,
    unlinked: unlinkedRecords,
    mentions,
  };
}

/** Activities that name one of the records; they stay, without the link. */
export const activitiesOf = (
  store: Pick<FixtureStore, "modules">,
  roots: readonly RecordRef[],
): number => {
  let count = 0;
  for (const activity of Object.keys(activityRules))
    for (const row of rowsOf(store.modules.get(activity)))
      if (roots.some(({ module, id }) => activityParentIds(module, row).includes(id))) count++;
  return count;
};
