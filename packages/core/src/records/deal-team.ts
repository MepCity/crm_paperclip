import { z } from "zod";
import type { FieldDefinition, FieldValue, RecordData } from "./contract";
import { Decimal, percentOf } from "./decimal";
import { type SubformRow, subformRows } from "./subform";

/** Team selling and deal splits (ADR 0049). Client-safe. */
export const DEAL_TEAM_MODULE = "Deals";
/**
 * The read-only field of deals that lists the team and its shares, a row for each. The ending keeps
 * it apart from a field of an organization that is called "Deal Team".
 */
export const DEAL_TEAM_FIELD = "Deal_Team__s";
export const DEAL_TEAM_FIELD_ID = `system:${DEAL_TEAM_FIELD}`;
/** Stands for the owner in the column of the role. */
export const OWNER_ROLE = "owner";

export const SPLIT_KINDS = ["revenue", "overlay"] as const;
export type SplitKind = (typeof SPLIT_KINDS)[number];
/** What the shares of one deal, and the defaults of all roles, may add up to, in percent. */
export const SPLIT_LIMITS: Readonly<Record<SplitKind, number>> = { revenue: 100, overlay: 1000 };
export const TEAM_ACCESS = ["read", "read_write"] as const;
export type TeamAccess = (typeof TEAM_ACCESS)[number];

export const DEAL_TEAM_LIMITS = { roles: 50, members: 50, name: 100, amount: 1e13 } as const;
/** Decimals of a percent somebody enters. */
const PERCENT_PLACES = 2;
/** Decimals of a percent worked out from an amount, so that the amount comes back to the cent. */
const EXACT_PLACES = 12;

const id = z.string().min(1).max(100);
const percent = (max: number) =>
  z
    .number()
    .min(0)
    .max(max)
    .refine((value) => Decimal.of(value).round(PERCENT_PLACES) === value);

export const dealTeamSettingsSchema = z.strictObject({
  layoutIds: z.array(id).min(1).max(20),
  /** In the order of the lists they are chosen from. */
  roles: z
    .array(
      z.strictObject({
        /** Absent for a new role. */
        id: id.optional(),
        name: z.string().trim().min(1).max(DEAL_TEAM_LIMITS.name),
        active: z.boolean(),
        /** The percent a member with this role starts with, per split. */
        revenue: percent(SPLIT_LIMITS.revenue),
        overlay: percent(SPLIT_LIMITS.overlay),
      }),
    )
    .max(DEAL_TEAM_LIMITS.roles),
  /** Whether everybody can keep a team of their own to add at once. */
  preferred: z.boolean(),
  splits: z.strictObject({ revenue: z.boolean(), overlay: z.boolean() }),
});
export type DealTeamSettingsInput = z.infer<typeof dealTeamSettingsSchema>;
export interface TeamRole {
  id: string;
  name: string;
  active: boolean;
  revenue: number;
  overlay: number;
}
export interface DealTeamSettings extends Omit<DealTeamSettingsInput, "roles"> {
  active: boolean;
  roles: readonly TeamRole[];
  /** Counts the changes, so that nobody overwrites one they have not seen. */
  revision: number;
  updatedBy: string;
  updatedAt: string;
}

export type SplitShare = { by: "percent"; value: number } | { by: "amount"; value: number };
/** Somebody of the team as the deal keeps it. */
export interface TeamMember {
  user: string;
  role: string;
  access: TeamAccess;
  /** Percent of the deal amount; null while the person is not in this split. */
  revenue: number | null;
  overlay: SplitShare | null;
  by: string;
  at: string;
}

const share = z.discriminatedUnion("by", [
  z.strictObject({ by: z.literal("percent"), value: percent(SPLIT_LIMITS.overlay) }),
  z.strictObject({
    by: z.literal("amount"),
    value: z.number().min(0).max(DEAL_TEAM_LIMITS.amount),
  }),
]);
/** `split`: null leaves the person out of it, undefined gives the default or keeps what is there. */
export const teamMemberSchema = z.strictObject({
  user: id,
  role: id,
  access: z.enum(TEAM_ACCESS),
  revenue: share.nullable().optional(),
  overlay: share.nullable().optional(),
});
export type TeamMemberInput = z.infer<typeof teamMemberSchema>;
export const preferredTeamSchema = z
  .array(z.strictObject({ user: id, role: id, access: z.enum(TEAM_ACCESS) }))
  .max(DEAL_TEAM_LIMITS.members);
