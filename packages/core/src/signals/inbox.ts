import { type SQL, sql } from "drizzle-orm";
import { keptRecords } from "../access/context";
import { iso, isUuid, type Row, rowsOf } from "../approvals/shared";
import { isAppError, NotFoundError, ValidationError } from "../errors";
import { recordLabel } from "../feeds/service";
import { getNotificationService, type NotificationPage } from "../notifications";
import type { RecordScanner } from "../records/contract";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import type { RecordKey } from "./events";
import {
  customIdOf,
  type SignalAction,
  type SignalPage,
  type SignalSource,
  type SignalView,
} from "./model";

/** What one person may see at this moment. */
export interface SignalReader extends RecordScanner {
  isHidden(module: string, field: string): boolean;
}

interface Refs {
  id: string;
  record: RecordKey;
  cause: RecordKey | null;
  fields: readonly string[];
}
interface Names {
  record: string | null;
  cause: string | null;
}

/**
 * The signals whose record, cause and values the person may see now, with the names as they see
 * them. Asked at the delivery and again at every look: rights change and records move on.
 */
export async function readable(
  reader: SignalReader,
  signals: readonly Refs[],
): Promise<ReadonlyMap<string, Names>> {
  const wanted = new Map<string, Set<string>>();
  for (const { record, cause } of signals)
    for (const { module, id } of cause ? [record, cause] : [record])
      wanted.set(module, (wanted.get(module) ?? new Set()).add(id));
  const names = new Map<string, string | null>();
  for (const [module, ids] of wanted)
    try {
      for (const record of await reader.scan(module, { ids }))
        if (record) names.set(`${module}:${record.id}`, titleOf(record));
    } catch (error) {
      if (!isAppError(error)) throw error;
      // The person has no access to the module, or it was deleted: none of its records shows.
    }
  const found = new Map<string, Names>();
  for (const { id, record, cause, fields } of signals) {
    const own = `${record.module}:${record.id}`;
    const from = cause ? `${cause.module}:${cause.id}` : null;
    if (!names.has(own) || (from !== null && !names.has(from))) continue;
    if (
      fields.some((field) => {
        const [module = "", name = ""] = field.split(".");
        return reader.isHidden(module, name);
      })
    )
      continue;
    found.set(id, {
      record: names.get(own) ?? null,
      cause: from === null ? null : (names.get(from) ?? null),
    });
  }
  return found;
}

