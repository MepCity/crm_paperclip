import type { CustomizationField } from "../../customization/types";
import type { FieldValue, RecordData } from "../contract";
import {
  currencyDecimals,
  PROPOSED_HOME_CURRENCY,
  recordCurrency,
  type StoredCurrency,
} from "../currencies";
import {
  DEAL_TEAM_FIELD,
  DEAL_TEAM_FIELD_ID,
  DEAL_TEAM_LIMITS,
  DEAL_TEAM_MODULE,
  type DealTeamSettings,
  listedAccess,
  OWNER_ROLE,
  type PreferredMember,
  type TeamAccess,
  type TeamLine,
  type TeamMember,
  teamLines,
  teamRows,
} from "../deal-team";
import type { HistoryChange, RecordHistoryEvent } from "../history";
import { sameValue } from "../same-value";
import type { SubformColumn, SubformRowChange } from "../subform";
import type { FixtureModuleStore } from "./hooks";
import { changedKeys } from "./versioned-map";

/** Server-only field of a deal: its team as it was entered. */
export const DEAL_TEAM_KEY = "$team";
export const TEAM_SETTINGS = "settings";

type Fields = Readonly<Record<string, FieldValue>>;
export interface DealTeamState {
  /** Under the key `settings`; no entry means that team selling was never used. */
  dealTeamSettings: ReadonlyMap<string, DealTeamSettings>;
  /** The team somebody adds to their deals at once, by the person. */
  preferredTeams: ReadonlyMap<string, readonly PreferredMember[]>;
  /** When somebody left the organization, by the person. */
  dealTeamsLeft: ReadonlyMap<string, string>;
  currencies: ReadonlyMap<string, StoredCurrency>;
}

export const activeTeams = (
  state: Pick<DealTeamState, "dealTeamSettings"> | undefined,
): DealTeamSettings | undefined => {
  const settings = state?.dealTeamSettings.get(TEAM_SETTINGS);
  return settings?.active ? settings : undefined;
};

const NOBODY: readonly TeamMember[] = [];
export const storedTeam = (fields: Fields): readonly TeamMember[] =>
  (fields[DEAL_TEAM_KEY] as unknown as { members: readonly TeamMember[] } | null | undefined)
    ?.members ?? NOBODY;
export const teamValue = (members: readonly TeamMember[]): FieldValue =>
  ({ members }) as unknown as FieldValue;

export const ownerOf = (fields: Fields): string | null => {
  const owner = fields.Owner;
  if (typeof owner === "string") return owner;
  return owner && typeof owner === "object" && "id" in owner ? String(owner.id) : null;
};

/** Who left the organization keeps their share, but coming back does not open the deal again. */
export const hasLeft = (
  state: Pick<DealTeamState, "dealTeamsLeft">,
  { user, at }: Pick<TeamMember, "user" | "at">,
): boolean => {
  const left = state.dealTeamsLeft.get(user);
  return left !== undefined && at <= left;
};

/**
 * The access a deal gives to somebody of its team. A stored deal has the team itself; one that was
 * read has the rows, which are there only while team selling is on.
 */
export const teamAccess =
  (state: Pick<DealTeamState, "dealTeamSettings" | "dealTeamsLeft">, userId: string) =>
  (module: string, fields: Fields): TeamAccess | null => {
    if (module !== DEAL_TEAM_MODULE || !activeTeams(state)) return null;
    if (!Object.hasOwn(fields, DEAL_TEAM_KEY)) return listedAccess(module, fields, userId);
    const member = storedTeam(fields).find(({ user }) => user === userId);
    return member && !hasLeft(state, member) ? member.access : null;
  };

/** The currency a deal is in and its decimals. */
export function dealCurrency(state: Pick<DealTeamState, "currencies">, fields: Fields) {
  const code = recordCurrency(fields);
  const home =
    [...state.currencies.values()].find(({ isBase }) => isBase) ?? PROPOSED_HOME_CURRENCY;
  const found = code ? state.currencies.get(code) : home;
  return {
    code: code ?? home.isoCode,
    places: found?.decimalPlaces ?? currencyDecimals(code ?? home.isoCode),
  };
}

