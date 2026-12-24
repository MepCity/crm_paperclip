import { sql } from "drizzle-orm";
import { getAccessSnapshot } from "../access";
import { adminPermitted } from "../access-gate";
import { rowsOf } from "../approvals/shared";
import { isReportDate, isReportNumber } from "../definitions/report-fields";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  parseInput,
  ValidationError,
} from "../errors";
import { zonedDay } from "../format";
import type { FieldDefinition } from "../records/contract";
import { CURRENCY_FIELD, EXCHANGE_RATE_FIELD, homeAmount } from "../records/currencies";
import { createFixtureRecordService } from "../records/fixture";
import { fixtureSchemaCoordinator } from "../records/fixture/metadata-projection";
import { recordStoreOf } from "../records/fixture/people";
import { validateCriteria } from "../records/fixture/query";
import { linkedId, PARTNER_COMPANIES, PARTNER_FIELD } from "../records/partners";
import type { RecordWriteObserver } from "../records/write-observer";
import { userNameMap, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { searchKey } from "../text";
import {
  type Advice,
  adviceFor,
  type Collected,
  cycleOf,
  PARTNER_LIMITS,
  type Program,
  type ProgramInput,
  programInputSchema,
  type Requirement,
  type Span,
  type TierOutcome,
  tierOutcome,
} from "./model";

export type MembershipStatus = "active" | "inactive";
export interface Membership {
  companyId: string;
  programId: string;
  tierId: string;
  status: MembershipStatus;
  tierSince: string;
}
/** Where a partner stands: the running period and the whole ones before it. */
export interface PartnerStanding extends Membership {
  name: string;
  current: Span & { tiers: TierOutcome[] };
  /** The latest whole period first. */
  past: (Span & { tiers: TierOutcome[] })[];
  advice: Advice;
}
export type MembershipEventKind =
  | "added"
  | "removed"
  | "activated"
  | "deactivated"
  | "raised"
  | "lowered"
  | "kept";
export interface MembershipEvent {
  id: string;
  companyId: string;
  company: string;
  kind: MembershipEventKind;
  from: string;
  to: string;
  note: string;
  actor: string;
  at: string;
}
export interface ProgramLine extends Pick<Program, "id" | "name" | "description" | "kind"> {
  status: Program["status"];
  tiers: { id: string; name: string }[];
  partners: number;
  active: number;
}
export interface ProgramView {
  program: Program;
  currency: string;
  partners: PartnerStanding[];
  /** Requirements whose module or field is gone; nothing counts for them. */
  broken: string[];
  events: MembershipEvent[];
}
export interface RequirementModule {
  module: string;
  fields: FieldDefinition[];
}

const EVENTS_SHOWN = 200;
const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;
const problem = (path: string, code: string) => new ValidationError({ [path]: [code] });
const isUnique = (error: unknown) => {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
};
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const requireUuid = (id: string) => {
  if (typeof id !== "string" || !UUID.test(id)) throw new NotFoundError();
  return id;
};

const system = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, { system: true, schema: fixtureSchemaCoordinator() });

/** Programs, invitations and what a partner sees are for people with this permission. */
export async function requirePartnerManager(ctx: OrgContext): Promise<void> {
  if (!(await adminPermitted(ctx, "managePartners", getAccessSnapshot)))
    throw new ForbiddenError(undefined, "permission_denied");
}

export const programOf = (row: Record<string, unknown>): Program => ({
  id: String(row.id),
  name: String(row.name),
  description: String(row.description),
  kind: row.kind as Program["kind"],
  status: row.status as Program["status"],
  cycle: row.cycle as Program["cycle"],
  startMonth: Number(row.start_month),
  stayCycles: Number(row.stay_cycles),
  tiers: row.tiers as Program["tiers"],
  benefits: row.benefits as Program["benefits"],
  portalByTier: row.portal_by_tier === true,
});
export const membershipOf = (row: Record<string, unknown>): Membership => ({
  companyId: String(row.company_id),
  programId: String(row.program_id),
  tierId: String(row.tier_id),
  status: row.status as MembershipStatus,
  tierSince: String(row.since),
});

/** The field that links a record of a module to its partner company. */
const partnerFieldOf = (fields: readonly FieldDefinition[]): string | null => {
  const links = fields.filter(
    (field) => field.dataType === "lookup" && field.lookup?.module === PARTNER_COMPANIES,
  );
  return (links.find((one) => one.apiName === PARTNER_FIELD) ?? links[0])?.apiName ?? null;
};

