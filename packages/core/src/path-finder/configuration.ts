import { sql } from "drizzle-orm";
import { z } from "zod";
import { getAccessSnapshot } from "../access";
import { iso, isUuid, pgCode, rowsOf } from "../approvals/shared";
import { criteriaSchema } from "../customization/schema";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../errors";
import { DEFAULT_ORGANIZATION_TIME_ZONE } from "../format";
import { isClosed } from "../masking/model";
import { criteriaRows } from "../records/criteria-pattern";
import { validateCriteria } from "../records/fixture/query";
import { afterOrgTransaction, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  type FinderConfiguration,
  type FinderDetail,
  type FinderSummary,
  type PathFinderStage,
  READY_PATH_FINDER,
  stagesOf,
  TOUCHPOINT_TYPES,
  type TouchpointModule,
  type TrackingStage,
} from "./model";

const identifier = z.string().min(1).max(128);
const description = z.string().trim().max(4000);
const point = z.strictObject({
  id: identifier,
  type: z.enum(TOUCHPOINT_TYPES),
  module: identifier,
  layout: identifier.nullable(),
  criteria: criteriaSchema.nullable(),
  identifiers: z.array(identifier).min(1).max(5),
});
const stage = z.strictObject({
  id: identifier,
  name: z.string().trim().min(1).max(100),
  description,
  end: z.boolean(),
  touchpoints: z.array(point).min(1).max(5),
});

export const finderNameSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  description,
});

export const finderSaveSchema = finderNameSchema.extend({
  stages: z.array(stage).max(50),
  mode: z.enum(["draft", "start", "new_version", "override"]),
  updatedAt: z.string().datetime({ offset: true }),
});

export type FinderSave = z.infer<typeof finderSaveSchema>;

function distinct(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

export function validateFinder(
  input: FinderSave,
  modules: Readonly<Record<string, TouchpointModule>>,
) {
  const { stages, mode } = input;
  if (
    !distinct(stages.map(({ id }) => id)) ||
    !distinct(stages.map(({ name }) => name.trim().toLowerCase()))
  )
    throw new ValidationError({
      stages: [errorText("finderStagesUnique", "Stage names must be unique.")],
    });
  if (mode !== "draft" && !stages.some(({ end }) => end))
    throw new ValidationError({ stages: [errorText("finderEndRequired", "Choose an end state.")] });
  for (const stage of stages) {
    if (!distinct(stage.touchpoints.map(({ id }) => id)))
      throw new ValidationError({
        touchpoints: [errorText("finderDistinctPoints", "Choose distinct touchpoints.")],
      });
    for (const point of stage.touchpoints) {
      const module = modules[point.module];
      const available = new Map(
        module?.fields.filter((field) => !isClosed(field)).map((field) => [field.apiName, field]),
      );
      if (
        !module ||
        (point.layout !== null && !module.layouts.some(({ id }) => id === point.layout)) ||
        !distinct(point.identifiers) ||
        point.identifiers.some((field) => !available.has(field)) ||
        criteriaRows(point.criteria).length > 50
      )
        throw new ValidationError({
          touchpoints: [
            errorText(
              "finderInvalidPoint",
              "Choose a valid layout and visible fields of the module.",
            ),
          ],
        });
      if (point.criteria) validateCriteria(point.criteria, available);
    }
  }
}

type Row = Record<string, unknown>;
const summaryOf = (row: Row): FinderSummary => ({
  id: String(row.id),
  name: String(row.name),
  status: row.status as FinderSummary["status"],
  updatedAt: iso(row.updated_at) as string,
  updatedBy: typeof row.modified_by === "string" ? row.modified_by : null,
  activeVersion: typeof row.active_version === "number" ? row.active_version : null,
  currentRecords: Number(row.current_records ?? 0),
});

const detailOf = (row: Row): FinderDetail => ({
  ...summaryOf(row),
  description: String(row.description),
  stages: stagesOf(row.stages as (PathFinderStage | TrackingStage)[]),
  limited: row.limited === true,
});

const fields = sql`p.*, u.name AS modified_by,
  (SELECT count(*) FROM path_finder_trails t WHERE t.organization_id = p.organization_id
    AND t.finder_id = p.id AND NOT t.closed AND t.entered_at >= now() - interval '12 months') AS current_records`;

export const listPathFinders = (ctx: OrgContext): Promise<FinderDetail[]> =>
  withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`
    SELECT ${fields} FROM path_finders p LEFT JOIN users u ON u.id = p.updated_by
    WHERE p.organization_id = ${ctx.orgId} ORDER BY p.updated_at DESC, p.id`),
    ).map(detailOf),
  );

