import { sql } from "drizzle-orm";
import { rowsOf } from "../approvals/shared";
import { expandPeople } from "../automation/people";
import { fiscalSpanOf, zonedDay } from "../format";
import type { FieldDefinition, FieldValue, RecordData } from "../records/contract";
import { criteriaRows } from "../records/criteria-pattern";
import { CURRENCY_FIELD, EXCHANGE_RATE_FIELD } from "../records/currencies";
import { createFixtureRecordService } from "../records/fixture";
import { fixtureHistoryStore } from "../records/fixture/history-store";
import { fixtureSchemaCoordinator } from "../records/fixture/metadata-projection";
import { recordStoreOf } from "../records/fixture/people";
import { matches } from "../records/fixture/query";
import { isJsonObject } from "../records/json";
import { linkedId, PARTNER_COMPANIES } from "../records/partners";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { notifyApprovers } from "./approvers";
import { earningOf } from "./calculate";
import { Ledger, newCommission } from "./ledger";
import { planState } from "./model";
import { eventMoment } from "./moment";
import { type Earners, partnerDirectory, partnerEarners, userEarners } from "./partner-directory";
import { Ratio } from "./ratio";
import {
  type Balanced,
  type CommissionDetail,
  clockOf,
  commissionsIn,
  lockPlan,
  plansIn,
  type StoredPlan,
} from "./store";

/**
 * Follows the records (ADR 0045). Nothing is added up on the way: what a sale earns is worked out
 * from the records as they are, and the ledger books the difference to what it has. A second
 * run, a second process or a lost message can therefore neither pay twice nor leave anything out.
 */

export const systemRecords = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, { system: true, schema: fixtureSchemaCoordinator() });

/** The kinds of recipients. A sale names one, and the plan says who may be one. */
export const USER = "user";
export const PARTNER = "partner";
/** Modules besides its own that a plan for partners has to hear of. */
export const PARTNER_SOURCES: readonly string[] = ["Deals", PARTNER_COMPANIES];

interface Sale {
  id: string;
  recipient: string | null;
  /** The company that had the sale before it was merged into the recipient; else the recipient. */
  seller: string | null;
  /** The deal that names the recipient was removed for good: what was earned stays. */
  gone: boolean;
  /** The day it counts for; null when it does not begin to earn by this plan. */
  day: string | null;
  /** Its date field names a day outside the calendar of the plan. */
  outside: boolean;
  /** Amount in the home currency and number of units, by set of the plan. */
  sets: { amount: number; units: number }[];
}
type Clock = Awaited<ReturnType<typeof clockOf>>;

const numberOf = (value: FieldValue | undefined): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;
const idOf = (value: FieldValue | undefined): string | null => {
  if (typeof value === "string") return value || null;
  return isJsonObject(value) && typeof value.id === "string" ? value.id : null;
};
const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

/** The home currency amount at the rate of the record, rounded once. */
function homeAmount(fields: RecordData["fields"], amount: Ratio, places: number): number {
  const rate = numberOf(fields[EXCHANGE_RATE_FIELD]);
  return (rate > 0 ? amount.times(rate) : amount).round(places);
}

function amountsOf(plan: StoredPlan, { fields }: RecordData): Sale["sets"] {
  const { event, basis, places } = plan;
  if (basis === "total")
    return [
      {
        amount: event.amountField
          ? homeAmount(fields, Ratio.of(numberOf(fields[event.amountField])), places)
          : 0,
        units: 1,
      },
    ];
  const value = fields[event.itemsField ?? ""];
  const lines = (Array.isArray(value) ? value : []).filter(isJsonObject);
  const named = new Set(plan.sets.flatMap(({ products }) => products?.map(({ id }) => id) ?? []));
  return plan.sets.map(({ products }) => {
    const own = new Set(products?.map(({ id }) => id));
    const counted = lines.filter((line) => {
      const product = idOf(line.Product_Name);
      return product !== null && (products ? own.has(product) : !named.has(product));
    });
    return {
      amount: homeAmount(
        fields,
        Ratio.sum(counted.map((line) => numberOf(line[event.itemAmount]))),
        places,
      ),
      units: Ratio.sum(counted.map((line) => numberOf(line.Quantity))).round(9),
    };
  });
}

