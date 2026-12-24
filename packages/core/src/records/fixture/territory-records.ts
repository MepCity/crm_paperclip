import { type ErrorText, errorText, ForbiddenError, ValidationError } from "../../errors";
import type { RecordAccessChecker } from "../access-policy";
import type { FieldValue, RecordData } from "../contract";
import {
  isTerritoryModule,
  type RecordTerritories,
  type RecordTerritoryService,
  type TerritoryChoice,
  territoryLimit,
  territoryTree,
} from "../territories";
import type { FixtureStore } from "./store";
import { type TerritoryMarks, type territoryEngine, territoryMarks } from "./territories";

const refuse = (text: ErrorText) => new ValidationError({ territories: [text] });
const missing = () => refuse(errorText("territoryMissing", "Territory not found."));

/** Records and their territories by hand (ADR 0040). */
export function fixtureTerritoryRecords(deps: {
  engine: ReturnType<typeof territoryEngine>;
  state: Pick<FixtureStore, "territories">;
  system: boolean;
  access: () => Promise<RecordAccessChecker | undefined>;
  userId: string;
  now: () => Date;
  record: (module: string, id: string) => RecordData;
  assertReadable: (module: string, id: string) => Promise<void>;
  assertEditable: (module: string, ids: readonly string[]) => Promise<void>;
  /** Everything but the level of the record itself: no lock and no approval. */
  writable: (module: string, record: RecordData) => boolean;
  /** Whether the caller may edit the record without what others shared with them. */
  editsAlone: (module: string, record: RecordData) => boolean;
  write: (
    module: string,
    ids: readonly string[],
    marks: (record: RecordData) => FieldValue,
  ) => unknown;
  settle: (module: string, ids: readonly string[]) => unknown;
}): RecordTerritoryService & {
  settle(module: string, ids: readonly string[]): Promise<void>;
} {
  const { engine, state } = deps;
  const on = (module: string) => engine.settings() !== undefined && isTerritoryModule(module);
  const mayWrite = (acc: RecordAccessChecker | undefined, module: string) =>
    !acc ||
    (acc.can(module, "edit") &&
      !acc.hiddenFields(module).has(engine.fieldOf(module)) &&
      !acc.readOnlyFields(module).has(engine.fieldOf(module)));
  const all = (acc: RecordAccessChecker | undefined, module: string): TerritoryChoice[] => {
    if (!on(module) || acc?.hiddenFields(module).has(engine.fieldOf(module))) return [];
    const writes = mayWrite(acc, module);
    return territoryTree(state.territories.values()).map(({ node: { id, name }, depth }) => ({
      ...{ id, name, depth },
      assignable: writes && (!acc || acc.managesTerritory(id)),
    }));
  };
  return {
    async of(module, id): Promise<RecordTerritories | null> {
      if (!on(module)) return null;
      await deps.assertReadable(module, id);
      const acc = await deps.access();
      if (acc?.hiddenFields(module).has(engine.fieldOf(module))) return null;
      const record = deps.record(module, id);
      const open =
        mayWrite(acc, module) && deps.editsAlone(module, record) && deps.writable(module, record);
      const assigned = engine.describe(module, record).map((item) => ({
        ...item,
        removable: open && item.assigned === "manually" && (!acc || acc.managesTerritory(item.id)),
      }));
      return {
        assigned,
        choices: open
          ? all(acc, module).flatMap(({ assignable, ...choice }) =>
              assignable && !assigned.some(({ id }) => id === choice.id) ? [choice] : [],
            )
          : [],
        limit: territoryLimit(module),
      };
    },
    async choices(module) {
      return all(await deps.access(), module);
    },
    async assign(module, ids, { add = [], remove = [] }) {
      if (!on(module)) throw missing();
      const targets = [...new Set(ids)];
      await deps.assertEditable(module, targets);
      const acc = await deps.access();
      if (!mayWrite(acc, module)) throw new ForbiddenError(undefined, "permission_denied");
      const wanted = [...new Set(add)];
      const unwanted = new Set(remove);
      if (!wanted.length && !unwanted.size) throw missing();
      const check = () => {
        for (const id of [...wanted, ...unwanted]) {
          if (!state.territories.has(id)) throw missing();
          if (acc && !acc.managesTerritory(id))
            throw new ForbiddenError(undefined, "permission_denied");
        }
      };
      check();
      const limit = territoryLimit(module);
      const at = deps.now().toISOString();
      await deps.write(module, targets, (record) => {
        // Again inside the write: the territories can have changed while this one waited.
        check();
        const marks = territoryMarks(record.fields);
        const current = engine.territoriesOf(module, record.fields);
        const manual = marks.manual.filter(({ id }) => state.territories.has(id));
        const byHand = new Set(manual.map(({ id }) => id));
        if ([...unwanted].some((id) => current.includes(id) && !byHand.has(id)))
          throw refuse(
            errorText(
              "territoryAutomatic",
              "A territory that a rule assigned cannot be removed by hand.",
            ),
          );
        const kept = manual.filter(({ id }) => !unwanted.has(id));
        const added = wanted.filter((id) => !current.includes(id) && !byHand.has(id));
        // The one territory of a deal gives way to the one chosen by hand.
        const rest = limit === 1 ? 0 : current.filter((id) => !byHand.has(id)).length;
        if (added.length && kept.length + added.length + rest > limit)
          throw refuse(
            errorText("territoryLimit", `A record can be in at most ${limit} territories.`, {
              max: limit,
            }),
          );
        const next: TerritoryMarks = {
          rev: marks.rev,
          manual: [...kept, ...added.map((id) => ({ id, by: deps.userId, at }))],
        };
        return next as unknown as FieldValue;
      });
    },
    async settle(module, ids) {
      if (!deps.system) throw new ForbiddenError(undefined, "permission_denied");
      if (on(module)) await deps.settle(module, ids);
    },
  };
}