export const linesOf = (
  state: Pick<DealTeamState, "currencies" | "dealTeamsLeft">,
  settings: DealTeamSettings,
  fields: Fields,
): TeamLine[] =>
  teamLines({
    splits: settings.splits,
    members: storedTeam(fields).map((item) =>
      hasLeft(state, item) ? { ...item, access: "none" } : item,
    ),
    owner: ownerOf(fields),
    amount: typeof fields.Amount === "number" ? fields.Amount : null,
    places: dealCurrency(state, fields).places,
  });

const known = new WeakMap<Fields, { basis: readonly unknown[]; rows: FieldValue }>();
/**
 * The rows of the read-only field, worked out once until something they depend on changes. The
 * team is that of `stored`, for a deal that was read before without it.
 */
export function rowsOfTeam(
  state: Pick<DealTeamState, "currencies" | "dealTeamsLeft">,
  settings: DealTeamSettings,
  fields: Fields,
  stored: Fields = fields,
): FieldValue {
  const team = (fields[DEAL_TEAM_KEY] ?? stored[DEAL_TEAM_KEY] ?? null) as FieldValue;
  const basis = [
    ...[settings, state.currencies, state.dealTeamsLeft, team, ownerOf(fields)],
    ...[fields.Amount, recordCurrency(fields)],
  ];
  const found = known.get(fields);
  if (found?.basis.every((part, index) => part === basis[index])) return found.rows;
  const rows = teamRows(linesOf(state, settings, { ...fields, [DEAL_TEAM_KEY]: team }));
  known.set(fields, { basis, rows });
  return rows;
}

const fieldLists = new WeakMap<DealTeamSettings, readonly CustomizationField[]>();
const choice = (storedValue: string, displayValue: string) => ({ storedValue, displayValue });
/** The field of deals that lists the team; reports read it like any other list of rows. */
export function dealTeamFields(settings: DealTeamSettings): readonly CustomizationField[] {
  let fields = fieldLists.get(settings);
  if (!fields) {
    const columns: SubformColumn[] = [
      { apiName: "Member", label: "Team Member", dataType: "ownerlookup" },
      {
        ...{ apiName: "Team_Role", label: "Team Role", dataType: "picklist" },
        picklist: [
          choice(OWNER_ROLE, "Deal Owner"),
          ...settings.roles.map(({ id, name }) => choice(id, name)),
        ],
      },
      {
        ...{ apiName: "Team_Access", label: "Team Access", dataType: "picklist" },
        picklist: [
          choice("read", "Read Only"),
          choice("read_write", "Read/Write"),
          choice("none", "No Access"),
        ],
      },
      {
        ...{ apiName: "Split_Type", label: "Split Type", dataType: "picklist" },
        // Only those that are on: forecasts and conditions offer what is here.
        picklist: [
          ...(settings.splits.revenue ? [choice("revenue", "Revenue Split")] : []),
          ...(settings.splits.overlay ? [choice("overlay", "Overlay Split")] : []),
        ],
      },
      {
        ...{ apiName: "Split_Percentage", label: "Split Percentage", dataType: "double" },
        ...{ decimalPlaces: 2, percent: true },
      },
      { apiName: "Split_Amount", label: "Split Amount", dataType: "currency", decimalPlaces: 2 },
    ];
    fields = [
      {
        ...{ id: DEAL_TEAM_FIELD_ID, lifecycle: "active", apiName: DEAL_TEAM_FIELD },
        ...{ label: "Deal Team", dataType: "subform", required: false, readOnly: true },
        ...{ unique: false, massUpdate: false, acceptsJsonArray: true },
        subform: {
          ...{ type: "standard", columns, reorder: false, system: true },
          maxRows: DEAL_TEAM_LIMITS.members * 2 + 1,
        },
        views: { view: true, create: false, edit: false, quickCreate: false },
      },
    ];
    fieldLists.set(settings, fields);
  }
  return fields;
}

