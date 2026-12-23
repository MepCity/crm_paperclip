import { isDeepStrictEqual } from "node:util";
import type { RecordStoreChanges, RecordStoreEntry, StoredRecordEntry } from "@crm/db/record-store";
import type { BlueprintMembership, StoredBlueprint } from "../../blueprints/model";
import { withSamples } from "../../blueprints/samples";
import type { StoredCustomization } from "../../customization/memory";
import { turnTaker } from "../../turns";
import type { BookingPreferences } from "../booking";
import type { RecordData } from "../contract";
import type { CpqRule } from "../cpq/model";
import type { StoredCurrency } from "../currencies";
import type { CustomView } from "../fixture/custom-views";
import type { FixtureModuleStore } from "../fixture/hooks";
import { bundleOf } from "../fixture/made/store";
import { fixtureModules } from "../fixture/registry";
import type { RecordState } from "../fixture/store";
import type { AssignmentTally } from "../fixture/thresholds";
import type { LockingConfiguration, RecordLock } from "../locking";
import type { MadeModule } from "../made-modules";
import type { ScoringRule } from "../scoring";
import type { Segmentation } from "../segmentation";
import type { TaxDefinition } from "../tax";
import type { Territory, TerritoryRun, TerritorySettings } from "../territories";
import type { AssignmentThreshold } from "../thresholds";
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
    made,
    views,
    currencies,
    links,
    taxes,
    locking,
    locks,
    booking,
    scoringRules,
    segmentations,
    territories,
    territorySettings,
    territoryRun,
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
  add("made_module", "", before?.made ?? NONE, made);
  add("view", "", before?.views ?? NONE, views);
  add("currency", "", before?.currencies ?? NONE, currencies);
  add("link", "", before?.links ?? NONE, links);
  add("tax", "", before?.taxes ?? NONE, taxes);
  add("locking", "", before?.locking ?? NONE, locking);
  add("lock", "", before?.locks ?? NONE, locks);
  add("booking", "", before?.booking ?? NONE, booking);
  add("scoring_rule", "", before?.scoringRules ?? NONE, scoringRules);
  add("segmentation", "", before?.segmentations ?? NONE, segmentations);
  // The first two change what people may see: the database raises the access version with them.
  add("territory", "", before?.territories ?? NONE, territories);
  add("territory_settings", "", before?.territorySettings ?? NONE, territorySettings);
  add("territory_run", "", before?.territoryRun ?? NONE, territoryRun);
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
    for (const [key, value] of next.values) {
      const previous = old.values.get(key);
      if (previous === value) continue;
      if (previous !== undefined && isDeepStrictEqual(previous, value)) {
        if (kind === "record") (next.values as Map<string, unknown>).set(key, previous);
        continue;
      }
      upserts.push({ kind, module, key, json: yield* encodeSteps(value) });
      yield;
    }
    for (const key of old.values.keys())
      if (!next.values.has(key)) deletes.push({ kind, module, key });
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

