import { withSamples } from "../../blueprints/samples";
import { errorText, NotFoundError } from "../../errors";
import { seedAutoNumbers } from "./auto-number";
import { fixtureHistoryStore } from "./history-store";
import type { FixtureHookContext, FixtureModuleStore } from "./hooks";
import { seedKanbanViews } from "./kanban-views";
import { fixtureModules } from "./registry";
import type { RecordState } from "./store";
import { relatedFilterHistory } from "./system-filter-history";

/** First state of an organization; `demo` adds the synthetic records owned by `userId`. */
export function createSeedState(userId: string, now: Date, demo = true): RecordState {
  const state: RecordState = {
    modules: new Map(
      Object.entries(fixtureModules).map(([name, bundle]) => [
        name,
        {
          records: new Map(
            (demo ? bundle.generateSeed(now) : []).map((record, index) => [
              record.id,
              {
                ...record,
                fields: {
                  ...record.fields,
                  // Internal lock state is separate from exported module fields.
                  ...(["Calls", "Events", "Campaigns"].includes(name)
                    ? { Locked__s: index === 125 }
                    : {}),
                  ...(bundle.metadata.fields.some((field) => field.apiName === "Owner")
                    ? { Owner: userId }
                    : {}),
                  Created_By: userId,
                  Modified_By: userId,
                },
              },
            ]),
          ),
          nextId: bundle.initialNextId,
        } satisfies FixtureModuleStore,
      ]),
    ),
    history: new Map(),
    sequence: 0,
    deletions: new Map(),
    kanban: seedKanbanViews(userId),
    customization: new Map(),
    globalSets: new Map(),
    made: new Map(),
    views: new Map(),
    currencies: new Map(),
    links: new Map(),
    // No entry: the organisation follows the default rates until it saves its own.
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
    blueprints: withSamples(),
    blueprintRecords: new Map(),
    unitMarks: new Map(),
    events: new Map(),
  };
  const seedContext: FixtureHookContext = {
    registeredModules: Object.keys(fixtureModules),
    moduleStore: (module) => {
      const moduleState = state.modules.get(module);
      if (!moduleState) throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
      return moduleState;
    },
  };
  for (const [name, bundle] of Object.entries(fixtureModules)) {
    if (bundle.autoNumberField)
      seedAutoNumbers(seedContext.moduleStore(name), bundle.autoNumberField);
    if (demo) bundle.afterSeed?.(seedContext);
  }
  // Seeded notes get their parent-stream row up front, as if created through the service.
  const notes = state.modules.get("Notes");
  const seedEvents = relatedFilterHistory(
    new Map(),
    state.modules,
    [],
    {
      sequence: 0,
      occurredAt: new Date(0).toISOString(),
      actor: { id: "system", name: "System" },
      source: "manual",
    },
    "seed",
  )
    .filter((event) => event.kind === "note_added")
    .map((event) => {
      // Date the row at the note's own creation so seeds never count as recent activity.
      const created = notes?.records.get(event.subject.recordId)?.fields.Created_Time;
      const at = typeof created === "string" ? Date.parse(created) : Number.NaN;
      return { ...event, occurredAt: new Date(Number.isNaN(at) ? 0 : at).toISOString() };
    });
  if (seedEvents.length) fixtureHistoryStore(state.history).appendBatch(seedEvents);
  return state;
}