const dayOf = (value: unknown, timeZone: string): string | null => {
  if (typeof value !== "string" || !value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const time = Date.parse(value);
  return Number.isFinite(time) ? zonedDay(time, timeZone) : null;
};
const numberOf = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  return typeof value === "string" && /^-?\d{1,15}$/.test(value) ? Number(value) : null;
};

const addEvent = (
  tx: Transaction,
  ctx: OrgContext,
  at: Date,
  program: Program,
  companyId: string,
  kind: MembershipEventKind,
  /** `from` and `to` are tiers; their names are kept as they are today. */
  { from, to, text = "" }: { from?: string; to?: string; text?: string } = {},
) =>
  tx.execute(sql`INSERT INTO partner_membership_events (organization_id, program_id, company_id,
      kind, from_tier, to_tier, from_tier_id, to_tier_id, note, actor_id, at)
    VALUES (${ctx.orgId}, ${program.id}, ${companyId}, ${kind}, ${tierName(program, from)},
      ${tierName(program, to)}, ${from ?? null}, ${to ?? null}, ${text}, ${ctx.userId},
      ${at.toISOString()})`);
const tierName = (program: Program, id: string | undefined) =>
  program.tiers.find((tier) => tier.id === id)?.name ?? "";

/**
 * A company that takes over another by a merge takes over its place in a program too, unless it
 * has one: the people of both now work for it and keep the portal. Told twice, it moves once.
 */
export function partnerMergeObserver(ctx: OrgContext): RecordWriteObserver {
  return {
    async assertEditable() {},
    async afterWrite({ module, record, merged }) {
      if (module !== PARTNER_COMPANIES || !merged?.length) return;
      await withOrg(ctx, async (tx) => {
        // What the merged companies earned belongs to this one from now on (ADR 0057).
        for (const company of merged)
          await tx.execute(sql`INSERT INTO partner_company_merges
              (organization_id, company_id, into_company_id)
            VALUES (${ctx.orgId}, ${company}, ${record.id})
            ON CONFLICT (organization_id, company_id)
            DO UPDATE SET into_company_id = excluded.into_company_id, at = now()
            WHERE partner_company_merges.into_company_id <> excluded.into_company_id`);
        const rows = rowsOf(
          await tx.execute(sql`SELECT *, tier_since::text AS since FROM partner_memberships
            WHERE organization_id = ${ctx.orgId} AND company_id = ANY(ARRAY(
              SELECT jsonb_array_elements_text(${json([record.id, ...merged])})))
            ORDER BY status, tier_since, company_id FOR UPDATE`),
        ).map(membershipOf);
        // An active place comes before an inactive one, then the one held for longer.
        const [place] = rows;
        if (!place || rows.some((one) => one.companyId === record.id)) return;
        const moved = rowsOf(
          await tx.execute(sql`UPDATE partner_memberships SET company_id = ${record.id}
            WHERE organization_id = ${ctx.orgId} AND company_id = ${place.companyId}
              AND NOT EXISTS (SELECT 1 FROM partner_memberships
                WHERE organization_id = ${ctx.orgId} AND company_id = ${record.id})
            RETURNING company_id`),
        );
        const [row] = rowsOf(
          await tx.execute(sql`SELECT * FROM partner_programs
            WHERE organization_id = ${ctx.orgId} AND id = ${place.programId}`),
        );
        if (!moved.length || !row) return;
        const program = programOf(row);
        const tier = place.tierId;
        const at = new Date();
        await addEvent(tx, ctx, at, program, place.companyId, "removed", { from: tier });
        await addEvent(tx, ctx, at, program, record.id, "added", { to: tier });
        // An inactive place moves as it is; without this its history would say that it is active.
        if (place.status === "inactive")
          await addEvent(tx, ctx, at, program, record.id, "deactivated");
      });
    },
  };
}

