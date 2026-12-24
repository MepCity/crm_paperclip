import { isDeepStrictEqual } from "node:util";
import type {
  RecordStoreChanges,
  RecordStoreDelta,
  RecordStoreEntry,
  StoredRecordEntry,
} from "@crm/db/record-store";
import { withSamples } from "../../blueprints/samples";
import { turnTaker } from "../../turns";
import type { RecordData } from "../contract";
import type { FixtureModuleStore } from "../fixture/hooks";
import { bundleOf } from "../fixture/made/store";
import { fixtureModules } from "../fixture/registry";
import type { RecordState } from "../fixture/store";
import { changedKeys, trackedCopy } from "../fixture/versioned-map";
import { decodeValue, encodeSteps } from "./codec";

type Collection = { kind: string; module: string; values: ReadonlyMap<string, unknown> };

/** The keyed collections of a module; the counters travel together as one entry. */
const MODULE_MAPS = {
  record: "records",
  deleted_record: "deletedRecords",
  tag: "tags",
  tag_link: "tagLinks",
  deleted_tag_link: "deletedTagLinks",
  idempotency: "idempotencyMap",
} as const satisfies Record<string, keyof FixtureModuleStore>;
type ModuleKind = keyof typeof MODULE_MAPS;
const NONE: ReadonlyMap<string, unknown> = new Map();

function moduleCollections(module: string, store: FixtureModuleStore | undefined): Collection[] {
  // Naming every property here makes a newly added one a compile error instead of data loss.
  const {
    records: _records,
    deletedRecords: _deletedRecords,
    tags: _tags,
    tagLinks: _tagLinks,
    deletedTagLinks: _deletedTagLinks,
    idempotencyMap: _idempotencyMap,
    nextId,
    nextAutoNumber,
    addedAutoNumbers,
    attachmentCleanupIntents,
    ...unknown
  } = store ?? ({} as FixtureModuleStore);
  unknown satisfies Record<string, never>;
  return [
    ...Object.entries(MODULE_MAPS).map(([kind, name]) => ({
      kind,
      module,
      values: store?.[name] ?? NONE,
    })),
    {
      kind: "counters",
      module,
      values: store
        ? new Map([
            [
              "state",
              {
                nextId,
                ...(nextAutoNumber === undefined ? {} : { nextAutoNumber }),
                ...(addedAutoNumbers === undefined ? {} : { addedAutoNumbers }),
                ...(attachmentCleanupIntents?.length ? { attachmentCleanupIntents } : {}),
              },
            ],
          ])
        : NONE,
    },
  ];
}