const TITLES = ["Event_Title", "Appointment_Name", "Campaign_Name", "Note_Title"];
function titleOf(record: Parameters<typeof recordLabel>[0]): string | null {
  const known = recordLabel(record);
  if (known) return known;
  for (const field of TITLES) {
    const value = record.fields[field];
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

const COLUMNS = sql.raw(`s.id, s.source, s.record_module, s.record_id, s.cause_module, s.cause_id,
  s.fields, s.subject, s.message, s.actions, s.raised_at, d.label, d.service,
  d.icon IS NOT NULL AS has_icon`);
const FROM = sql.raw(`signals s LEFT JOIN signal_definitions d
  ON d.organization_id = s.organization_id AND d.id = s.definition_id`);

const refsOf = (row: Row): Refs => ({
  id: String(row.id),
  record: { module: String(row.record_module), id: String(row.record_id) },
  cause: row.cause_id ? { module: String(row.cause_module), id: String(row.cause_id) } : null,
  fields: (row.fields ?? []) as string[],
});

/** The rows as the person may see them; the others are left out without a trace. */
async function views(reader: SignalReader, rows: readonly Row[]): Promise<Map<string, SignalView>> {
  const seen = rows.length ? await readable(reader, rows.map(refsOf)) : new Map<string, Names>();
  return new Map(
    rows.flatMap((row) => {
      const { id, record, cause } = refsOf(row);
      const names = seen.get(id);
      if (!names) return [];
      const source = row.source as SignalSource;
      const view: SignalView = {
        id,
        source,
        custom:
          customIdOf(source) === null
            ? null
            : {
                label: String(row.label),
                service: String(row.service),
                hasIcon: row.has_icon === true,
              },
        record: { ...record, name: names.record },
        cause: cause ? { ...cause, name: names.cause } : null,
        subject: String(row.subject),
        message: String(row.message),
        actions: (row.actions ?? []) as SignalAction[],
        raisedAt: iso(row.raised_at),
      };
      return [[id, view] as const];
    }),
  );
}

const byIds = (ctx: OrgContext, ids: readonly string[]): Promise<Row[]> =>
  ids.length
    ? withOrg(ctx, async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT ${COLUMNS} FROM ${FROM}
            WHERE s.organization_id = ${ctx.orgId}
              AND s.id = ANY(${sql.param([...ids])}::uuid[])`),
        ),
      )
    : Promise.resolve([]);

const ROUNDS = 5;
/** Unseen signals that are looked at for the number on the bell, which stops at 99 anyway. */
const COUNTED = 200;

type ListQuery = Parameters<ReturnType<typeof getNotificationService>["list"]>[1];

/**
 * The list behind the bell: the stored notifications, where a signal shows only while the person
 * may see what it tells. `reader` is asked for only when there is a signal.
 */
export async function listNotifications(
  ctx: OrgContext,
  reader: () => Promise<SignalReader>,
  query: ListQuery = {},
): Promise<NotificationPage> {
  const items: NotificationPage["items"] = [];
  // Some name their record in the text, so a program does not get those of a record kept back.
  const kept = new Set((await keptRecords(ctx)).map(({ id }) => id));
  let cursor = query.cursor;
  for (let round = 0; ; round++) {
    const page = await getNotificationService().list(ctx, { ...query, cursor });
    const signals = page.items.flatMap(({ signalId }) => (signalId ? [signalId] : []));
    const seen = signals.length
      ? await views(await reader(), await byIds(ctx, signals))
      : new Map<string, SignalView>();
    for (const item of page.items) {
      const signal = item.signalId ? seen.get(item.signalId) : undefined;
      if (item.signalId && !signal) continue;
      if (kept.size && Object.values(item.subject).some((value) => kept.has(String(value))))
        continue;
      items.push(signal ? { ...item, signal } : item);
    }
    cursor = page.nextCursor ?? undefined;
    if (!cursor || items.length || round >= ROUNDS) return { items, nextCursor: cursor ?? null };
  }
}

export async function countUnseen(
  ctx: OrgContext,
  reader: () => Promise<SignalReader>,
): Promise<{ count: number }> {
  const { count, signals } = await withOrg(ctx, async (tx) => {
    const [row] = rowsOf(
      await tx.execute(sql`SELECT count(*)::int AS count FROM notifications
        WHERE organization_id = ${ctx.orgId} AND recipient_user_id = ${ctx.userId}
          AND seen_at IS NULL AND kind <> 'signal'`),
    );
    return {
      count: Number(row?.count ?? 0),
      signals: rowsOf(
        await tx.execute(sql`SELECT ${COLUMNS} FROM ${FROM} WHERE s.organization_id = ${ctx.orgId}
          AND s.id IN (SELECT signal_id FROM notifications
            WHERE organization_id = ${ctx.orgId} AND recipient_user_id = ${ctx.userId}
              AND seen_at IS NULL AND kind = 'signal' ORDER BY created_at DESC LIMIT ${COUNTED})`),
      ),
    };
  });
  if (!signals.length) return { count };
  return { count: count + (await readable(await reader(), signals.map(refsOf))).size };
}

/** Whether the person may still see what a notification tells; `markRead` answers with its text. */
export async function readNotification(
  ctx: OrgContext,
  reader: () => Promise<SignalReader>,
  id: string,
) {
  const item = await getNotificationService().markRead(ctx, id);
  if (!item.signalId) return item;
  const signal = (await views(await reader(), await byIds(ctx, [item.signalId]))).get(
    item.signalId,
  );
  if (!signal) throw new NotFoundError();
  return { ...item, signal };
}

export const SIGNALS_PER_PAGE = 20;

/** The signals of one record, newest first, for whoever may see the record. */
export async function recordSignals(
  ctx: OrgContext,
  reader: () => Promise<SignalReader>,
  record: RecordKey,
  { cursor, limit = SIGNALS_PER_PAGE }: { cursor?: string | undefined; limit?: number } = {},
): Promise<SignalPage> {
  if (cursor !== undefined && !isUuid(cursor))
    throw new ValidationError({ cursor: ["The cursor is not valid."] });
  const access = await reader();
  // The same answer for a record that does not exist and one that is not theirs to see.
  let found = false;
  try {
    for (const one of await access.scan(record.module, { ids: new Set([record.id]) }))
      found ||= one !== null;
  } catch {
    found = false;
  }
  if (!found) throw new NotFoundError();
  const signals: SignalView[] = [];
  let from: string | undefined = cursor;
  for (let round = 0; ; round++) {
    const after: SQL = from ? sql`AND s.id < ${from}::uuid` : sql``;
    const rows = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT ${COLUMNS} FROM ${FROM} WHERE s.organization_id = ${ctx.orgId}
          AND s.record_module = ${record.module} AND s.record_id = ${record.id} ${after}
          ORDER BY s.id DESC LIMIT ${limit + 1}`),
      ),
    );
    const page = rows.slice(0, limit);
    const seen = await views(access, page);
    signals.push(...page.flatMap((row) => seen.get(String(row.id)) ?? []));
    from = rows.length > limit ? String(page.at(-1)?.id) : undefined;
    if (!from || signals.length || round >= ROUNDS) return { signals, nextCursor: from ?? null };
  }
}
