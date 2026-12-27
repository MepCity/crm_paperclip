import {
  packReportColumns,
  unpackReportColumns,
} from "../../core/src/definitions/report-categories";
import type {
  DefinitionFamily,
  DefinitionRepository,
  DefinitionRow,
  OrganizationAddress,
  ReportChart,
  ReportDefinition,
  ReportInput,
} from "../../core/src/definitions/types";
import { readyReportId } from "../../core/src/definitions/types";
import type { OrgContext } from "../../core/src/tenancy/types";
import type { createTenantDatabase, OrgTransaction } from "./tenancy";

export type TenantDatabase = Awaited<ReturnType<typeof createTenantDatabase>>;
// Fixed table names are trusted metadata, never interpolated request identifiers.
const tables = new Set<DefinitionFamily>([
  "report_definitions",
  "assignment_shells",
  "organization_email_addresses",
]);
const reject = (definitionCode: "conflict" | "not_found" | "unavailable" | "validation"): never => {
  throw { definitionCode };
};
function table(family: DefinitionFamily): string {
  if (!tables.has(family)) return reject("unavailable");
  return family;
}
function project(family: DefinitionFamily, r: Record<string, unknown>): DefinitionRow {
  const base = { id: String(r.id) };
  const stamp = (v: unknown) => (v as Date).toISOString();
  if (family === "organization_email_addresses")
    return {
      ...base,
      displayName: String(r.display_name),
      address: String(r.address_normalized),
      profileIds: (r.profile_ids as string[] | null) ?? null,
      status: r.status === "verified" ? "verified" : "unverified",
      createdBy: String(r.created_by),
      createdAt: stamp(r.created_at),
    };
  const named = {
    ...base,
    module: String(r.module),
    name: String(r.name),
    description: String(r.description),
  };
  if (family === "assignment_shells")
    return {
      ...named,
      kind: "assignment",
      revision: String(r.revision),
      enabled: false,
      entries: [],
      fallback: null,
      position: 0,
    };
  return {
    ...named,
    ...unpackReportColumns(r.columns as Parameters<typeof unpackReportColumns>[0]),
    criteria: r.criteria as ReportInput["criteria"],
    ...(typeof r.quick_view_id === "string" ? { quickViewId: r.quick_view_id } : {}),
    grouping: (r.grouping ?? []) as ReportInput["grouping"],
    aggregates: r.aggregates as ReportInput["aggregates"],
    sort: r.sort as ReportInput["sort"],
    folder: String(r.folder),
    ...((r.related as unknown[]).length
      ? { related: r.related as NonNullable<ReportInput["related"]> }
      : {}),
    revision: Number(r.revision),
    createdBy: String(r.created_by),
    updatedBy: String(r.updated_by),
    createdAt: stamp(r.created_at),
    updatedAt: stamp(r.updated_at),
    ...readyReportId(r.idempotency_key),
  };
}
/** Deleted reports stay in the table so that they can be restored. */
const present = (family: DefinitionFamily) =>
  family === "report_definitions" ? "and deleted_at is null" : "";
const readTable = (family: DefinitionFamily) =>
  family === "organization_email_addresses"
    ? `(select a.id, a.organization_id, a.display_name, a.address_normalized, a.profile_ids,
        a.created_by, a.created_at, a.idempotency_key,
        case when public.organization_mail_sender_usable(a.id) then 'verified' else 'unverified' end as status
       from organization_email_addresses a) as addresses`
    : table(family);