/** Only collections whose identity changed; every write replaces what it touches. */
function changedCollections(
  before: RecordState | undefined,
  after: RecordState,
): [Collection, Collection][] {
  const pairs: [Collection, Collection][] = [];
  const add = (kind: string, module: string, old: Collection["values"], next: typeof old) => {
    if (old !== next)
      pairs.push([
        { kind, module, values: old },
        { kind, module, values: next },
      ]);
  };
  const {
    modules,
    history,
    sequence,
    deletions,
    kanban,
    customization,
    globalSets,
    made,
    views,
    currencies,
    links,
    taxes,
    locking,
    locks,
    recordShares,
    booking,
    scoringRules,
    segmentations,
    abm,
    abmSegments,
    territories,
    territorySettings,
    territoryRun,
    dealTeamSettings,
    preferredTeams,
    dealTeamsLeft,
    thresholds,
    cpqRules,
    tallies,
    blueprints,
    blueprintRecords,
    unitMarks,
    events,
    ...unknown
  } = after;
  unknown satisfies Record<string, never>;
  for (const [module, store] of modules) {
    const old = before?.modules.get(module);
    if (old === store) continue;
    const previous = moduleCollections(module, old);
    moduleCollections(module, store).forEach((next, index) => {
      add(next.kind, module, previous[index]?.values ?? NONE, next.values);
    });
  }
  // A module deleted for good takes its rows along.
  for (const [module, store] of before?.modules ?? [])
    if (!modules.has(module))
      for (const old of moduleCollections(module, store)) add(old.kind, module, old.values, NONE);
  add("history", "", before?.history ?? NONE, history);
  add("deletion", "", before?.deletions ?? NONE, deletions);
  add("kanban", "", before?.kanban ?? NONE, kanban);
  add("customization", "", before?.customization ?? NONE, customization);
  add("global_set", "", before?.globalSets ?? NONE, globalSets);
  add("made_module", "", before?.made ?? NONE, made);
  add("view", "", before?.views ?? NONE, views);
  add("currency", "", before?.currencies ?? NONE, currencies);
  add("link", "", before?.links ?? NONE, links);
  add("tax", "", before?.taxes ?? NONE, taxes);
  add("locking", "", before?.locking ?? NONE, locking);
  add("lock", "", before?.locks ?? NONE, locks);
  add("record_share", "", before?.recordShares ?? NONE, recordShares);
  add("booking", "", before?.booking ?? NONE, booking);
  add("scoring_rule", "", before?.scoringRules ?? NONE, scoringRules);
  add("segmentation", "", before?.segmentations ?? NONE, segmentations);
  add("abm", "", before?.abm ?? NONE, abm);
  add("abm_segment", "", before?.abmSegments ?? NONE, abmSegments);
  // The first two change what people may see: the database raises the access version with them.
  add("territory", "", before?.territories ?? NONE, territories);
  add("territory_settings", "", before?.territorySettings ?? NONE, territorySettings);
  add("territory_run", "", before?.territoryRun ?? NONE, territoryRun);
  add("deal_team_settings", "", before?.dealTeamSettings ?? NONE, dealTeamSettings);
  add("preferred_deal_team", "", before?.preferredTeams ?? NONE, preferredTeams);
  add("deal_team_left", "", before?.dealTeamsLeft ?? NONE, dealTeamsLeft);
  add("threshold", "", before?.thresholds ?? NONE, thresholds);
  add("cpq_rule", "", before?.cpqRules ?? NONE, cpqRules);
  add("assignment_tally", "", before?.tallies ?? NONE, tallies);
  add("blueprint", "", before?.blueprints ?? NONE, blueprints);
  add("blueprint_record", "", before?.blueprintRecords ?? NONE, blueprintRecords);
  add("unit_mark", "", before?.unitMarks ?? NONE, unitMarks);
  add("event", "", before?.events ?? NONE, events);
  if (before?.sequence !== sequence)
    add(
      "sequence",
      "",
      new Map(before ? [["state", before.sequence]] : []),
      new Map([["state", sequence]]),
    );
  return pairs;
}

/** What one commit has to store. */
export function stateChanges(
  before: RecordState | undefined,
  after: RecordState,
): RecordStoreChanges {
  const steps = changeSteps(before, after);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** The same, serving other requests in between; nobody else may change the two states. */
export async function stateChangesInTurns(
  before: RecordState,
  after: RecordState,
): Promise<RecordStoreChanges> {
  const steps = changeSteps(before, after);
  const turn = turnTaker();
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    const wait = turn();
    if (wait) await wait;
  }
}

/**
 * Rows that were only copied keep their previous object, so the next comparison is an identity
 * check again.
 */
function* changeSteps(
  before: RecordState | undefined,
  after: RecordState,
): Generator<undefined, RecordStoreChanges> {
  const upserts: RecordStoreEntry[] = [];
  const deletes: { kind: string; module: string; key: string }[] = [];
  for (const [old, next] of changedCollections(before, after)) {
    const { kind, module } = next;
    const changed = changedKeys(old.values, next.values);
    for (const key of changed ?? next.values.keys()) {
      const value = next.values.get(key);
      const previous = old.values.get(key);
      if (value === undefined && !next.values.has(key)) continue;
      if (previous === value) continue;
      if (previous !== undefined && isDeepStrictEqual(previous, value)) {
        if (kind === "record") (next.values as Map<string, unknown>).set(key, previous);
        continue;
      }
      upserts.push({ kind, module, key, json: yield* encodeSteps(value) });
      yield;
    }
    for (const key of changed ?? old.values.keys())
      if (old.values.has(key) && !next.values.has(key)) deletes.push({ kind, module, key });
  }
  return { upserts, deletes };
}