export type PreferredMember = z.infer<typeof preferredTeamSchema>[number];

/** How many decimals a number is written with. */
const decimals = (value: number): number => {
  const [digits = "", exponent = "0"] = value.toString().split("e");
  return Math.max(0, (digits.split(".")[1]?.length ?? 0) - Number(exponent));
};

/** The percent that gives `amount` out of `total`, never more than the exact one. */
export function percentFor(amount: number, total: number): number {
  const exact = Decimal.of(amount).times(100);
  const found = exact.dividedBy(total, EXACT_PLACES);
  const over = Decimal.of(found).times(total).compare(exact) * (total < 0 ? -1 : 1) > 0;
  return over ? Decimal.of(found).minus(1e-12).round(EXACT_PLACES) : found;
}

export const sumOf = (values: Iterable<number>): number => Decimal.sum(values).round(EXACT_PLACES);

/**
 * Divides an amount. Every share is rounded half away from zero to `places` decimals and the owner
 * has the rest, so all of it always adds up to exactly `total`. Where the shares alone would be
 * more than the total, or make up all of it, the last units are taken from or given to those that
 * the rounding favoured or cost most; the later one of two equal shares.
 */
export function divideAmount(
  total: number,
  percents: readonly number[],
  places: number,
): { shares: number[]; owner: number } {
  const own = decimals(total);
  let digits = Math.max(places, own);
  // An amount so large that a number cannot hold its smallest units is divided more coarsely.
  while (digits > own && Math.abs(total) * 10 ** digits > Number.MAX_SAFE_INTEGER) digits--;
  const exact = percents.map((value) => Decimal.of(total).percent(value));
  const shares = exact.map((value) => Decimal.of(value.round(digits)));
  const rest = () => shares.reduce((left, value) => left.minus(value), Decimal.of(total));
  const whole = Decimal.sum(percents).compare(100) >= 0;
  const sign = total < 0 ? -1 : 1;
  const unit = Decimal.of(Number(`1e-${digits}`));
  // Every step takes one unit off the rest, which is a whole number of them.
  for (let left = rest(); ; left = rest()) {
    const missing = left.compare(0);
    if (missing === 0 || (missing === sign && !whole)) break;
    // How far each share is from its exact value, in the direction that is to be corrected.
    let chosen = -1;
    let most: Decimal | undefined;
    exact.forEach((value, index) => {
      const off = value.minus(shares[index] ?? 0).times(missing);
      if (percents[index] && (!most || off.compare(most) >= 0)) {
        most = off;
        chosen = index;
      }
    });
    const share = shares[chosen];
    if (!share) break;
    shares[chosen] = share.plus(unit.times(missing));
  }
  return { shares: shares.map((value) => value.round(digits)), owner: rest().round(digits) };
}

/** One line of the team: a person in one split, or the person alone while there is none. */
export interface TeamLine {
  user: string;
  /** `OWNER_ROLE` for the owner of the deal. */
  role: string;
  /** `none` for somebody who has left the organization since. */
  access: TeamAccess | "none";
  split: SplitKind | null;
  by: SplitShare["by"] | null;
  /** Null for a fixed amount. */
  percent: number | null;
  /** In the currency of the deal; null while the deal has no amount. */
  amount: number | null;
}