/** Each mutation locks a single family row. No cross-family locks or external I/O. */
export function createPostgresDefinitionRepository(db: TenantDatabase): DefinitionRepository {
  const run = async <T>(ctx: OrgContext, work: (tx: OrgTransaction) => Promise<T>): Promise<T> => {
    try {
      return await db.withOrg(ctx, work);
    } catch (error) {
      if (error && typeof error === "object" && "definitionCode" in error) throw error;
      if (error && typeof error === "object" && "code" in error && error.code === "23505")
        reject("conflict");
      return reject("unavailable");
    }
  };
  return {
    list: (ctx, family) =>
      run(ctx, async (tx) =>
        (
          await tx.query(
            `select * from ${readTable(family)} where organization_id=$1 ${present(family)} order by id`,
            [ctx.orgId],
          )
        ).rows.map((r) => project(family, r)),
      ),
    get: (ctx, family, id) =>
      run(ctx, async (tx) => {
        const r = (
          await tx.query(
            `select * from ${readTable(family)} where organization_id=$1 and id=$2 ${present(family)}`,
            [ctx.orgId, id],
          )
        ).rows[0];
        return r ? project(family, r) : null;
      }),
    getByIdempotencyKey: (ctx, family, key) =>
      run(ctx, async (tx) => {
        const row = (
          await tx.query(
            `select * from ${readTable(family)} where organization_id=$1 and idempotency_key=$2`,
            [ctx.orgId, key],
          )
        ).rows[0];
        return row ? project(family, row) : null;
      }),
    create: async (ctx, family, input, key) => {
      const insert = () =>
        run(ctx, async (tx) => {
          const name = table(family);
          // Read committed retry: ON CONFLICT waits for a concurrent insert; the next
          // statement receives a fresh snapshot and reads its committed original row.
          const existing = async () =>
            (
              await tx.query(
                `select * from ${readTable(family)} where organization_id=$1 and idempotency_key=$2`,
                [ctx.orgId, key],
              )
            ).rows[0];
          const previous = await existing();
          if (previous) return project(family, previous);
          let columns: string;
          let values: unknown[];
          if (family === "report_definitions") {
            const r = input as ReportInput;
            columns =
              "name,description,module,columns,criteria,grouping,aggregates,sort,folder,related,quick_view_id,created_by,updated_by";
            values = [
              r.name,
              r.description,
              r.module,
              JSON.stringify(packReportColumns(r)),
              r.criteria === null ? null : JSON.stringify(r.criteria),
              JSON.stringify(r.grouping),
              JSON.stringify(r.aggregates),
              r.sort === null ? null : JSON.stringify(r.sort),
              r.folder,
              JSON.stringify(r.related ?? []),
              r.quickViewId ?? null,
              ctx.userId,
              ctx.userId,
            ];
          } else if (family === "assignment_shells") {
            const r = input as { name: string; description: string; module: string };
            columns = "name,description,module";
            values = [r.name, r.description, r.module];
          } else {
            const r = input as Pick<OrganizationAddress, "displayName" | "address" | "profileIds">;
            if (r.profileIds) {
              const known = await tx.query(
                "select 1 from access_profiles where organization_id=$1 and id=any($2::uuid[])",
                [ctx.orgId, r.profileIds],
              );
              if (known.rowCount !== new Set(r.profileIds).size) reject("validation");
            }
            columns = "display_name,address_normalized,profile_ids,created_by";
            values = [
              r.displayName,
              r.address,
              r.profileIds && JSON.stringify(r.profileIds),
              ctx.userId,
            ];
          }
          const parameters = values.map((_, i) => `$${i + 3}`).join(",");
          const result = await tx.query(
            `insert into ${name} (organization_id,idempotency_key,${columns}) values ($1,$2,${parameters}) on conflict (organization_id,idempotency_key) do nothing returning *`,
            [ctx.orgId, key, ...values],
          );
          const row = result.rows[0] ?? (await existing());
          return row ? project(family, row) : reject("unavailable");
        });
      try {
        return await insert();
      } catch (error) {
        // Of two equal attempts at once, the second may meet the name before the key. A second
        // look then finds what the first one stored; a foreign name is refused again.
        if ((error as { definitionCode?: unknown })?.definitionCode !== "conflict") throw error;
        return insert();
      }
    },
    updateReport: (ctx, input, revision) =>
      run(ctx, async (tx) => {
        const result = await tx.query(
          `update report_definitions set name=$4,description=$5,module=$6,columns=$7,criteria=$8,updated_by=$9,grouping=$10,aggregates=$11,sort=$12,folder=$13,related=$14,quick_view_id=$15,updated_at=now(),revision=revision+1 where organization_id=$1 and id=$2 and revision=$3 and deleted_at is null returning *`,
          [
            ctx.orgId,
            input.id,
            revision,
            input.name,
            input.description,
            input.module,
            JSON.stringify(packReportColumns(input)),
            input.criteria === null ? null : JSON.stringify(input.criteria),
            ctx.userId,
            JSON.stringify(input.grouping),
            JSON.stringify(input.aggregates),
            input.sort === null ? null : JSON.stringify(input.sort),
            input.folder,
            JSON.stringify(input.related ?? []),
            input.quickViewId ?? null,
          ],
        );
        if (result.rows[0])
          return project("report_definitions", result.rows[0]) as ReportDefinition;
        const exists = await tx.query(
          "select id from report_definitions where organization_id=$1 and id=$2 and deleted_at is null",
          [ctx.orgId, input.id],
        );
        return reject(exists.rowCount ? "conflict" : "not_found");
      }),
    listDeletedReports: (ctx) =>
      run(ctx, async (tx) =>
        (
          await tx.query(
            "select * from report_definitions where organization_id=$1 and deleted_at is not null order by deleted_at desc",
            [ctx.orgId],
          )
        ).rows.map((r) => project("report_definitions", r) as ReportDefinition),
      ),
    setReportDeleted: (ctx, id, deleted) =>
      run(ctx, async (tx) => {
        const row = (
          await tx.query(
            `update report_definitions set deleted_at=${deleted ? "now()" : "null"} where organization_id=$1 and id=$2 and deleted_at is ${deleted ? "null" : "not null"} returning *`,
            [ctx.orgId, id],
          )
        ).rows[0];
        return row ? (project("report_definitions", row) as ReportDefinition) : reject("not_found");
      }),
    reportStates: (ctx) =>
      run(ctx, async (tx) =>
        (
          await tx.query(
            "select report_id, favorite, viewed_at from report_user_state where organization_id=$1 and user_id=$2",
            [ctx.orgId, ctx.userId],
          )
        ).rows.map((r) => ({
          reportId: String(r.report_id),
          favorite: r.favorite === true,
          viewedAt: r.viewed_at ? (r.viewed_at as Date).toISOString() : null,
        })),
      ),
    reportChart: (ctx, reportId) =>
      run(ctx, async (tx) => {
        const { rows } = await tx.query(
          "select chart from report_charts where organization_id=$1 and report_id=$2",
          [ctx.orgId, reportId],
        );
        return (rows[0]?.chart as ReportChart | undefined) ?? null;
      }),
    setReportChart: (ctx, reportId, chart) =>
      run(ctx, async (tx) => {
        if (chart)
          await tx.query(
            "insert into report_charts (organization_id,report_id,chart,updated_by) values ($1,$2,$3,$4) on conflict (organization_id,report_id) do update set chart=excluded.chart,updated_by=excluded.updated_by,updated_at=now()",
            [ctx.orgId, reportId, JSON.stringify(chart), ctx.userId],
          );
        else
          await tx.query("delete from report_charts where organization_id=$1 and report_id=$2", [
            ctx.orgId,
            reportId,
          ]);
      }),
    setReportState: (ctx, reportId, change) =>
      run(ctx, async (tx) => {
        await tx.query(
          "viewed" in change
            ? "insert into report_user_state (organization_id,user_id,report_id,viewed_at) values ($1,$2,$3,now()) on conflict (organization_id,user_id,report_id) do update set viewed_at=now()"
            : "insert into report_user_state (organization_id,user_id,report_id,favorite) values ($1,$2,$3,$4) on conflict (organization_id,user_id,report_id) do update set favorite=excluded.favorite",
          "viewed" in change
            ? [ctx.orgId, ctx.userId, reportId]
            : [ctx.orgId, ctx.userId, reportId, change.favorite],
        );
      }),
  };
}