/** jsonb reorders object keys; references return to the engine's `{ module, id, name }` order. */
function referenceOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(referenceOrder);
  if (
    value === null ||
    typeof value !== "object" ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    return value;
  const entries = Object.entries(value).map(([key, item]) => [key, referenceOrder(item)] as const);
  const { module, id, name, ...rest } = Object.fromEntries(entries);
  if (module === undefined || id === undefined) return Object.fromEntries(entries);
  return { module, id, ...("name" in value ? { name } : {}), ...rest };
}
function storedRecord(module: string, value: unknown): RecordData {
  const { id, fields } = value as RecordData;
  const known = (bundleOf(module)?.metadata.fields ?? [])
    .map((field) => field.apiName)
    .filter((name) => Object.hasOwn(fields, name));
  return {
    id,
    fields: Object.fromEntries(
      [...new Set([...known, ...Object.keys(fields)])].map((name) => [
        name,
        referenceOrder(fields[name]),
      ]),
    ) as RecordData["fields"],
  };
}

type StateMap = Exclude<keyof RecordState, "modules" | "sequence">;
/** The organization-wide collections, by the kind of their entries. */
const STATE_MAPS: Readonly<Record<string, StateMap | undefined>> = {
  history: "history",
  deletion: "deletions",
  kanban: "kanban",
  customization: "customization",
  global_set: "globalSets",
  made_module: "made",
  view: "views",
  currency: "currencies",
  link: "links",
  tax: "taxes",
  locking: "locking",
  lock: "locks",
  record_share: "recordShares",
  booking: "booking",
  scoring_rule: "scoringRules",
  segmentation: "segmentations",
  abm: "abm",
  abm_segment: "abmSegments",
  territory: "territories",
  territory_settings: "territorySettings",
  territory_run: "territoryRun",
  deal_team_settings: "dealTeamSettings",
  preferred_deal_team: "preferredTeams",
  deal_team_left: "dealTeamsLeft",
  threshold: "thresholds",
  cpq_rule: "cpqRules",
  assignment_tally: "tallies",
  blueprint: "blueprints",
  blueprint_record: "blueprintRecords",
  unit_mark: "unitMarks",
  event: "events",
};
/** Every kind of entry the store has; `configuration/kinds.test.ts` compares them with its own. */
export const ENTRY_KINDS: readonly string[] = [
  ...Object.keys(STATE_MAPS),
  ...Object.keys(MODULE_MAPS),
  "counters",
  "sequence",
];
const emptyState = (): RecordState => ({
  // Modules added to the application after the organization was stored start empty.
  modules: new Map(
    Object.entries(fixtureModules).map(([name, bundle]) => [
      name,
      { records: new Map(), nextId: bundle.initialNextId } satisfies FixtureModuleStore,
    ]),
  ),
  sequence: 0,
  history: new Map(),
  deletions: new Map(),
  kanban: new Map(),
  customization: new Map(),
  globalSets: new Map(),
  made: new Map(),
  views: new Map(),
  currencies: new Map(),
  links: new Map(),
  taxes: new Map(),
  locking: new Map(),
  locks: new Map(),
  recordShares: new Map(),
  booking: new Map(),
  scoringRules: new Map(),
  segmentations: new Map(),
  abm: new Map(),
  abmSegments: new Map(),
  territories: new Map(),
  territorySettings: new Map(),
  territoryRun: new Map(),
  dealTeamSettings: new Map(),
  preferredTeams: new Map(),
  dealTeamsLeft: new Map(),
  thresholds: new Map(),
  cpqRules: new Map(),
  tallies: new Map(),
  blueprints: new Map(),
  blueprintRecords: new Map(),
  unitMarks: new Map(),
  events: new Map(),
});

