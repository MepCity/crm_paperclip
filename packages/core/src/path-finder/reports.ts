import { sql } from "drizzle-orm";
import { iso, isUuid, type Row, rowsOf } from "../approvals/shared";
import { NotFoundError } from "../errors";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import type { FinderDetail, FinderReports, TrailSummary, TrailVisit } from "./model";

const visitsFor = (orgId: string, finderId: string) => sql`
  SELECT v.* FROM path_finder_visits v JOIN path_finder_trails t
    ON (v.organization_id, v.trail_id) = (t.organization_id, t.id)
  WHERE v.organization_id = ${orgId} AND t.finder_id = ${finderId}
    AND v.occurred_at >= now() - interval '12 months'`;
const order = sql`occurred_at, event_order, position`;
const PATHS_PAGE_SIZE = 50;

export async function pathFinderReports(
  ctx: OrgContext,
  finder: FinderDetail,
  contains: readonly string[],
  options?: { view: "paths" | "sankey" | "journey"; page: number },
): Promise<FinderReports> {
  const pathPage = options?.view === "paths" ? options.page : 0;
  const withPaths = !options || options.view === "paths";
  const withFlows = options?.view !== "paths";
  return withOrg(ctx, async (tx) => {
    const [row] = rowsOf(
      await tx.execute(sql`
      WITH visits AS (${visitsFor(ctx.orgId, finder.id)}),
      sequences AS (
        SELECT trail_id, array_agg(stage_id ORDER BY ${order}) AS states
        FROM visits GROUP BY trail_id
      ), included AS (
        SELECT * FROM sequences
        WHERE states @> ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(contains)}::jsonb))
      ), paths AS (
        SELECT states, count(*)::int AS count FROM included WHERE ${withPaths}
        GROUP BY states ORDER BY count DESC, states
        LIMIT ${PATHS_PAGE_SIZE + 1} OFFSET ${pathPage * PATHS_PAGE_SIZE}
      ), steps AS (
        SELECT v.stage_id AS destination, lag(v.stage_id) OVER (
          PARTITION BY v.trail_id ORDER BY ${order}
        ) AS source FROM visits v JOIN included i USING (trail_id) WHERE ${withFlows}
      ), flows AS (
        SELECT source AS "from", destination AS "to", count(*)::int AS count
        FROM steps WHERE source IS NOT NULL GROUP BY source, destination
      ), state_names AS (
        SELECT DISTINCT ON (stage_id) stage_id AS id, stage_name AS name
        FROM visits ORDER BY stage_id, occurred_at DESC, event_order DESC, position DESC
      )
      SELECT
        coalesce((SELECT jsonb_agg(paths ORDER BY count DESC, states) FROM paths), '[]') AS paths,
        coalesce((SELECT jsonb_agg(flows ORDER BY "from", "to") FROM flows), '[]') AS flows,
        coalesce((SELECT jsonb_agg(state_names ORDER BY id) FROM state_names), '[]') AS states`),
    );
    const historical = (row?.states ?? []) as FinderReports["states"];
    const names = new Map(finder.stages.map(({ id, name }) => [id, name]));
    for (const { id, name } of historical) if (!names.has(id)) names.set(id, name);
    const paths = (row?.paths ?? []) as FinderReports["paths"];
    return {
      states: [...names].map(([id, name]) => ({ id, name })),
      paths: paths.slice(0, PATHS_PAGE_SIZE),
      hasMorePaths: paths.length > PATHS_PAGE_SIZE,
      flows: (row?.flows ?? []) as FinderReports["flows"],
    };
  });
}

function visitOf(row: Row): TrailVisit {
  return {
    id: String(row.id),
    stage: String(row.stage_name),
    occurredAt: iso(row.occurred_at) as string,
    module: typeof row.record_module === "string" ? row.record_module : null,
    recordId: typeof row.record_id === "string" ? row.record_id : null,
  };
}

export const TRAILS_PAGE_SIZE = 50;

export async function pathFinderTrails(ctx: OrgContext, finderId: string, page: number) {
  if (!isUuid(finderId)) throw new NotFoundError();
  const rows = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`
    SELECT t.id AS trail_id, t.started_at, latest.*, previous.stage_name AS previous
    FROM path_finder_trails t
    JOIN LATERAL (
      SELECT v.* FROM path_finder_visits v WHERE (v.organization_id, v.trail_id) = (t.organization_id, t.id)
        AND v.occurred_at >= now() - interval '12 months'
      ORDER BY occurred_at DESC, event_order DESC, position DESC LIMIT 1
    ) latest ON true
    LEFT JOIN LATERAL (
      SELECT v.stage_name FROM path_finder_visits v
      WHERE (v.organization_id, v.trail_id) = (t.organization_id, t.id)
        AND v.occurred_at >= now() - interval '12 months'
      ORDER BY occurred_at DESC, event_order DESC, position DESC OFFSET 1 LIMIT 1
    ) previous ON true
    WHERE t.organization_id = ${ctx.orgId} AND t.finder_id = ${finderId}
      AND NOT t.closed AND t.entered_at >= now() - interval '12 months'
    ORDER BY t.entered_at DESC, t.id DESC LIMIT ${TRAILS_PAGE_SIZE + 1} OFFSET ${page * TRAILS_PAGE_SIZE}`),
    ),
  );
  const trails: TrailSummary[] = rows.slice(0, TRAILS_PAGE_SIZE).map((row) => ({
    id: String(row.trail_id),
    startedAt: iso(row.started_at) as string,
    previous: typeof row.previous === "string" ? row.previous : null,
    current: visitOf(row),
  }));
  return { trails, hasMore: rows.length > TRAILS_PAGE_SIZE };
}

export async function pathFinderVisits(ctx: OrgContext, finderId: string, trailId: string) {
  if (!isUuid(finderId) || !isUuid(trailId)) throw new NotFoundError();
  const rows = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`
    SELECT * FROM (${visitsFor(ctx.orgId, finderId)}) v
    WHERE trail_id = ${trailId} ORDER BY ${order}`),
    ),
  );
  if (!rows.length) throw new NotFoundError();
  return rows.map(visitOf);
}
