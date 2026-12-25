import { criteriaTree } from "../../automation/model";
import { DEFAULT_ORGANIZATION_TIME_ZONE } from "../../format";
import type { Criteria, FieldDefinition, FieldValue, RecordData } from "../contract";
import { isJsonObject } from "../json";
import { sameValue } from "../same-value";
import { isStored } from "../scoring";
import {
  childrenOf,
  isTerritoryModule,
  type RecordTerritory,
  TERRITORY_FIELD,
  TERRITORY_MODULES,
  type Territory,
  type TerritoryModule,
  type TerritoryRuleModule,
  type TerritoryRun,
  type TerritorySettings,
  territoriesAbove,
  territoryFieldIn,
  territoryLimit,
} from "../territories";
import type { FixtureModuleStore } from "./hooks";
import { matches } from "./query";
import type { FixtureModuleBundle } from "./registry";
import { rowsByParent } from "./rollups";
import { changedKeys } from "./versioned-map";

/** Server-only field: which territories were given by hand, and which rules gave the others. */
export const TERRITORY_KEY = "$territories";
export interface ManualTerritory {
  id: string;
  by: string;
  at: string;
}
export interface TerritoryMarks {
  /** The revision of the rules this record was last changed by. */
  rev: number;
  manual: readonly ManualTerritory[];
}

type Modules = ReadonlyMap<string, FixtureModuleStore>;
type Fields = Readonly<Record<string, FieldValue>>;
export interface TerritoryState {
  modules: Modules;
  /** Every territory by id. Without `settings` the feature was never used. */
  territories: ReadonlyMap<string, Territory>;
  territorySettings: ReadonlyMap<string, TerritorySettings>;
  territoryRun: ReadonlyMap<string, TerritoryRun>;
}
export const SETTINGS = "settings";
export const RUN = "run";

export const activeTerritories = (
  state: Pick<TerritoryState, "territorySettings"> | undefined,
): TerritorySettings | undefined => {
  const settings = state?.territorySettings.get(SETTINGS);
  return settings?.active ? settings : undefined;
};

const NO_MANUAL: readonly ManualTerritory[] = [];
const NO_IDS: readonly string[] = [];
export const territoryMarks = (fields: Fields): TerritoryMarks =>
  (fields[TERRITORY_KEY] as unknown as TerritoryMarks | undefined) ?? { rev: 0, manual: NO_MANUAL };
const idsIn = (value: FieldValue | undefined): readonly string[] =>
  Array.isArray(value) ? (value as readonly string[]) : NO_IDS;

const namesIn = (tree: Criteria): readonly string[] =>
  "group" in tree ? tree.group.flatMap(namesIn) : [tree.field];
type Test = (record: RecordData) => boolean;
/** What was worked out from one set of territories; a change replaces the set. */
interface Plan {
  children: ReturnType<typeof childrenOf<Territory>>;
  above: Map<string, readonly Territory[]>;
  /** By the module's field list, which a new definition replaces. */
  tests: WeakMap<readonly FieldDefinition[], ReadonlyMap<string, Test | null>>;
  read: Map<TerritoryRuleModule, ReadonlySet<string>>;
  /** The zone the tests read days in. */
  timeZone?: string;
}
const plans = new WeakMap<TerritoryState["territories"], Plan>();
function planOf(territories: TerritoryState["territories"]): Plan {
  let plan = plans.get(territories);
  if (!plan) {
    plan = {
      children: childrenOf(territories.values()),
      above: new Map(),
      tests: new WeakMap(),
      read: new Map(),
    };
    plans.set(territories, plan);
  }
  return plan;
}

/** The module with the names of deleted territories too, for what the history tells. */
export function withFormerNames<Bundle extends FixtureModuleBundle>(
  bundle: Bundle,
  settings: TerritorySettings | undefined,
): Bundle {
  const former = Object.entries(settings?.former ?? {});
  if (!former.length || !isTerritoryModule(bundle.metadata.apiName)) return bundle;
  const name = territoryFieldIn(bundle.metadata.fields);
  const fields = bundle.metadata.fields.map((field) =>
    field.apiName === name
      ? {
          ...field,
          picklist: [
            ...(field.picklist ?? []),
            ...former.map(([storedValue, displayValue]) => ({ storedValue, displayValue })),
          ],
        }
      : field,
  );
  return { ...bundle, metadata: { ...bundle.metadata, fields } };
}

