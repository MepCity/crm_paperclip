import { sql } from "drizzle-orm";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { loadRejectReasons } from "./reject-reasons";
import { isUuid, requireProcessAdmin, rowsOf } from "./shared";
import type { ActionKind, RequestStatus } from "./types";
import { REVIEW_STATES, type ReviewState, type ReviewUsage } from "./usage-model";

interface Step {
  action: ActionKind;
  at: number;
}

/**
 * The rounds of one review, in milliseconds. A round begins when the record is handed in and ends
 * with the decision: a rejection, or the approval of the last reviewer who is asked. While the
 * record is deleted nobody waits for it.
 */
export function reviewRounds(
  steps: readonly Step[],
  status: RequestStatus,
  now: number,
): { ended: number[]; open: number | null } {
  const ended: number[] = [];
  let round: { waited: number; since: number | null; approved: number | null } | null = null;
  const waited = (
    { waited: before, since }: { waited: number; since: number | null },
    at: number,
  ) => before + (since === null ? 0 : at - since);
  for (const { action, at } of steps) {
    if (!round) {
      if (action === "submitted") round = { waited: 0, since: at, approved: null };
    } else if (action === "rejected") {
      ended.push(waited(round, at));
      round = null;
    } else if (action === "approved") round.approved = waited(round, at);
    else if (action === "record_deleted") {
      round.waited = waited(round, at);
      round.since = null;
    } else if (action === "record_restored") round.since = at;
  }
  if (round && status === "approved") ended.push(round.approved ?? round.waited);
  const open = status === "waiting_review" || status === "in_review";
  return { ended, open: round && open ? waited(round, now) : null };
}