const addUp = (values: readonly number[], places: number) => Ratio.sum(values).round(places);

/** Fields a plan cannot do without. */
export const planFields = (plan: StoredPlan): string[] => [
  ...new Set([
    ...criteriaRows(plan.event.criteria).map(({ field }) => field),
    ...(plan.adjustment.clawback.kind === "criteria"
      ? criteriaRows(plan.adjustment.clawback.criteria).map(({ field }) => field)
      : []),
    plan.event.recipientField,
    ...[plan.event.dateField, plan.event.amountField].filter((name) => name !== null),
    ...(plan.basis === "items" && plan.event.itemsField ? [plan.event.itemsField] : []),
  ]),
];

const moments = new WeakMap<object, Map<string, string | null>>();

/** The records that meet the conditions of a plan now, and what of them a clawback names. */
async function readSales(
  ctx: OrgContext,
  plan: StoredPlan,
  earners: Earners,
  sellers: ReadonlyMap<string, string>,
  clock: Clock,
  now: Date,
) {
  const service = systemRecords(ctx);
  const { event } = plan;
  const store = await recordStoreOf(ctx);
  const stored = store.modules.get(event.module)?.records;
  if (!stored || store.made.get(event.module)?.deletedTime) return null;
  const { fields } = await service.getModule(event.module);
  const definitions = new Map<string, FieldDefinition>(fields.map((one) => [one.apiName, one]));
  // A field that is gone would let every record through; the plan rests until it is repaired.
  if (planFields(plan).some((name) => !definitions.has(name.split(".")[0] ?? ""))) return null;
  const [recipientField = "", through] = event.recipientField.split(".");
  if (through) {
    const { fields: deals } = await service.getModule("Deals");
    if (!deals.some(({ apiName }) => apiName === through)) return null;
  }
  const deals = store.modules.get("Deals");
  const recipientOf = (row: RecordData): Pick<Sale, "recipient" | "seller" | "gone"> => {
    const nobody = { recipient: null, seller: null, gone: false };
    if (!plan.partners) {
      const recipient = idOf(row.fields[recipientField]);
      return { recipient, seller: recipient, gone: false };
    }
    // As stored: a link to a deal in the recycle bin reads as empty and still names the partner.
    let link = stored.get(row.id)?.fields[recipientField];
    if (through) {
      const id = linkedId(link, "Deals");
      if (!id) return nobody;
      const deal = deals?.records.get(id) ?? deals?.deletedRecords?.get(id);
      if (!deal) return { ...nobody, gone: true };
      link = deal.fields[through];
    }
    const company = linkedId(link, PARTNER_COMPANIES);
    if (!company) return nobody;
    const recipient = earners.whoIs(company);
    const seller = sellers.get(row.id);
    return {
      recipient,
      seller: seller && earners.whoIs(seller) === recipient ? seller : recipient,
      gone: false,
    };
  };
  const wanted = [
    ...new Set([
      recipientField,
      ...[event.dateField, event.amountField].filter((name) => name !== null),
      ...(plan.basis === "items" && event.itemsField ? [event.itemsField] : []),
      ...["Created_Time", "Modified_Time", CURRENCY_FIELD, EXCHANGE_RATE_FIELD].filter((name) =>
        definitions.has(name),
      ),
    ]),
  ];
  const criteria = event.criteria;
  if (!criteria) return null;
  const rows = await service.readAll(event.module, { fields: wanted, filters: criteria });
  const { clawback } = plan.adjustment;
  const taken = new Set(
    clawback.kind === "criteria" && clawback.criteria
      ? (await service.readAll(event.module, { fields: [], filters: clawback.criteria })).map(
          ({ id }) => id,
        )
      : [],
  );

  const history = fixtureHistoryStore(store.history);
  // The history of a record is followed on what is stored.
  const runtime = {
    userId: "",
    now,
    timeZone: clock.timeZone,
    fiscalYear: clock.fiscalYear,
    stored: true,
  } as const;
  const key = JSON.stringify([event.when, criteria]);
  const last = plan.endedOn ?? plan.to;
  const momentOf = (row: RecordData): string | null => {
    const changed = String(row.fields.Modified_Time ?? "");
    // Nothing of it happened since the plan began, so its history need not be read.
    if (!event.dateField && changed && zoned(changed, clock.timeZone) < plan.from) return null;
    const record = stored.get(row.id);
    if (!record) return null;
    const known = moments.get(record) ?? new Map<string, string | null>();
    moments.set(record, known);
    let moment = known.get(key);
    if (moment === undefined) {
      moment = eventMoment(
        record,
        history.readPage({ module: event.module, recordId: row.id }, Number.MAX_SAFE_INTEGER),
        (one) => matches(one, criteria, runtime, definitions),
        event.when,
      );
      known.set(key, moment);
    }
    return moment;
  };
  const inside = (day: string) => day >= plan.from && day <= last;
  const sales = new Map<string, Sale>();
  for (const row of rows) {
    if (taken.has(row.id)) continue;
    const dated = event.dateField ? row.fields[event.dateField] : null;
    const moment = event.dateField && event.when === "both" ? dated : momentOf(row);
    const value = moment && event.dateField ? dated : moment;
    const day = typeof value === "string" && value ? zoned(value, clock.timeZone) : null;
    sales.set(row.id, {
      id: row.id,
      ...recipientOf(row),
      day: day && inside(day) ? day : null,
      outside:
        event.dateField !== null &&
        !(typeof dated === "string" && dated && inside(zoned(dated, clock.timeZone))),
      sets: amountsOf(plan, row),
    });
  }
  return { sales, taken, exists: (id: string) => stored.has(id) };
}
const zoned = (value: string, timeZone: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : zonedDay(new Date(value), timeZone);

/** Whether a changed sale is still balanced. */
export function windowOpen(
  { adjustment }: Pick<StoredPlan, "adjustment">,
  commission: Pick<Balanced, "eventDay" | "firstApprovedOn">,
  today: string,
): boolean {
  const from = adjustment.from === "event" ? commission.eventDay : commission.firstApprovedOn;
  return from === null || daysBetween(from, today) <= adjustment.days;
}

function earningsOf(plan: StoredPlan, sets: Sale["sets"]) {
  const parts = plan.sets.map((set, index) => {
    const { amount = 0, units = 0 } = sets[index] ?? {};
    return {
      set: set.name,
      base: amount,
      quantity: units,
      ...earningOf({
        structure: set.structure,
        base: amount,
        times: plan.basis === "items" ? units : 1,
        places: plan.places,
      }),
    };
  });
  return {
    base: addUp(
      sets.map(({ amount }) => amount),
      plan.places,
    ),
    earned: addUp(
      parts.map(({ amount }) => amount),
      plan.places,
    ),
    // A set that nothing of was sold explains nothing.
    detail: {
      sets: parts.filter(
        ({ base, quantity, amount }) => base || amount || (quantity && !plan.sets[1]),
      ),
    } satisfies CommissionDetail,
  };
}

/** One commission per sale and recipient. */
function followSales(
  plan: StoredPlan,
  found: NonNullable<Awaited<ReturnType<typeof readSales>>>,
  commissions: Balanced[],
  earners: Earners,
  ledger: Ledger,
  today: string,
) {
  const { sales, taken, exists } = found;
  const { clawback } = plan.adjustment;
  const known = new Map<string, Balanced[]>();
  for (const one of commissions)
    known.set(one.recordId ?? "", [...(known.get(one.recordId ?? "") ?? []), one]);
  const settled = (one: Balanced) =>
    !windowOpen(plan, one, today) || !earners.followed(one.recipientId);
  /**
   * After a merge of partners one recipient can have two commissions of a sale. The one that is
   * settled, or else the recipient's own, carries it, and the other goes to zero.
   */
  const carries = (commission: Balanced, sale: Sale) => {
    const same = (known.get(sale.id) ?? []).filter(
      (one) => earners.whoIs(one.recipientId) === sale.recipient,
    );
    const [first] = same.sort(
      (a, b) =>
        Number(settled(b) && b.standing !== 0) - Number(settled(a) && a.standing !== 0) ||
        Number(b.recipientId === sale.recipient) - Number(a.recipientId === sale.recipient) ||
        (a.id < b.id ? -1 : 1),
    );
    return first === commission;
  };
  /** Somebody else keeps the incentive of this sale, so it is not paid a second time. */
  const paidElsewhere = (saleId: string, recipient: string) =>
    (known.get(saleId) ?? []).some(
      (one) => earners.whoIs(one.recipientId) !== recipient && settled(one) && one.standing !== 0,
    );
  for (const commission of commissions) {
    if (settled(commission)) continue;
    const id = commission.recordId ?? "";
    const sale = sales.get(id);
    if (sale?.gone) continue;
    const nothing = { base: 0, earned: 0, detail: { sets: [] }, due: true };
    // Once it earned, a sale stays in the plan unless its date moves out of the calendar.
    if (
      sale?.recipient &&
      sale.recipient === earners.whoIs(commission.recipientId) &&
      earners.earns(
        sale.recipient,
        sale.day ?? commission.eventDay,
        commission.recipientId,
        true,
      ) &&
      carries(commission, sale) &&
      !sale.outside
    ) {
      if (commission.standing === 0 && paidElsewhere(id, sale.recipient)) continue;
      ledger.post(commission, { ...earningsOf(plan, sale.sets), kind: "adjustment", due: true });
    } else if (sale) ledger.post(commission, { ...nothing, kind: "adjustment" });
    else if (
      clawback.kind === "unmet" ||
      (clawback.kind === "criteria" && (taken.has(id) || !exists(id)))
    )
      ledger.post(commission, { ...nothing, kind: "clawback" });
  }
  for (const sale of sales.values()) {
    if (!earners.open || !sale.day || !sale.recipient) continue;
    if (!earners.earns(sale.recipient, sale.day, sale.seller ?? undefined)) continue;
    const others = known.get(sale.id) ?? [];
    if (others.some((one) => earners.whoIs(one.recipientId) === sale.recipient)) continue;
    if (paidElsewhere(sale.id, sale.recipient)) continue;
    const outcome = earningsOf(plan, sale.sets);
    if (!outcome.earned) continue;
    ledger.post(
      newCommission({
        planId: plan.id,
        recipientKind: earners.kind,
        recipientId: sale.recipient,
        sourceKey: `record:${sale.id}`,
        module: plan.event.module,
        recordId: sale.id,
        eventDay: sale.day,
      }),
      { ...outcome, kind: "adjustment", due: true },
    );
  }
}

/** The target of everybody for a period, from the oldest forecast that has one. */
async function forecastTargets(
  tx: Transaction,
  orgId: string,
  measure: "amount" | "quantity",
  { from, to }: { from: string; to: string },
): Promise<ReadonlyMap<string, number>> {
  const rows = rowsOf(
    await tx.execute(sql`SELECT DISTINCT ON (t.node) t.node, t.amount FROM forecasts f
      JOIN forecast_targets t ON t.organization_id = f.organization_id AND t.forecast_id = f.id
      WHERE f.organization_id = ${orgId} AND f.from_day = ${from}::date AND f.to_day = ${to}::date
        AND f.measure = ${measure === "amount" ? "revenue" : "quantity"}
        AND t.node ~ '^user:[0-9a-f-]{36}$' AND t.amount > 0
      ORDER BY t.node, f.archived_at IS NOT NULL, f.created_at, f.id`),
  );
  return new Map(rows.map((row) => [String(row.node).slice(5), Number(row.amount)]));
}

/** One commission per recipient and period: it pays once the target is reached or time is up. */
async function followQuota(
  tx: Transaction,
  ctx: OrgContext,
  plan: StoredPlan,
  found: NonNullable<Awaited<ReturnType<typeof readSales>>>,
  commissions: Balanced[],
  earners: Earners,
  ledger: Ledger,
  { today, fiscalYear }: Clock,
) {
  const { quota } = plan;
  if (!quota) return;
  const last = plan.endedOn ?? plan.to;
  const spanOf = (day: string) => {
    if (quota.period === "plan") return { from: plan.from, to: plan.to };
    const { from, to } = fiscalSpanOf(fiscalYear, quota.period, day);
    return { from, to };
  };
  const keyOf = (recipient: string, from: string) => `${recipient} ${from}`;
  const keyFor = (one: Balanced) => keyOf(earners.whoIs(one.recipientId), one.periodFrom ?? "");
  const known = new Map<string, Balanced>();
  /** After a merge of partners: a second one of the same period, whose sales the first one counts. */
  const doubles: Balanced[] = [];
  for (const one of [...commissions].sort(
    (a, b) =>
      Number(earners.whoIs(b.recipientId) === b.recipientId) -
        Number(earners.whoIs(a.recipientId) === a.recipientId) || (a.id < b.id ? -1 : 1),
  )) {
    if (known.has(keyFor(one))) doubles.push(one);
    else known.set(keyFor(one), one);
  }
  const counting = new Set(
    commissions.flatMap((one) => Object.keys(one.detail.quota?.records ?? {})),
  );
  /** Sales of settled quotas, with whom they were paid to: they count for nobody else. */
  const paidTo = new Map<string, Set<string>>();
  for (const one of commissions) {
    if (one.standing === 0) continue;
    if (windowOpen(plan, one, today) && earners.followed(one.recipientId)) continue;
    for (const id of Object.keys(one.detail.quota?.records ?? {}))
      paidTo.set(id, (paidTo.get(id) ?? new Set()).add(earners.whoIs(one.recipientId)));
  }
  const countedFor = (id: string, recipient: string) =>
    commissions.some(
      (one) =>
        earners.whoIs(one.recipientId) === recipient && one.detail.quota?.records[id] !== undefined,
    );
  type Records = Record<string, [number, number]>;
  const counted = new Map<string, { span: { from: string; to: string }; records: Records }>();
  const placeOf = (recipient: string, span: { from: string; to: string }) => {
    const key = keyOf(recipient, span.from);
    const place = counted.get(key) ?? { span, records: {} };
    counted.set(key, place);
    return place;
  };
  for (const sale of found.sales.values()) {
    if (!sale.day || !sale.recipient) continue;
    const had = counting.has(sale.id);
    if (!earners.earns(sale.recipient, sale.day, sale.seller ?? undefined, had)) continue;
    if (!earners.open && !had) continue;
    if (paidTo.has(sale.id) && !countedFor(sale.id, sale.recipient)) continue;
    const { amount = 0, units = 0 } = sale.sets[0] ?? {};
    if (amount || units)
      placeOf(sale.recipient, spanOf(sale.day)).records[sale.id] = [amount, units];
  }
  const { clawback } = plan.adjustment;
  const lost = new Set<string>();
  for (const one of commissions) {
    const place = placeOf(earners.whoIs(one.recipientId), {
      from: one.periodFrom ?? "",
      to: one.periodTo ?? "",
    });
    for (const [id, value] of Object.entries(one.detail.quota?.records ?? {})) {
      const sale = found.sales.get(id);
      if ((sale && !sale.gone) || place.records[id]) continue;
      const kept =
        sale !== undefined ||
        clawback.kind === "none" ||
        (clawback.kind === "criteria" && !found.taken.has(id) && found.exists(id));
      if (kept) place.records[id] = value;
      else lost.add(one.id);
    }
  }
  const targets = new Map<string, ReadonlyMap<string, number>>();
  for (const [key, { span, records }] of counted) {
    const recipient = key.slice(0, key.indexOf(" "));
    const before = known.get(key);
    if (!earners.followed(recipient) || (before && !windowOpen(plan, before, today))) continue;
    const twice = doubles.filter((one) => keyFor(one) === key);
    if (twice.some((one) => !windowOpen(plan, one, today))) continue;
    for (const one of twice)
      ledger.post(one, {
        ...{ base: 0, earned: 0, kind: "adjustment", due: true },
        // What it counted still tells whose sales they were (`sellersOf`).
        detail: { sets: [], ...(one.detail.quota ? { quota: one.detail.quota } : {}) },
      });
    let target: number | null = null;
    if (quota.target.kind === "fixed") target = quota.target.amount;
    else {
      const own =
        targets.get(span.from) ?? (await forecastTargets(tx, ctx.orgId, quota.measure, span));
      targets.set(span.from, own);
      target = own.get(recipient) ?? null;
    }
    const values = Object.values(records);
    const amount = addUp(
      values.map(([one]) => one),
      plan.places,
    );
    const units = addUp(
      values.map(([, one]) => one),
      9,
    );
    const attained = quota.measure === "amount" ? amount : units;
    const [set] = plan.sets;
    if (!set) return;
    const earning = target
      ? earningOf({ structure: set.structure, base: attained, target, places: plan.places })
      : { amount: 0, parts: [] };
    const over = span.to < today || planState(plan, today) === "ended";
    ledger.post(
      before ??
        newCommission({
          planId: plan.id,
          recipientKind: earners.kind,
          recipientId: recipient,
          sourceKey: `period:${span.from}`,
          module: plan.event.module,
          periodFrom: span.from,
          periodTo: span.to,
          eventDay: span.to < last ? span.to : last,
        }),
      {
        base: amount,
        earned: earning.amount,
        detail: {
          sets: [{ set: set.name, base: amount, quantity: units, ...earning }],
          quota: { target, attained, measure: quota.measure, records },
        },
        kind: before && lost.has(before.id) ? "clawback" : "adjustment",
        due: over || (target !== null && Ratio.of(attained).compare(target) >= 0),
      },
    );
  }
}

/**
 * Which merged company had a sale, by its commissions in any plan. A merge relinks the records, so
 * nothing else tells it, and the place of the other company would decide on sales it never made.
 */
async function sellersOf(
  tx: Transaction,
  orgId: string,
  module: string,
  { kind, merged }: Earners,
): Promise<ReadonlyMap<string, string>> {
  if (!merged.length) return new Map();
  const rows = rowsOf(
    await tx.execute(sql`SELECT DISTINCT ON (s.record) s.record, s.recipient_id FROM (
        SELECT coalesce(c.record_id, q.id) AS record, c.recipient_id, c.id,
          c.record_id IS NULL OR c.earned <> 0 AS had,
          c.recipient_id = ANY(${sql.param([...merged])}::text[]) AS merged
        FROM incentive_commissions c LEFT JOIN LATERAL jsonb_object_keys(
          CASE WHEN c.record_id IS NULL THEN c.detail->'quota'->'records' END) AS q (id) ON true
        WHERE c.organization_id = ${orgId} AND c.recipient_kind = ${kind}
          AND c.module = ${module}) s
      WHERE s.record IS NOT NULL ORDER BY s.record, s.had DESC, s.merged DESC, s.id`),
  );
  return new Map(rows.map((row) => [String(row.record), String(row.recipient_id)]));
}

/** What a finished run was made from; the same again is left out. */
const done = new Map<string, { rows: readonly unknown[]; state: string }>();

/** Brings the incentives of one plan up to date. */
export async function followPlan(ctx: OrgContext, planId: string, now: Date): Promise<void> {
  // Opened before the transaction begins, so that no connection waits for the records.
  await recordStoreOf(ctx);
  const result = await withOrg(ctx, async (tx) => {
    await lockPlan(tx, planId);
    const [plan] = await plansIn(tx, ctx.orgId, planId);
    if (!plan || plan.draft) return null;
    const clock = await clockOf(tx, ctx.orgId, now);
    if (plan.from > clock.today) return null;
    const earners = plan.partners
      ? partnerEarners(PARTNER, plan.partners, await partnerDirectory(tx, ctx, clock.timeZone))
      : userEarners(USER, new Set(await expandPeople(tx, ctx.orgId, plan.recipients)));
    const sellers = await sellersOf(tx, ctx.orgId, plan.event.module, earners);
    const state = JSON.stringify([
      plan.version,
      clock,
      earners.state,
      [...sellers],
      plan.quota?.target.kind === "forecast" ? now.getTime() : null,
    ]);
    const before = done.get(planId);
    const store = await recordStoreOf(ctx);
    const rows = [plan.event.module, ...(plan.partners ? PARTNER_SOURCES : [])].map(
      (module) => store.modules.get(module)?.records,
    );
    if (before?.state === state && before.rows.every((one, index) => one === rows[index]))
      return null;
    const found = await readSales(ctx, plan, earners, sellers, clock, now);
    if (!found) return null;
    const commissions = await commissionsIn(tx, ctx.orgId, { planId });
    const ledger = new Ledger(plan, clock.today);
    if (plan.type === "quota")
      await followQuota(tx, ctx, plan, found, commissions, earners, ledger, clock);
    else followSales(plan, found, commissions, earners, ledger, clock.today);
    await ledger.store(tx, ctx.orgId);
    await notifyApprovers(tx, ctx.orgId, plan, ledger.waiting);
    return { rows, state };
  });
  // Only what is stored counts as done.
  if (result) done.set(planId, result);
}