type Modules = ReadonlyMap<string, FixtureModuleStore>;

/**
 * The owner has a row of their own, so whoever becomes the owner leaves the team; their share goes
 * back to the owner with that.
 */
export function settleOwners(
  before: Modules,
  after: Modules,
  writable: () => Map<string, RecordData>,
  /** Whether the organization has a field of its own called like the rows. */
  named = false,
): void {
  const old = before.get(DEAL_TEAM_MODULE)?.records;
  const current = after.get(DEAL_TEAM_MODULE)?.records;
  if (!current || old === current) return;
  for (const id of changedKeys(old, current) ?? [...current.keys()]) {
    const record = current.get(id);
    if (!record || record === old?.get(id)) continue;
    const members = storedTeam(record.fields);
    const owner = ownerOf(record.fields);
    // The rows are worked out and never stored: nothing written may pass for them.
    const written = !named && Object.hasOwn(record.fields, DEAL_TEAM_FIELD);
    if (!written && !members.some(({ user }) => user === owner)) continue;
    const fields: Record<string, FieldValue> = { ...record.fields };
    if (written) delete fields[DEAL_TEAM_FIELD];
    if (members.length)
      fields[DEAL_TEAM_KEY] = teamValue(members.filter(({ user }) => user !== owner));
    writable().set(id, { ...record, fields });
  }
}

/** What changed in the team, for the timeline of the deal. Amounts are left out. */
export function teamChange(
  before: Fields,
  after: Fields,
  settings: DealTeamSettings | undefined,
): HistoryChange | null {
  const [old, next] = [storedTeam(before), storedTeam(after)];
  if (old === next || sameValue(before[DEAL_TEAM_KEY] ?? null, after[DEAL_TEAM_KEY] ?? null))
    return null;
  const roleOf = (item: TeamMember) =>
    settings?.roles.find(({ id }) => id === item.role)?.name ?? null;
  const row = (
    kind: SubformRowChange["kind"],
    item: TeamMember,
    index: number,
  ): SubformRowChange => ({ kind, number: index + 1, title: roleOf(item), user: item.user });
  const rows: SubformRowChange[] = [
    ...old.flatMap((item, index) =>
      next.some(({ user }) => user === item.user) ? [] : [row("removed", item, index)],
    ),
    ...next.flatMap((item, index): SubformRowChange[] => {
      const was = old.find(({ user }) => user === item.user);
      if (!was)
        return [{ ...row("added", item, index), access: { old: "none", new: item.access } }];
      if (sameValue(was as never, item as never)) return [];
      return [
        {
          ...row("changed", item, index),
          ...(was.access === item.access ? {} : { access: { old: was.access, new: item.access } }),
        },
      ];
    }),
  ];
  return rows.length
    ? {
        ...{ apiName: DEAL_TEAM_FIELD, label: "Deal Team", dataType: "subform" },
        ...{ old: null, new: null, oldDisplay: null, newDisplay: null, rows },
      }
    : null;
}

/** Tells the changes of teams: with the entry of the same write where there is one. */
export function teamHistory(
  before: Modules,
  after: Modules,
  settings: DealTeamSettings | undefined,
  events: RecordHistoryEvent[],
  entry: (id: string) => RecordHistoryEvent,
): void {
  const old = before.get(DEAL_TEAM_MODULE)?.records;
  const current = after.get(DEAL_TEAM_MODULE)?.records;
  if (!old || !current || old === current) return;
  for (const id of changedKeys(old, current) ?? [...current.keys()]) {
    const [was, is] = [old.get(id), current.get(id)];
    if (!was || !is || was === is) continue;
    const change = teamChange(was.fields, is.fields, settings);
    if (!change) continue;
    const index = events.findIndex(
      ({ stream }) => stream.module === DEAL_TEAM_MODULE && stream.recordId === id,
    );
    const known = events[index];
    if (known) events[index] = { ...known, changes: [...known.changes, change] };
    else events.push({ ...entry(id), changes: [change] });
  }
}