/** The team with its shares as they are right now; nothing of this is stored. */
export function teamLines({
  splits,
  members,
  owner,
  amount,
  places,
}: {
  splits: DealTeamSettings["splits"];
  members: readonly (Omit<TeamMember, "access"> & Pick<TeamLine, "access">)[];
  owner: string | null;
  amount: number | null;
  /** Decimals of the currency of the deal. */
  places: number;
}): TeamLine[] {
  type Member = (typeof members)[number];
  const of = ({ user, role, access }: Member) => ({ user, role, access });
  const none = { split: null, by: null, percent: null, amount: null };
  if (!splits.revenue && !splits.overlay) return members.map((item) => ({ ...of(item), ...none }));
  const target = defaultSplit(splits);
  /** A deal that comes back from the recycle bin can know less than the settings of today. */
  const lost = (item: Member) =>
    !(splits.revenue && item.revenue !== null) && !(splits.overlay && item.overlay);
  const lines: TeamLine[] = [];
  if (splits.revenue) {
    const inside = members.filter(
      (item) => item.revenue !== null || (target === "revenue" && lost(item)),
    );
    const percents = inside.map((item) => item.revenue ?? 0);
    const divided = amount === null ? null : divideAmount(amount, percents, places);
    if (owner)
      lines.push({
        ...{ user: owner, role: OWNER_ROLE, access: "read_write", split: "revenue", by: "percent" },
        percent: Decimal.of(100).minus(Decimal.sum(percents)).round(EXACT_PLACES),
        amount: divided?.owner ?? null,
      });
    lines.push(
      ...inside.map(
        (item, index): TeamLine => ({
          ...of(item),
          ...{ split: "revenue", by: "percent", percent: percents[index] ?? 0 },
          amount: divided?.shares[index] ?? null,
        }),
      ),
    );
  }
  if (splits.overlay)
    for (const item of members) {
      if (!item.overlay && !(target === "overlay" && lost(item))) continue;
      const own = item.overlay ?? { by: "percent", value: 0 };
      lines.push({
        ...of(item),
        ...{ split: "overlay", by: own.by },
        percent: own.by === "percent" ? own.value : null,
        amount:
          own.by === "amount"
            ? own.value
            : amount === null
              ? null
              : percentOf(amount, own.value, places),
      });
    }
  return lines;
}

/** Where people go who are in none of the splits: revenue when it is on. */
export const defaultSplit = (splits: DealTeamSettings["splits"]): SplitKind | null =>
  splits.revenue ? "revenue" : splits.overlay ? "overlay" : null;

/** The lines as rows of the read-only field. */
export const teamRows = (lines: readonly TeamLine[]): FieldValue =>
  lines.map((line) => ({
    id: `${line.user}:${line.split ?? "team"}`,
    Member: line.user,
    Team_Role: line.role,
    Team_Access: line.access,
    Split_Type: line.split,
    Split_Percentage: line.percent,
    Split_Amount: line.amount,
  })) as unknown as FieldValue;

const userOf = (row: SubformRow): string | null => {
  const member = row.Member;
  if (typeof member === "string") return member;
  return typeof member === "object" && member !== null && "id" in member ? String(member.id) : null;
};
/** What the rows of a deal that was read say about somebody: the access of a member. */
export function listedAccess(
  module: string,
  fields: Readonly<Record<string, FieldValue>>,
  userId: string,
): TeamAccess | null {
  if (module !== DEAL_TEAM_MODULE) return null;
  let found: TeamAccess | null = null;
  for (const row of subformRows(fields[DEAL_TEAM_FIELD])) {
    if (row.Team_Role === OWNER_ROLE || userOf(row) !== userId) continue;
    if (row.Team_Access === "read_write") return "read_write";
    if (row.Team_Access === "read") found = "read";
  }
  return found;
}