export async function getPathFinder(ctx: OrgContext, id: string): Promise<FinderDetail> {
  if (!isUuid(id)) throw new NotFoundError();
  const [row] = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT ${fields},
    EXISTS (SELECT 1 FROM path_finder_daily WHERE organization_id = ${ctx.orgId}
      AND day = (clock_timestamp() AT TIME ZONE ${ctx.orgTimeZone ?? DEFAULT_ORGANIZATION_TIME_ZONE})::date AND limited) AS limited
    FROM path_finders p LEFT JOIN users u ON u.id = p.updated_by
    WHERE p.organization_id = ${ctx.orgId} AND p.id = ${id}`),
    ),
  );
  if (!row) throw new NotFoundError();
  return detailOf(row);
}

export async function assertPathFinderAdmin(ctx: OrgContext): Promise<void> {
  if ((await getAccessSnapshot(ctx)).profileKind !== "administrator") throw new ForbiddenError();
}

export async function insertReadyPathFinder(tx: Transaction, orgId: string): Promise<void> {
  await tx.execute(sql`INSERT INTO path_finders (organization_id, name, stages)
    VALUES (${orgId}, ${READY_PATH_FINDER.name}, ${JSON.stringify(READY_PATH_FINDER.stages)}::jsonb)`);
}

async function uniqueName<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (pgCode(error) === "23505")
      throw new ConflictError(errorText("finderNameInUse", "A PathFinder already has this name."));
    throw error;
  }
}

export async function createPathFinder(ctx: OrgContext, input: z.infer<typeof finderNameSchema>) {
  return uniqueName(() =>
    withOrg(ctx, async (tx) => {
      await assertPathFinderAdmin(ctx);
      const [row] = rowsOf(
        await tx.execute(sql`INSERT INTO path_finders
      (organization_id, name, description, updated_by)
      VALUES (${ctx.orgId}, ${input.name}, ${input.description}, ${ctx.userId}) RETURNING *`),
      );
      if (!row) throw new Error("PathFinder insert returned no row.");
      return detailOf(row);
    }),
  );
}

async function lockedFinder(tx: Transaction, orgId: string, id: string) {
  const [row] = rowsOf(
    await tx.execute(sql`SELECT * FROM path_finders
    WHERE organization_id = ${orgId} AND id = ${id} FOR UPDATE`),
  );
  if (!row) throw new NotFoundError();
  return row;
}

export async function savePathFinder(
  ctx: OrgContext,
  id: string,
  input: FinderSave,
  invalidate: (orgId: string) => void,
) {
  if (!isUuid(id)) throw new NotFoundError();
  await uniqueName(() =>
    withOrg(ctx, async (tx) => {
      await assertPathFinderAdmin(ctx);
      const current = await lockedFinder(tx, ctx.orgId, id);
      if (
        iso(current.updated_at) !== input.updatedAt ||
        (current.status === "active"
          ? !["new_version", "override"].includes(input.mode)
          : !["start", "draft"].includes(input.mode))
      )
        throw new ConflictError(
          errorText("finderChanged", "The PathFinder changed. Open it again."),
        );
      const stages = JSON.stringify(input.stages);
      const active = input.mode !== "draft";
      const [latest] = rowsOf(
        await tx.execute(sql`SELECT max(number) AS number FROM path_finder_versions
      WHERE organization_id = ${ctx.orgId} AND finder_id = ${id}`),
      );
      const version =
        input.mode === "override"
          ? Number(current.active_version)
          : Number(latest?.number ?? 0) + 1;
      if (active) {
        await tx.execute(sql`INSERT INTO path_finder_versions (organization_id, finder_id, number, stages, started_at)
        VALUES (${ctx.orgId}, ${id}, ${version}, ${stages}::jsonb, clock_timestamp())
        ON CONFLICT (organization_id, finder_id, number) DO UPDATE SET stages = excluded.stages`);
      }
      await tx.execute(sql`UPDATE path_finders SET name = ${input.name}, description = ${input.description},
      stages = ${stages}::jsonb, updated_by = ${ctx.userId},
      updated_at = greatest(date_trunc('milliseconds', updated_at) + interval '1 millisecond', clock_timestamp()),
      status = CASE WHEN ${active} THEN 'active' ELSE status END,
      active_version = CASE WHEN ${active} THEN ${version} ELSE active_version END,
      tracking_since = CASE WHEN ${input.mode === "start"} THEN clock_timestamp() ELSE tracking_since END
      WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      afterOrgTransaction()?.(async () => invalidate(ctx.orgId));
    }),
  );
  return getPathFinder(ctx, id);
}

export async function endPathFinder(
  ctx: OrgContext,
  id: string,
  action: "deactivate" | "delete",
  invalidate: (orgId: string) => void,
) {
  if (!isUuid(id)) throw new NotFoundError();
  await withOrg(ctx, async (tx) => {
    await assertPathFinderAdmin(ctx);
    const current = await lockedFinder(tx, ctx.orgId, id);
    if (action === "delete")
      await tx.execute(
        sql`DELETE FROM path_finders WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
      );
    else {
      if (current.status !== "active")
        throw new ConflictError(errorText("finderInactive", "PathFinder is inactive."));
      await tx.execute(sql`UPDATE path_finders SET status = 'inactive', updated_at = clock_timestamp(),
        updated_by = ${ctx.userId} WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      await tx.execute(sql`UPDATE path_finder_trails SET closed = true, identifiers = '{}'
        WHERE organization_id = ${ctx.orgId} AND finder_id = ${id} AND NOT closed`);
    }
    afterOrgTransaction()?.(async () => invalidate(ctx.orgId));
  });
}

export async function exportPathFinders(ctx: OrgContext): Promise<FinderConfiguration[]> {
  return withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`
    SELECT name, description, stages FROM path_finders WHERE organization_id = ${ctx.orgId}
    ORDER BY name, id`),
    ).map((row) => ({
      name: String(row.name),
      description: String(row.description),
      stages: stagesOf(row.stages as (TrackingStage | PathFinderStage)[]),
    })),
  );
}