const linked = (value: FieldValue | undefined, module: string): string | undefined =>
  isJsonObject(value) && value.module === module && typeof value.id === "string"
    ? value.id
    : undefined;
/** Whose change moves a record that has no rule of its own, or that several territories fit. */
const FOLLOWED = ["Owner", "Created_By", "Account_Name", "Contact_Name"] as const;

/** Records work out stale assignments once, until the rules or the records change again. */
const checked = new WeakMap<
  Fields,
  { territories: unknown; settings: unknown; modules: unknown; ids: readonly string[] }
>();

/**
 * Decides which territories a record is in. The outcome is stored in the record. While changed
 * rules still run over the stored records, an assignment that they could have ended is worked out
 * again when it is read, so a right never outlives the rule that gave it.
 */
export function territoryEngine(
  state: TerritoryState,
  fieldsOf: (module: string) => readonly FieldDefinition[],
  /** Whether a write is changing the records right now, so nothing may be remembered. */
  writing: () => boolean = () => false,
) {
  const settings = () => activeTerritories(state);
  const names = new WeakMap<readonly FieldDefinition[], string>();
  /** What the field is called in the module. */
  const fieldOf = (module: string): string => {
    const fields = fieldsOf(module);
    let name = names.get(fields);
    if (name === undefined) {
      name = territoryFieldIn(fields) ?? TERRITORY_FIELD;
      names.set(fields, name);
    }
    return name;
  };
  /** The territories a stored record was given. */
  const givenIds = (module: string, fields: Fields | undefined): readonly string[] => {
    const name = fieldOf(module);
    if (!fields || name === TERRITORY_FIELD || Object.hasOwn(fields, name))
      return idsIn(fields?.[name]);
    // Given before the field had to step aside for one of the organization.
    return Object.hasOwn(fields, TERRITORY_KEY)
      ? idsIn(fields[TERRITORY_FIELD]).filter((id) => state.territories.has(id))
      : NO_IDS;
  };
  const plan = () => planOf(state.territories);

  const testsOf = (module: TerritoryRuleModule): ReadonlyMap<string, Test | null> => {
    const fields = fieldsOf(module);
    const timeZone = settings()?.timeZone ?? DEFAULT_ORGANIZATION_TIME_ZONE;
    const own = plan();
    if (own.timeZone !== timeZone) {
      own.tests = new WeakMap();
      own.timeZone = timeZone;
    }
    const { tests } = own;
    let known = tests.get(fields);
    if (!known) {
      const byName = new Map(fields.map((field) => [field.apiName, field]));
      // Rules depend on stored values only, so an assignment changes when its record does.
      const runtime = { userId: "", now: new Date(0), timeZone };
      known = new Map(
        [...state.territories.values()].map((territory): [string, Test | null] => {
          const tree = criteriaTree(territory.rules[module]);
          if (!tree) return [territory.id, null];
          // A condition on a field that is gone or calculated by now meets nothing.
          const usable = namesIn(tree).every((name) => isStored(byName.get(name)));
          return [territory.id, (record) => usable && matches(record, tree, runtime, byName)];
        }),
      );
      tests.set(fields, known);
    }
    return known;
  };
  const readBy = (module: TerritoryRuleModule): ReadonlySet<string> => {
    const { read } = plan();
    let known = read.get(module);
    if (!known) {
      known = new Set(
        [...state.territories.values()].flatMap(({ rules }) =>
          (rules[module]?.rows ?? []).map(({ field }) => field),
        ),
      );
      read.set(module, known);
    }
    return known;
  };
  const aboveOf = (id: string): readonly Territory[] => {
    const { above } = plan();
    const known = above.get(id) ?? territoriesAbove(state.territories, id);
    above.set(id, known);
    return known;
  };

  /** Whether the module has rules of its own right now. */
  const hasRules = (module: TerritoryModule): boolean => {
    const now = settings();
    return (
      module === "Accounts" ||
      (module === "Leads" && now?.leadRules === true) ||
      (module === "Deals" && now?.dealRules === true)
    );
  };
  const ruled = (module: TerritoryModule) =>
    hasRules(module) ? (module as TerritoryRuleModule) : undefined;
  /** The lowest territories whose rule and every rule above it fit; one without a rule lets pass. */
  const fitting = (module: TerritoryRuleModule, record: RecordData): string[] => {
    const tests = testsOf(module);
    const { children } = plan();
    const walk = (parent: string | null): string[] =>
      (children.get(parent) ?? []).flatMap(({ id }) => {
        const test = tests.get(id);
        if (test && !test(record)) return [];
        const below = walk(id);
        return below.length || !test ? below : [id];
      });
    return walk(null);
  };
  /**
   * One of several: the one the record is in already, else the only one its owner works in, else
   * the only one of its creator, else none.
   */
  const oneOf = (
    module: string,
    candidates: readonly string[],
    fields: Fields,
  ): readonly string[] => {
    if (candidates.length < 2) return candidates;
    const kept = givenIds(module, fields).find((id) => candidates.includes(id));
    if (kept) return [kept];
    for (const user of [fields.Owner, fields.Created_By]) {
      const own = candidates.filter((id) => {
        const territory = state.territories.get(id);
        return (
          typeof user === "string" &&
          (territory?.managerId === user || territory?.memberIds.includes(user))
        );
      });
      if (own.length === 1) return own;
    }
    return NO_IDS;
  };
  const storedIds = (module: TerritoryModule, id: string | undefined): readonly string[] => {
    const record = id === undefined ? undefined : state.modules.get(module)?.records.get(id);
    return record ? territoriesOf(module, record.fields) : NO_IDS;
  };
  const byRules = (module: TerritoryModule, record: RecordData): readonly string[] => {
    const { fields } = record;
    const own = ruled(module);
    if (own) {
      const found = fitting(own, record);
      return module === "Deals" ? oneOf(module, found, fields) : found;
    }
    if (module === "Leads") return NO_IDS;
    const account = () => storedIds("Accounts", linked(fields.Account_Name, "Accounts"));
    if (module === "Contacts") return oneOf(module, account(), fields);
    const contact = storedIds("Contacts", linked(fields.Contact_Name, "Contacts"));
    return oneOf(module, contact.length ? contact : account(), fields);
  };
  /** By hand first; the rules fill what is left. */
  const assigned = (module: TerritoryModule, record: RecordData): readonly string[] => {
    const manual = territoryMarks(record.fields)
      .manual.map(({ id }) => id)
      .filter((id) => state.territories.has(id));
    const limit = territoryLimit(module);
    if (manual.length >= limit) return manual;
    const found = byRules(module, record).filter((id) => !manual.includes(id));
    return [...found.slice(0, limit - manual.length), ...manual];
  };

  /** The revision of the rules that the stored territories of this record are known to fit. */
  const settledFor = (fields: Fields): number =>
    Math.max(territoryMarks(fields).rev, state.territoryRun.get(RUN)?.settled ?? 0);
  /** Whether rules changed after `base` could have ended an assignment that they once made. */
  const outdated = (
    module: TerritoryModule,
    fields: Fields,
    ids: readonly string[],
    now: TerritorySettings,
    base: number,
  ): boolean => {
    const { manual } = territoryMarks(fields);
    const automatic = ids.filter((id) => !manual.some((mark) => mark.id === id));
    if (!automatic.length) return false;
    const own = ruled(module);
    if (!own) return true;
    if (module !== "Accounts")
      if ((module === "Leads" ? now.leadsChangedAt : now.dealsChangedAt) > base) return true;
    const tests = testsOf(own);
    const record = { id: String(fields.id ?? ""), fields } as RecordData;
    const fits = (territory: Territory) => tests.get(territory.id)?.(record) !== false;
    return automatic.some((id) => {
      const territory = state.territories.get(id);
      if (!territory || !tests.get(id)) return true;
      if (territory.changedAt > base && ![territory, ...aboveOf(id)].every(fits)) return true;
      return (plan().children.get(id) ?? []).some(
        (child) => child.changedAt > base && (!tests.get(child.id) || fits(child)),
      );
    });
  };

  /** The territories that count for this stored record right now. */
  const territoriesOf = (module: string, fields: Fields): readonly string[] => {
    const now = settings();
    if (!now || !isTerritoryModule(module)) return NO_IDS;
    const stored = givenIds(module, fields);
    // A record that was read already carries what was worked out for its reader.
    if (!stored.length || !Object.hasOwn(fields, TERRITORY_KEY)) return stored;
    const ids = stored.every((id) => state.territories.has(id))
      ? stored
      : stored.filter((id) => state.territories.has(id));
    const base = settledFor(fields);
    if (now.rulesRevision <= base) return ids;
    const { modules, territories } = state;
    const known = writing() ? undefined : checked.get(fields);
    if (
      known?.territories === territories &&
      known.settings === now &&
      (module === "Accounts" || known.modules === modules)
    )
      return known.ids;
    const fresh = outdated(module, fields, ids, now, base)
      ? assigned(module, { id: String(fields.id ?? ""), fields } as RecordData)
      : ids;
    if (!writing()) checked.set(fields, { territories, settings: now, modules, ids: fresh });
    return fresh;
  };

  /**
   * Gives the records of a commit their territories, and those that follow them theirs. `again`
   * names records to work out although nothing about them changed.
   */
  const settle = ({
    before,
    writable,
    again,
  }: {
    before: Modules;
    writable: (module: string) => Map<string, RecordData>;
    again?: { module: string; ids: readonly string[] };
  }): void => {
    const now = settings();
    if (!now) return;
    const due = new Map<TerritoryModule, Set<string>>(
      TERRITORY_MODULES.map((module) => [module, new Set()]),
    );
    if (again && isTerritoryModule(again.module))
      due.set(again.module, new Set(again.ids.filter((id) => writable(again.module).has(id))));
    /** Those that named the record before this commit; what the commit changed is due itself. */
    const follow = (module: TerritoryModule, field: string, parent: string, id: string) => {
      const rows = before.get(module)?.records;
      for (const row of (rows && rowsByParent(rows, field, parent).get(id)) ?? [])
        due.get(module)?.add(row.id);
    };
    const moved = (module: TerritoryModule, id: string) => {
      if (module === "Accounts") follow("Contacts", "Account_Name", module, id);
      if (module === "Accounts") follow("Deals", "Account_Name", module, id);
      if (module === "Contacts") follow("Deals", "Contact_Name", module, id);
    };
    for (const module of TERRITORY_MODULES) {
      const targets = due.get(module) as Set<string>;
      const old = before.get(module)?.records;
      const current = state.modules.get(module)?.records;
      if (!current) continue;
      if (old !== current) {
        const own = ruled(module);
        const read = [...FOLLOWED, TERRITORY_KEY, ...(own ? readBy(own) : [])];
        const changed = changedKeys(old, current);
        for (const id of changed ?? current.keys()) {
          const record = current.get(id);
          const was = old?.get(id);
          if (
            record &&
            was !== record &&
            (!was ||
              read.some(
                (name) => !sameValue(was.fields[name] ?? null, record.fields[name] ?? null),
              ))
          )
            targets.add(id);
        }
        for (const id of changed ?? old?.keys() ?? [])
          if (!current.has(id) && givenIds(module, old?.get(id)?.fields).length) moved(module, id);
      }
      for (const id of targets) {
        const record = state.modules.get(module)?.records.get(id);
        if (!record) continue;
        const stored = givenIds(module, record.fields);
        const next = assigned(module, record);
        const same = stored.length === next.length && next.every((one) => stored.includes(one));
        if (!same) {
          const marks: TerritoryMarks = {
            rev: now.rulesRevision,
            manual: territoryMarks(record.fields).manual.filter((mark) =>
              state.territories.has(mark.id),
            ),
          };
          writable(module).set(id, {
            ...record,
            fields: {
              ...record.fields,
              [fieldOf(module)]: next.length ? (next as FieldValue) : null,
              [TERRITORY_KEY]: marks as unknown as FieldValue,
            },
          });
        }
        if (!same || (!old?.has(id) && next.length)) moved(module, id);
      }
    }
  };

  /** The territories of a stored record with how each one came to it. */
  const describe = (module: string, record: RecordData): Omit<RecordTerritory, "removable">[] => {
    const { manual } = territoryMarks(record.fields);
    return territoriesOf(module, record.fields).flatMap((id) => {
      const mark = manual.find((item) => item.id === id);
      const name = state.territories.get(id)?.name;
      return name === undefined
        ? []
        : [
            {
              id,
              name,
              assigned: mark ? ("manually" as const) : ("automatically" as const),
              assignedBy: mark?.by ?? null,
              assignedAt: mark?.at ?? null,
            },
          ];
    });
  };

  return { settings, fieldOf, territoriesOf, settle, describe };
}