/** Who a value of the deal counts for in one split, for forecasts. Together exactly the value. */
export function creditsOf(
  deal: RecordData,
  split: SplitKind,
  value: number | null,
  {
    places,
    fixed,
  }: {
    places: number;
    /** What a fixed amount of the deal is worth in the terms of `value`. */
    fixed: (amount: number) => number;
  },
): { user: string; value: number | null }[] {
  const all = subformRows(deal.fields[DEAL_TEAM_FIELD]);
  const rows = all.filter((row) => row.Split_Type === split);
  const percentIn = (row: SubformRow) =>
    typeof row.Split_Percentage === "number" ? row.Split_Percentage : 0;
  if (split === "revenue") {
    const members = rows.filter((row) => row.Team_Role !== OWNER_ROLE);
    const owner = rows.find((row) => row.Team_Role === OWNER_ROLE);
    const divided = value === null ? null : divideAmount(value, members.map(percentIn), places);
    return [
      ...(owner && percentIn(owner) > 0
        ? [{ user: userOf(owner) ?? "", value: divided?.owner ?? null }]
        : []),
      ...members.flatMap((row, index) =>
        percentIn(row) > 0
          ? [{ user: userOf(row) ?? "", value: divided?.shares[index] ?? null }]
          : [],
      ),
    ];
  }
  return rows.flatMap((row) => {
    const user = userOf(row) ?? "";
    if (row.Split_Percentage === null)
      return [{ user, value: fixed(typeof row.Split_Amount === "number" ? row.Split_Amount : 0) }];
    return percentIn(row) > 0
      ? [{ user, value: value === null ? null : percentOf(value, percentIn(row), places) }]
      : [];
  });
}

/** The splits that are on, as the fields of deals tell them; none while team selling is off. */
export const splitsIn = (fields: readonly FieldDefinition[]): SplitKind[] => {
  const options = fields
    .find(({ apiName }) => apiName === DEAL_TEAM_FIELD)
    ?.subform?.columns.find(({ apiName }) => apiName === "Split_Type")?.picklist;
  return SPLIT_KINDS.filter((split) => options?.some(({ storedValue }) => storedValue === split));
};

/** The team of a deal for the record page. */
export interface TeamView {
  lines: readonly (TeamLine & { removable: boolean })[];
  splits: DealTeamSettings["splits"];
  /** Roles to choose from, with what a new member starts with. */
  roles: readonly TeamRole[];
  /** Everybody who may be added; empty for a reader who may not change the team. */
  candidates: readonly string[];
  manages: boolean;
  /** Whether the amount of the deal is hidden from the reader; then no line has one. */
  amountHidden: boolean;
  /** Decimals and code of the currency; the amount is null while the deal has none. */
  amount: number | null;
  currency: string | null;
  /** People of the reader's own team who are not in this one yet. */
  preferred: number;
}
/** What everybody who works with teams needs to know about the setup. */
export interface TeamSetup {
  active: boolean;
  preferred: boolean;
  roles: readonly TeamRole[];
  /** Whether the caller may change the teams of deals at all. */
  manages: boolean;
}

export interface DealTeamService {
  /** Null while team selling is off, and for a reader who may not see the field. */
  of(id: string): Promise<TeamView | null>;
  add(id: string, members: readonly TeamMemberInput[]): Promise<void>;
  /** Adds the caller's own team; who is in the team already keeps role and access. */
  addPreferred(id: string): Promise<number>;
  change(id: string, member: TeamMemberInput): Promise<void>;
  /** `split` takes the person out of that split alone while they are in the other one too. */
  remove(id: string, user: string, split?: SplitKind): Promise<void>;
  /** How many of these deals have a team, for the question at a change of the owner. */
  withTeam(ids: readonly string[]): Promise<number>;
  /** Null before first use. Needs `admin.moduleCustomization`. */
  settings(): Promise<DealTeamSettings | null>;
  /** Saves the setup and switches it on; `revision` is the one the caller saw, 0 for none. */
  configure(input: DealTeamSettingsInput, revision: number): Promise<DealTeamSettings>;
  /** Off hides every team and ends the access it gave; nothing is deleted. */
  activate(active: boolean): Promise<DealTeamSettings>;
  setup(): Promise<TeamSetup>;
  preferredTeam(): Promise<readonly PreferredMember[]>;
  savePreferredTeam(members: readonly PreferredMember[]): Promise<void>;
  /**
   * Ends the access of somebody who was removed from the organization, for good: invited again they
   * start without it. Their shares stay. Only the server calls it.
   */
  leave(user: string): Promise<void>;
}