/** What the review processes did, for whoever sets them up. */
export function reviewUsage(
  ctx: OrgContext,
  filter: { module?: string | undefined; processId?: string | undefined } = {},
  now: Date = new Date(),
): Promise<ReviewUsage> {
  return withOrg(ctx, async (tx) => {
    await requireProcessAdmin(tx, ctx);
    const processes = rowsOf(
      await tx.execute(sql`SELECT p.id, p.name, p.module, p.deleted_at IS NOT NULL AS deleted
        FROM approval_processes p WHERE p.organization_id = ${ctx.orgId} AND p.kind = 'review'
          AND (p.deleted_at IS NULL OR EXISTS (SELECT 1 FROM approval_requests r
            WHERE r.organization_id = p.organization_id AND r.process_id = p.id))
        ORDER BY p.deleted_at IS NOT NULL, lower(p.name), p.id`),
    ).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      module: String(row.module),
      deleted: row.deleted === true,
    }));
    const { module, processId } = filter;
    // The module is that of the record: a process can be moved to another module.
    const chosen = sql`r.organization_id = ${ctx.orgId} AND r.kind = 'review'
      ${module ? sql`AND r.record_module = ${module}` : sql``}
      ${processId ? (isUuid(processId) ? sql`AND r.process_id = ${processId}` : sql`AND false`) : sql``}`;
    const actions = sql`approval_actions a JOIN approval_requests r
      ON r.organization_id = a.organization_id AND r.id = a.request_id`;

    const states = Object.fromEntries(REVIEW_STATES.map((state) => [state, 0])) as Record<
      ReviewState,
      number
    >;
    for (const row of rowsOf(
      await tx.execute(sql`SELECT state, count(*) AS n FROM (
          SELECT DISTINCT ON (r.process_id, r.record_module, r.record_id) CASE
            WHEN r.status = 'approved' THEN 'reviewed'
            WHEN r.status = 'recalled' THEN 'closed'
            WHEN r.status IN ('waiting_rereview', 'rejected') THEN 'rejected'
            WHEN EXISTS (SELECT 1 FROM approval_request_approvers v
              WHERE v.organization_id = r.organization_id AND v.request_id = r.id
                AND v.step = r.current_step AND v.state = 'approved') THEN 'in_progress'
            WHEN EXISTS (SELECT 1 FROM approval_actions x
              WHERE x.organization_id = r.organization_id AND x.request_id = r.id
                AND x.action = 'rejected') THEN 'waiting_again'
            ELSE 'waiting' END AS state
          FROM approval_requests r WHERE ${chosen}
          ORDER BY r.process_id, r.record_module, r.record_id, r.submitted_at DESC, r.id DESC
        ) latest GROUP BY state`),
    ))
      states[row.state as ReviewState] = Number(row.n);

    const fields = rowsOf(
      await tx.execute(sql`SELECT r.record_module, f->>'field' AS field,
          count(DISTINCT r.record_id) FILTER (WHERE (f->>'approved')::boolean) AS approved,
          count(DISTINCT r.record_id) FILTER (WHERE NOT (f->>'approved')::boolean) AS rejected
        FROM ${actions} CROSS JOIN LATERAL jsonb_array_elements(a.review_fields) f
        WHERE ${chosen} GROUP BY 1, 2 ORDER BY rejected DESC, approved DESC, 1, 2`),
    ).map((row) => ({
      module: String(row.record_module),
      field: String(row.field),
      approved: Number(row.approved),
      rejected: Number(row.rejected),
    }));
    const [older] = rowsOf(
      await tx.execute(sql`SELECT count(*) AS n FROM ${actions}
        WHERE ${chosen} AND a.action IN ('approved', 'rejected') AND a.review_fields IS NULL`),
    );
    const { reasons: list } = await loadRejectReasons(tx, ctx.orgId);
    const reasons = rowsOf(
      await tx.execute(sql`SELECT reason, count(DISTINCT (r.record_module, r.record_id)) AS n,
          coalesce(jsonb_agg(DISTINCT a.reject_reason_names -> reason), '[]') AS names
        FROM ${actions} LEFT JOIN LATERAL unnest(a.reject_reasons) reason ON true
        WHERE ${chosen} AND a.action = 'rejected' GROUP BY 1 ORDER BY n DESC, 1 NULLS LAST`),
    ).map((row) => {
      const now = list.find(({ id }) => id === row.reason);
      const used = row.reason ? (row.names as (string | null)[]) : [];
      const name = now ? now.name : (used[0] ?? null);
      return {
        ...{ reason: row.reason ? String(row.reason) : null, name },
        ...{ earlier: used.filter((other) => other !== name), active: now?.active ?? false },
        records: Number(row.n),
      };
    });

    const waits = new Map<string, { ended: number[]; open: number[] }>();
    for (const row of rowsOf(
      await tx.execute(sql`SELECT r.process_id, r.status,
          jsonb_agg(jsonb_build_object('action', a.action,
            'at', (extract(epoch FROM a.acted_at) * 1000)::float8) ORDER BY a.acted_at, a.id) AS steps
        FROM ${actions} WHERE ${chosen} GROUP BY r.organization_id, r.id, r.process_id, r.status`),
    )) {
      const { ended, open } = reviewRounds(
        row.steps as Step[],
        row.status as RequestStatus,
        now.getTime(),
      );
      const key = String(row.process_id);
      const known = waits.get(key) ?? { ended: [], open: [] };
      known.ended.push(...ended);
      if (open !== null) known.open.push(open);
      waits.set(key, known);
    }
    const seconds = (value: number) => Math.max(0, Math.round(value / 1000));
    const longest = (list: readonly number[]) =>
      list.length ? seconds(list.reduce((a, b) => Math.max(a, b))) : null;
    return {
      ...{ processes, states, fields, reasons },
      decisionsWithoutFields: Number(older?.n ?? 0),
      waits: [...waits]
        .map(([id, { ended, open }]) => ({
          ...{ processId: id, rounds: ended.length, longest: longest(ended) },
          average: ended.length
            ? seconds(ended.reduce((sum, value) => sum + value, 0) / ended.length)
            : null,
          ...{ open: open.length, longestOpen: longest(open) },
        }))
        .filter(({ rounds, open }) => rounds + open > 0)
        .sort((a, b) => (b.average ?? 0) - (a.average ?? 0)),
    };
  });
}