/** Entries to put into a state; `moved` ones go to the end of their collection. */
interface StateEntries {
  entries: readonly (StoredRecordEntry & { moved?: boolean })[];
  deletes: RecordStoreChanges["deletes"];
}

/** `base` with the entries applied. `base` stays as it is, and untouched collections are shared. */
function withEntries(base: RecordState, { entries, deletes }: StateEntries): RecordState {
  const state = { ...base };
  // Collections of this call; every other one belongs to a state that somebody may be reading.
  const owned = new WeakSet<object>();
  const own = (map: ReadonlyMap<string, unknown> | undefined, keep: (copy: never) => void) => {
    if (map && owned.has(map)) return map as Map<string, unknown>;
    // What was indexed for the readers goes on with the copy.
    const copy = map?.size ? trackedCopy(map) : new Map<string, unknown>();
    owned.add(copy);
    keep(copy as never);
    return copy;
  };
  const moduleStore = (module: string): FixtureModuleStore => {
    const known = state.modules.get(module);
    if (known && owned.has(known)) return known;
    // An unknown one is kept so that a later write does not drop rows this version lacks.
    const store: FixtureModuleStore = known ? { ...known } : { records: new Map(), nextId: 1n };
    owned.add(store);
    own(state.modules, (copy) => {
      state.modules = copy;
    }).set(module, store);
    return store;
  };
  const collection = (kind: string, module: string): Map<string, unknown> => {
    const name = STATE_MAPS[kind];
    if (name)
      return own(state[name], (copy) => {
        state[name] = copy;
      });
    const part = MODULE_MAPS[kind as ModuleKind];
    if (!part) throw new Error("Stored record state has an unknown entry kind.");
    const store = moduleStore(module);
    return own(store[part], (copy) => {
      store[part] = copy;
    });
  };

  const gone = new Set<string>();
  for (const { kind, module, key } of deletes) {
    if (kind === "counters") gone.add(module);
    else if (kind !== "sequence") collection(kind, module).delete(key);
  }
  for (const { kind, module, key, data, moved } of entries) {
    const value = decodeValue(data);
    if (kind === "sequence") state.sequence = value as number;
    else if (kind === "counters") {
      const store = moduleStore(module);
      // The counters travel as one entry: one that is not in it any more has no value.
      delete store.nextAutoNumber;
      delete store.addedAutoNumbers;
      delete store.attachmentCleanupIntents;
      Object.assign(store, value);
    } else {
      const target = collection(kind, module);
      if (moved) target.delete(key);
      target.set(
        key,
        kind === "record" || kind === "deleted_record" ? storedRecord(module, value) : value,
      );
    }
  }
  // A module deleted for good took its rows along.
  for (const module of gone)
    if (!(module in fixtureModules))
      own(state.modules, (copy) => {
        state.modules = copy;
      }).delete(module);
  for (const [name, entry] of state.made)
    if (!entry.deletedTime && !state.modules.has(name))
      own(state.modules, (copy) => {
        state.modules = copy;
      }).set(name, { records: new Map(), nextId: bundleOf(name)?.initialNextId ?? 1n });
  // Organizations from before blueprints get the samples too; a stored one wins.
  if (state.blueprints !== base.blueprints || !base.blueprints.size)
    state.blueprints = withSamples(state.blueprints);
  return state;
}

/** Rebuilds the state from its stored entries, given in insertion order. */
export function restoreState(entries: readonly StoredRecordEntry[]): RecordState {
  return withEntries(emptyState(), { entries, deletes: [] });
}

/**
 * The state after commits of another process. Rows stored after `revision` go to the end, like
 * the engine puts them there. Collections nobody touched stay the same objects.
 */
export function advancedState(
  base: RecordState,
  revision: number,
  { entries, deletes }: RecordStoreDelta,
): RecordState {
  return withEntries(base, {
    entries: entries.map((entry) => ({ ...entry, moved: entry.createdRevision > revision })),
    deletes,
  });
}