export function createPartnerPrograms({ now = () => new Date() }: { now?: () => Date } = {}) {
  /**
   * Modules whose records can belong to a partner company. Everybody who manages partners sees the
   * numbers of a program, so the records of a team module cannot count in one (ADR 0046).
   */
  async function requirementModules(ctx: OrgContext): Promise<RequirementModule[]> {
    await requirePartnerManager(ctx);
    const store = await recordStoreOf(ctx);
    const service = system(ctx);
    const found: RequirementModule[] = [];
    for (const module of store.modules.keys()) {
      const made = store.made.get(module);
      if (module === PARTNER_COMPANIES || made?.deletedTime || made?.team) continue;
      const { fields } = await service.getModule(module);
      if (partnerFieldOf(fields)) found.push({ module, fields: [...fields] });
    }
    return found.sort((a, b) => a.module.localeCompare(b.module));
  }

  /** What the records of every partner give for a requirement; null when a field of it is gone. */
  async function collect(
    ctx: OrgContext,
    one: Requirement,
    timeZone: string,
  ): Promise<ReadonlyMap<string, Collected> | null> {
    const store = await recordStoreOf(ctx);
    if (!store.modules.has(one.module) || store.made.get(one.module)?.deletedTime) return null;
    const { fields } = await system(ctx).getModule(one.module);
    const known = new Map(fields.map((field) => [field.apiName, field]));
    const link = partnerFieldOf(fields);
    const amount = one.field ? known.get(one.field) : undefined;
    if (!link || !known.has(one.dateField) || (one.field && !amount)) return null;
    if (one.criteria)
      try {
        validateCriteria(one.criteria, known);
      } catch {
        return null;
      }
    const extra = [CURRENCY_FIELD, EXCHANGE_RATE_FIELD].filter((name) => known.has(name));
    const rows = await system(ctx).readAll(one.module, {
      fields: [...new Set([link, one.dateField, ...(one.field ? [one.field] : []), ...extra])],
      ...(one.criteria ? { filters: one.criteria } : {}),
    });
    const byCompany = new Map<string, { day: string; value: number }[]>();
    for (const { fields: values } of rows) {
      const company = linkedId(values[link], PARTNER_COMPANIES);
      const day = dayOf(values[one.dateField], timeZone);
      const plain = one.field ? numberOf(values[one.field]) : 1;
      if (!company || !day || plain === null) continue;
      const value = amount?.dataType === "currency" ? homeAmount(values, plain) : plain;
      const list = byCompany.get(company) ?? [];
      list.push({ day, value });
      byCompany.set(company, list);
    }
    return byCompany;
  }

  const load = async (tx: Transaction, ctx: OrgContext, id: string, lock = false) => {
    requireUuid(id);
    const [row] = rowsOf(
      await tx.execute(sql`SELECT * FROM partner_programs
        WHERE organization_id = ${ctx.orgId} AND id = ${id} ${lock ? sql`FOR UPDATE` : sql``}`),
    );
    if (!row) throw new NotFoundError();
    return programOf(row);
  };
  const membersIn = async (tx: Transaction, ctx: OrgContext, programId: string, company?: string) =>
    rowsOf(
      await tx.execute(sql`SELECT *, tier_since::text AS since FROM partner_memberships
        WHERE organization_id = ${ctx.orgId} AND program_id = ${programId}
          ${company === undefined ? sql`` : sql`AND company_id = ${company}`}
        ORDER BY created_at, company_id ${company === undefined ? sql`` : sql`FOR UPDATE`}`),
    ).map(membershipOf);
  const zoneOf = async (tx: Transaction, ctx: OrgContext) =>
    String(
      rowsOf(await tx.execute(sql`SELECT time_zone FROM organizations WHERE id = ${ctx.orgId}`))[0]
        ?.time_zone,
    );
  const note = (
    tx: Transaction,
    ctx: OrgContext,
    program: Program,
    companyId: string,
    kind: MembershipEventKind,
    texts?: { from?: string; to?: string; text?: string },
  ) => addEvent(tx, ctx, now(), program, companyId, kind, texts);

  async function change<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    await requirePartnerManager(ctx);
    try {
      return await withOrg(ctx, work);
    } catch (error) {
      if (isUnique(error)) throw problem("name", "taken");
      throw error;
    }
  }

  /** Every requirement has to name records of a partner, a day and, for a sum, a number. */
  async function checked(ctx: OrgContext, raw: unknown): Promise<ProgramInput> {
    const input = parseInput(programInputSchema, raw);
    const modules = new Map(
      (await requirementModules(ctx)).map((one) => [one.module, one.fields] as const),
    );
    for (const [t, tier] of input.tiers.entries())
      for (const [r, one] of tier.requirements.entries()) {
        const path = `tiers.${t}.requirements.${r}`;
        const fields = new Map(modules.get(one.module)?.map((field) => [field.apiName, field]));
        if (!fields.size) throw problem(`${path}.module`, "required");
        const day = fields.get(one.dateField);
        if (!day || !isReportDate(day)) throw problem(`${path}.dateField`, "required");
        const number = one.field ? fields.get(one.field) : undefined;
        if (one.field && !(number && isReportNumber(number)))
          throw problem(`${path}.field`, "required");
        if (!one.criteria) continue;
        try {
          validateCriteria(one.criteria, fields);
        } catch {
          throw problem(`${path}.criteria`, "invalid");
        }
        // The numbers are the same for everyone, so nobody is "the current user".
        if (JSON.stringify(one.criteria).includes('"CURRENTUSER"'))
          throw problem(`${path}.criteria`, "current_user");
      }
    return input;
  }

  return {
    requirementModules,

    /** What the form of a program offers. */
    async form(ctx: OrgContext) {
      const [modules, names, currency] = await Promise.all([
        requirementModules(ctx),
        userNameMap(ctx),
        system(ctx).getHomeCurrency(),
      ]);
      return {
        currency: currency.isoCode,
        modules,
        people: [...names]
          .map(([id, name]) => ({ id, name }))
          .sort((a, b) => a.name.localeCompare(b.name, "tr")),
      };
    },

    async list(ctx: OrgContext): Promise<ProgramLine[]> {
      await requirePartnerManager(ctx);
      const store = await recordStoreOf(ctx);
      return withOrg(ctx, async (tx) => {
        const programs = rowsOf(
          await tx.execute(sql`SELECT * FROM partner_programs
            WHERE organization_id = ${ctx.orgId} ORDER BY lower(name)`),
        ).map(programOf);
        const members = rowsOf(
          await tx.execute(sql`SELECT *, tier_since::text AS since FROM partner_memberships
            WHERE organization_id = ${ctx.orgId}`),
        )
          .map(membershipOf)
          .filter((one) => store.modules.get(PARTNER_COMPANIES)?.records.has(one.companyId));
        return programs.map(({ id, name, description, kind, status, tiers }) => {
          const own = members.filter((one) => one.programId === id);
          return {
            id,
            name,
            description,
            kind,
            status,
            tiers: tiers.map((tier) => ({ id: tier.id, name: tier.name })),
            partners: own.length,
            active: own.filter((one) => one.status === "active").length,
          };
        });
      });
    },

    /** The program with where each of its partners stands, and what was decided. */
    async view(ctx: OrgContext, id: string): Promise<ProgramView> {
      await requirePartnerManager(ctx);
      const store = await recordStoreOf(ctx);
      const found = await withOrg(ctx, async (tx) => ({
        program: await load(tx, ctx, id),
        members: await membersIn(tx, ctx, id),
        timeZone: await zoneOf(tx, ctx),
        events: rowsOf(
          await tx.execute(sql`SELECT * FROM partner_membership_events
            WHERE organization_id = ${ctx.orgId} AND program_id = ${id}
            ORDER BY at DESC, id DESC LIMIT ${EVENTS_SHOWN}`),
        ),
      }));
      const { program, timeZone } = found;
      const requirements = program.tiers.flatMap((tier) => tier.requirements);
      const collected = new Map(
        await Promise.all(
          requirements.map(async (one) => [one.id, await collect(ctx, one, timeZone)] as const),
        ),
      );
      const today = zonedDay(now(), timeZone);
      const outcome = (span: Span, companyId: string) => ({
        ...span,
        tiers: program.tiers.map((tier) =>
          tierOutcome(tier, (one) => collected.get(one.id)?.get(companyId) ?? [], span),
        ),
      });
      const companies = store.modules.get(PARTNER_COMPANIES);
      const nameOf = (companyId: string) => {
        const row = companies?.records.get(companyId) ?? companies?.deletedRecords?.get(companyId);
        return String(row?.fields.Partner_Company_Name ?? "");
      };
      const names = await userNameMap(ctx);
      return {
        program,
        currency: (await system(ctx).getHomeCurrency()).isoCode,
        broken: requirements.filter((one) => !collected.get(one.id)).map((one) => one.id),
        partners: found.members
          // A company in the recycle bin comes back with its place in the program.
          .filter((one) => companies?.records.has(one.companyId))
          .map((one) => {
            const past = Array.from({ length: program.stayCycles }, (_, index) =>
              outcome(cycleOf(program, today, index + 1), one.companyId),
            );
            return {
              ...one,
              name: nameOf(one.companyId),
              current: outcome(cycleOf(program, today), one.companyId),
              past,
              advice: adviceFor(
                program.tiers,
                one.tierId,
                past.map((span) => ({ tiers: span.tiers, counts: span.from >= one.tierSince })),
                program.stayCycles,
              ),
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name, "tr")),
        events: found.events.map((row) => ({
          id: String(row.id),
          companyId: String(row.company_id),
          company: nameOf(String(row.company_id)),
          kind: row.kind as MembershipEventKind,
          from: String(row.from_tier),
          to: String(row.to_tier),
          note: String(row.note),
          actor: names.get(String(row.actor_id)) ?? "",
          at: new Date(String(row.at)).toISOString(),
        })),
      };
    },

    async save(ctx: OrgContext, id: string | null, raw: unknown): Promise<string> {
      await requirePartnerManager(ctx);
      const input = await checked(ctx, raw);
      return change(ctx, async (tx) => {
        const values = sql`name = ${input.name}, description = ${input.description},
          kind = ${input.kind}, cycle = ${input.cycle}, start_month = ${input.startMonth},
          stay_cycles = ${input.stayCycles}, tiers = ${json(input.tiers)},
          benefits = ${json(input.benefits)}, updated_by = ${ctx.userId}, updated_at = now()`;
        if (id) {
          await load(tx, ctx, id, true);
          const left = new Set(input.tiers.map((tier) => tier.id));
          if ((await membersIn(tx, ctx, id)).some((one) => !left.has(one.tierId)))
            throw new ConflictError(
              errorText("partnerTierInUse", "A tier with partners in it cannot be removed."),
            );
          await tx.execute(sql`UPDATE partner_programs SET ${values},
              portal_by_tier = portal_by_tier AND ${input.kind === "tiered"}
            WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
          // The portal group of a tier goes with the tier.
          await tx.execute(sql`DELETE FROM portal_user_types
            WHERE organization_id = ${ctx.orgId} AND program_id = ${id} AND tier_id IS NOT NULL
              AND NOT tier_id::text = ANY(ARRAY(SELECT jsonb_array_elements_text(${json([...left])})))`);
          return id;
        }
        const [row] = rowsOf(
          await tx.execute(sql`INSERT INTO partner_programs (organization_id, name, description,
              kind, cycle, start_month, stay_cycles, tiers, benefits, updated_by)
            VALUES (${ctx.orgId}, ${input.name}, ${input.description}, ${input.kind},
              ${input.cycle}, ${input.startMonth}, ${input.stayCycles}, ${json(input.tiers)},
              ${json(input.benefits)}, ${ctx.userId}) RETURNING id`),
        );
        return String(row?.id);
      });
    },

    /** An inactive program keeps its partners; none of them can use the portal. */
    setStatus: (ctx: OrgContext, id: string, status: Program["status"]): Promise<string> =>
      change(ctx, async (tx) => {
        const program = await load(tx, ctx, id, true);
        if (status !== "active" && status !== "inactive") throw problem("status", "required");
        await tx.execute(sql`UPDATE partner_programs SET status = ${status},
            updated_by = ${ctx.userId}, updated_at = now()
          WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
        return program.name;
      }),

    /** With its portal groups, so its partners lose the portal at once. */
    remove: (ctx: OrgContext, id: string): Promise<string> =>
      change(ctx, async (tx) => {
        const program = await load(tx, ctx, id, true);
        // Its history says who earned what; an ended plan still balances its commissions.
        const [plan] = rowsOf(
          await tx.execute(sql`SELECT 1 FROM incentive_plans WHERE organization_id = ${ctx.orgId}
            AND activated_at IS NOT NULL AND config->'partners'->>'programId' = ${id} LIMIT 1`),
        );
        if (plan)
          throw new ConflictError(
            errorText(
              "partnerProgramInPlan",
              "Commissions were calculated by this program. Set it to inactive instead.",
            ),
          );
        await tx.execute(sql`DELETE FROM partner_programs
          WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
        return program.name;
      }),

    /** Partner companies that are in no program yet. */
    async freeCompanies(ctx: OrgContext, query: string): Promise<{ id: string; name: string }[]> {
      await requirePartnerManager(ctx);
      const store = await recordStoreOf(ctx);
      const taken = await withOrg(
        ctx,
        async (tx) =>
          new Set(
            rowsOf(
              await tx.execute(sql`SELECT company_id FROM partner_memberships
                WHERE organization_id = ${ctx.orgId}`),
            ).map((row) => String(row.company_id)),
          ),
      );
      const wanted = searchKey(String(query ?? "").trim());
      return [...(store.modules.get(PARTNER_COMPANIES)?.records ?? [])]
        .filter(([id]) => !taken.has(id))
        .map(([id, row]) => ({ id, name: String(row.fields.Partner_Company_Name ?? "") }))
        .filter((one) => searchKey(one.name).includes(wanted))
        .sort((a, b) => a.name.localeCompare(b.name, "tr"))
        .slice(0, PARTNER_LIMITS.companies);
    },

    async addPartners(
      ctx: OrgContext,
      id: string,
      tierId: string,
      companyIds: readonly string[],
    ): Promise<void> {
      await requirePartnerManager(ctx);
      const ids = [...new Set(companyIds)];
      if (!ids.length || ids.length > PARTNER_LIMITS.companies) throw problem("companies", "limit");
      const store = await recordStoreOf(ctx);
      if (ids.some((one) => !store.modules.get(PARTNER_COMPANIES)?.records.has(one)))
        throw problem("companies", "gone");
      await change(ctx, async (tx) => {
        const program = await load(tx, ctx, id, true);
        if (!program.tiers.some((tier) => tier.id === tierId)) throw problem("tier", "required");
        const since = zonedDay(now(), await zoneOf(tx, ctx));
        for (const companyId of ids) {
          const added = rowsOf(
            await tx.execute(sql`INSERT INTO partner_memberships
                (organization_id, company_id, program_id, tier_id, tier_since)
              VALUES (${ctx.orgId}, ${companyId}, ${id}, ${tierId}, ${since})
              ON CONFLICT (organization_id, company_id) DO NOTHING RETURNING company_id`),
          );
          if (!added.length)
            throw new ConflictError(
              errorText("partnerInProgram", "A partner company can be in one program only."),
            );
          await note(tx, ctx, program, companyId, "added", { to: tierId });
        }
      });
    },

    removePartner: (ctx: OrgContext, id: string, companyId: string): Promise<void> =>
      change(ctx, async (tx) => {
        const program = await load(tx, ctx, id);
        const [member] = await membersIn(tx, ctx, id, companyId);
        if (!member) throw new NotFoundError();
        await tx.execute(sql`DELETE FROM partner_memberships
          WHERE organization_id = ${ctx.orgId} AND company_id = ${companyId}`);
        await note(tx, ctx, program, companyId, "removed", {
          from: member.tierId,
        });
      }),

    setPartnerStatus: (
      ctx: OrgContext,
      id: string,
      companyId: string,
      status: MembershipStatus,
    ): Promise<void> =>
      change(ctx, async (tx) => {
        if (status !== "active" && status !== "inactive") throw problem("status", "required");
        const program = await load(tx, ctx, id);
        const [member] = await membersIn(tx, ctx, id, companyId);
        if (!member) throw new NotFoundError();
        if (member.status === status) return;
        await tx.execute(sql`UPDATE partner_memberships SET status = ${status}
          WHERE organization_id = ${ctx.orgId} AND company_id = ${companyId}`);
        await note(tx, ctx, program, companyId, status === "active" ? "activated" : "deactivated");
      }),

    /** A person raises, lowers or keeps the tier; `from` is the one they were looking at. */
    decide: (
      ctx: OrgContext,
      id: string,
      companyId: string,
      { from, to, note: text }: { from: string; to: string; note: string },
    ): Promise<void> =>
      change(ctx, async (tx) => {
        const said = String(text ?? "").trim();
        if (said.length > PARTNER_LIMITS.note) throw problem("note", "tooLong");
        const program = await load(tx, ctx, id, true);
        const [member] = await membersIn(tx, ctx, id, companyId);
        if (!member) throw new NotFoundError();
        if (member.tierId !== from)
          throw new ConflictError(
            errorText("partnerTierChanged", "The tier of this partner has changed. Look again."),
          );
        const place = (tier: string) => program.tiers.findIndex((one) => one.id === tier);
        const [before, after] = [place(from), place(to)];
        if (after < 0) throw problem("tier", "required");
        if (after !== before)
          await tx.execute(sql`UPDATE partner_memberships
            SET tier_id = ${to}, tier_since = ${zonedDay(now(), await zoneOf(tx, ctx))}
            WHERE organization_id = ${ctx.orgId} AND company_id = ${companyId}`);
        await note(
          tx,
          ctx,
          program,
          companyId,
          after === before ? "kept" : after > before ? "raised" : "lowered",
          { from, to, text: said },
        );
      }),
  };
}
export type PartnerPrograms = ReturnType<typeof createPartnerPrograms>;
