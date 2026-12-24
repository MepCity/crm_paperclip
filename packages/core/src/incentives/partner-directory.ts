import { sql } from "drizzle-orm";
import { rowsOf } from "../approvals/shared";
import { zonedDay } from "../format";
import { recordStoreOf } from "../records/fixture/people";
import { PARTNER_COMPANIES } from "../records/partners";
import type { OrgContext, Transaction } from "../tenancy/types";
import type { PartnerScope } from "./model";

/** The place of a company in a program from one moment to the next change of it. */
interface Stretch {
  programId: string;
  /** Null when its tier cannot be told any more. */
  tierId: string | null;
  active: boolean;
  from: string;
  /** The day of the change that ended it; null while it lasts. */
  to: string | null;
}
export interface Place extends Pick<Stretch, "programId" | "tierId"> {}

/**
 * Partner companies as commissions need them (ADR 0057): who a company is after merges, whether it
 * is still there, and which place in a program it had on a day. A place is read from the history of
 * the program, so a run gives the same answer today and next month.
 */
export interface PartnerDirectory {
  /** The company that stands for this one today: itself, or the one it was merged into. */
  rootOf(id: string): string;
  /** Every id whose commissions belong to this company. */
  familyOf(id: string): string[];
  isLive(id: string): boolean;
  /** Empty when nothing is left of the company. */
  nameOf(id: string): string;
  /** The last active place it had on that day; "inactive" when it only had others. */
  placeOn(id: string, day: string): Place | "inactive" | null;
  programs: ReadonlyMap<string, { active: boolean; tiers: ReadonlySet<string> }>;
  /** Changes with everything that is read here from the database. */
  state: string;
}

export async function partnerDirectory(
  tx: Transaction,
  ctx: OrgContext,
  timeZone: string,
): Promise<PartnerDirectory> {
  const companies = (await recordStoreOf(ctx)).modules.get(PARTNER_COMPANIES);
  const merges = new Map(
    rowsOf(
      await tx.execute(sql`SELECT company_id, into_company_id, at FROM partner_company_merges
        WHERE organization_id = ${ctx.orgId} ORDER BY company_id`),
    ).map((row) => [
      String(row.company_id),
      { into: String(row.into_company_id), at: new Date(row.at as string).toISOString() },
    ]),
  );
  const programRows = rowsOf(
    await tx.execute(sql`SELECT id, status, tiers FROM partner_programs
      WHERE organization_id = ${ctx.orgId} ORDER BY id`),
  );
  const events = rowsOf(
    await tx.execute(sql`SELECT id, company_id, program_id, kind, to_tier_id, at
      FROM partner_membership_events WHERE organization_id = ${ctx.orgId}
      ORDER BY at, kind <> 'added', id`),
  );

  const stretches = new Map<string, Stretch[]>();
  for (const row of events) {
    const id = String(row.company_id);
    const day = zonedDay(new Date(row.at as string), timeZone);
    const own = stretches.get(id) ?? [];
    stretches.set(id, own);
    const last = own.at(-1);
    const open = last?.to === null ? last : undefined;
    if (open) open.to = day;
    if (row.kind === "removed") continue;
    const tierId = row.to_tier_id ? String(row.to_tier_id) : null;
    const programId = String(row.program_id);
    const before = open?.programId === programId ? open : undefined;
    own.push({
      programId,
      tierId: tierId ?? (row.kind === "added" ? null : (before?.tierId ?? null)),
      active:
        row.kind === "added" || row.kind === "activated"
          ? true
          : row.kind === "deactivated"
            ? false
            : (before?.active ?? true),
      from: day,
      to: null,
    });
  }

  const isLive = (id: string) => companies?.records.has(id) ?? false;
  const rootOf = (id: string) => {
    let at = id;
    // A merge can go on to a third company; more steps than merges would be a circle.
    for (let step = 0; step <= merges.size && !isLive(at); step += 1) {
      const next = merges.get(at)?.into;
      if (!next) return at;
      at = next;
    }
    return at;
  };
  const familyOf = (id: string) => [
    id,
    ...[...merges.keys()].filter((one) => one !== id && rootOf(one) === id),
  ];
  const ownPlace = (id: string, day: string): Place | "inactive" | null => {
    const covering = (stretches.get(id) ?? []).filter(
      ({ from, to }) => from <= day && (to === null || day <= to),
    );
    const place = covering.findLast(({ active }) => active);
    if (place) return { programId: place.programId, tierId: place.tierId };
    return covering.length ? "inactive" : null;
  };
  return {
    rootOf,
    familyOf,
    isLive,
    nameOf: (id) =>
      String(
        (companies?.records.get(id) ?? companies?.deletedRecords?.get(id))?.fields
          .Partner_Company_Name ?? "",
      ),
    placeOn(id, day) {
      const own = ownPlace(id, day);
      if (own && own !== "inactive") return own;
      // What a merged company sold until the merge keeps the place that company had.
      for (const one of familyOf(id).slice(1)) {
        const merge = merges.get(one);
        if (!merge || day > zonedDay(new Date(merge.at), timeZone)) continue;
        const place = ownPlace(one, day);
        if (place && place !== "inactive") return place;
      }
      return own;
    },
    programs: new Map(
      programRows.map((row) => [
        String(row.id),
        {
          active: row.status === "active",
          tiers: new Set((row.tiers as { id: string }[]).map((tier) => tier.id)),
        },
      ]),
    ),
    state: JSON.stringify([
      [...merges],
      programRows.map((row) => [row.id, row.status]),
      // The history is only ever added to.
      [events.length, events.at(-1)?.id ?? null],
    ]),
  };
}

/** Who earns by a plan. Users and partner companies follow the same rules after this. */
export interface Earners {
  kind: string;
  /** Who a stored recipient is today; people stay who they are. */
  whoIs(id: string): string;
  /** False: what this one has stays as it is, whatever happens to the sale. */
  followed(id: string): boolean;
  /** Whether a sale of that day is for this plan. */
  earns(id: string, day: string): boolean;
  /** Whether sales that earned nothing so far can begin to. */
  open: boolean;
  state: string;
}

export const userEarners = (kind: string, recipients: ReadonlySet<string>): Earners => ({
  kind,
  whoIs: (id) => id,
  followed: (id) => recipients.has(id),
  earns: (id) => recipients.has(id),
  open: true,
  state: JSON.stringify([...recipients].sort()),
});

export function partnerEarners(
  kind: string,
  scope: PartnerScope,
  directory: PartnerDirectory,
): Earners {
  const { rootOf, isLive, placeOn, programs, state } = directory;
  const chosen = new Set(scope.kind === "companies" ? scope.companies.map((id) => rootOf(id)) : []);
  return {
    kind,
    whoIs: rootOf,
    // A company that is gone can neither be paid more nor give anything back.
    followed: (id) => isLive(rootOf(id)) && (scope.kind === "program" || chosen.has(rootOf(id))),
    earns(id, day) {
      if (!isLive(id)) return false;
      const place = placeOn(id, day);
      if (scope.kind === "companies") return chosen.has(id) && place !== "inactive";
      return (
        place !== null &&
        place !== "inactive" &&
        place.programId === scope.programId &&
        (!scope.tiers.length || (place.tierId !== null && scope.tiers.includes(place.tierId)))
      );
    },
    open: scope.kind === "companies" || programs.get(scope.programId)?.active === true,
    state: JSON.stringify([scope, state]),
  };
}