/** Rebuilds the state from its stored entries, given in insertion order. */
export function restoreState(entries: readonly StoredRecordEntry[]): RecordState {
  const state: RecordState = {
    // Modules added to the application after the organization was stored start empty.
    modules: new Map(
      Object.entries(fixtureModules).map(([name, bundle]) => [
        name,
        { records: new Map(), nextId: bundle.initialNextId } satisfies FixtureModuleStore,
      ]),
    ),
    history: new Map(),
    sequence: 0,
    deletions: new Map(),
    kanban: new Map(),
    customization: new Map(),
    made: new Map(),
    views: new Map(),
    currencies: new Map(),
    links: new Map(),
    taxes: new Map(),
    locking: new Map(),
    locks: new Map(),
    booking: new Map(),
    scoringRules: new Map(),
    segmentations: new Map(),
    territories: new Map(),
    territorySettings: new Map(),
    territoryRun: new Map(),
    thresholds: new Map(),
    cpqRules: new Map(),
    tallies: new Map(),
    blueprints: new Map(),
    blueprintRecords: new Map(),
    unitMarks: new Map(),
    events: new Map(),
  };
  const customization = new Map<string, StoredCustomization>();
  const made = new Map<string, MadeModule>();
  const views = new Map<string, CustomView>();
  const taxes = new Map<string, readonly TaxDefinition[]>();
  const booking = new Map<string, BookingPreferences>();
  const currencies = new Map<string, StoredCurrency>();
  const locking = new Map<string, LockingConfiguration>();
  const locks = new Map<string, RecordLock>();
  const scoringRules = new Map<string, ScoringRule>();
  const segmentations = new Map<string, Segmentation>();
  const territories = new Map<string, Territory>();
  const territorySettings = new Map<string, TerritorySettings>();
  const territoryRun = new Map<string, TerritoryRun>();
  const thresholds = new Map<string, AssignmentThreshold>();
  const cpqRules = new Map<string, CpqRule>();
  const tallies = new Map<string, AssignmentTally>();
  const blueprints = new Map<string, StoredBlueprint>();
  const blueprintRecords = new Map<string, BlueprintMembership>();
  const unitMarks = new Map<string, string>();
  for (const { kind, module, key, data } of entries) {
    const value = decodeValue(data);
    if (kind === "history") state.history.set(key, value as never);
    else if (kind === "deletion") state.deletions.set(key, value as never);
    else if (kind === "kanban") state.kanban.set(key, value as never);
    else if (kind === "customization") customization.set(key, value as StoredCustomization);
    else if (kind === "made_module") made.set(key, value as MadeModule);
    else if (kind === "view") views.set(key, value as CustomView);
    else if (kind === "currency") currencies.set(key, value as StoredCurrency);
    else if (kind === "link") state.links.set(key, value as never);
    else if (kind === "tax") taxes.set(key, value as readonly TaxDefinition[]);
    else if (kind === "locking") locking.set(key, value as LockingConfiguration);
    else if (kind === "lock") locks.set(key, value as RecordLock);
    else if (kind === "booking") booking.set(key, value as BookingPreferences);
    else if (kind === "scoring_rule") scoringRules.set(key, value as ScoringRule);
    else if (kind === "segmentation") segmentations.set(key, value as Segmentation);
    else if (kind === "territory") territories.set(key, value as Territory);
    else if (kind === "territory_settings") territorySettings.set(key, value as TerritorySettings);
    else if (kind === "territory_run") territoryRun.set(key, value as TerritoryRun);
    else if (kind === "threshold") thresholds.set(key, value as AssignmentThreshold);
    else if (kind === "cpq_rule") cpqRules.set(key, value as CpqRule);
    else if (kind === "assignment_tally") tallies.set(key, value as AssignmentTally);
    else if (kind === "blueprint") blueprints.set(key, value as StoredBlueprint);
    else if (kind === "blueprint_record") blueprintRecords.set(key, value as BlueprintMembership);
    else if (kind === "unit_mark") unitMarks.set(key, value as string);
    else if (kind === "event") state.events.set(key, value as never);
    else if (kind === "sequence") state.sequence = value as number;
    else {
      let store = state.modules.get(module);
      if (!store) {
        // Kept so that a later write does not drop rows of a module this version lacks.
        store = { records: new Map(), nextId: 1n };
        state.modules.set(module, store);
      }
      if (kind === "counters") Object.assign(store, value);
      else {
        const name = MODULE_MAPS[kind as ModuleKind];
        if (!name) throw new Error("Stored record state has an unknown entry kind.");
        store[name] ??= new Map() as never;
        (store[name] as Map<string, unknown>).set(
          key,
          kind === "record" || kind === "deleted_record" ? storedRecord(module, value) : value,
        );
      }
    }
  }
  for (const [name, entry] of made)
    if (!entry.deletedTime && !state.modules.has(name))
      state.modules.set(name, {
        records: new Map(),
        nextId: bundleOf(name)?.initialNextId ?? 1n,
      });
  return {
    ...state,
    customization,
    made,
    views,
    currencies,
    taxes,
    booking,
    scoringRules,
    segmentations,
    territories,
    territorySettings,
    territoryRun,
    thresholds,
    cpqRules,
    tallies,
    // Organizations from before blueprints get the samples too; a stored one wins.
    blueprints: withSamples(blueprints),
    blueprintRecords,
    unitMarks,
    locking,
    locks,
  };
}
