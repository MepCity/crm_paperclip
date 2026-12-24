import type {
  Dashboard,
  DashboardInput,
  DashboardRepository,
  DashboardUserState,
} from "../../core/src/dashboards/types";
import type { OrgContext } from "../../core/src/tenancy/types";
import type { TenantDatabase } from "./definitions";
import type { OrgTransaction } from "./tenancy";

const reject = (definitionCode: "conflict" | "not_found" | "unavailable"): never => {
  throw { definitionCode };
};
function project(row: Record<string, unknown>): Dashboard {
  const stamp = (value: unknown) => (value as Date).toISOString();
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description),
    folder: String(row.folder),
    access: row.access as Dashboard["access"],
    sharedUsers: row.shared_users as string[],
    sharedRoles: row.shared_roles as string[],
    period: row.period as Dashboard["period"],
    components: row.components as Dashboard["components"],
    ...(row.filter ? { filter: row.filter as NonNullable<Dashboard["filter"]> } : {}),
    revision: Number(row.revision),
    createdBy: String(row.created_by),
    updatedBy: String(row.updated_by),
    createdAt: stamp(row.created_at),
    updatedAt: stamp(row.updated_at),
  };
}
const values = (input: DashboardInput) => [
  input.name,
  input.description,
  input.folder,
  input.access,
  JSON.stringify(input.sharedUsers),
  JSON.stringify(input.sharedRoles),
  input.period === null ? null : JSON.stringify(input.period),
  JSON.stringify(input.components),
  input.filter ? JSON.stringify(input.filter) : null,
];

/** Deleted dashboards keep their row. Every statement carries the organization besides RLS. */
export function createPostgresDashboardRepository(db: TenantDatabase): DashboardRepository {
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
  const byKey = async (tx: OrgTransaction, ctx: OrgContext, key: string) =>
    (
      await tx.query("select * from dashboards where organization_id=$1 and idempotency_key=$2", [
        ctx.orgId,
        key,
      ])
    ).rows[0];
  return {
    list: (ctx) =>
      run(ctx, async (tx) =>
        (
          await tx.query(
            "select * from dashboards where organization_id=$1 and deleted_at is null order by id",
            [ctx.orgId],
          )
        ).rows.map(project),
      ),
    get: (ctx, id) =>
      run(ctx, async (tx) => {
        const row = (
          await tx.query(
            "select * from dashboards where organization_id=$1 and id=$2 and deleted_at is null",
            [ctx.orgId, id],
          )
        ).rows[0];
        return row ? project(row) : null;
      }),
    getByIdempotencyKey: (ctx, key) =>
      run(ctx, async (tx) => {
        const row = await byKey(tx, ctx, key);
        return row ? project(row) : null;
      }),
    create: (ctx, input, key) =>
      run(ctx, async (tx) => {
        // A concurrent retry waits for the first insert and then reads its row.
        const inserted = await tx.query(
          "insert into dashboards (organization_id,idempotency_key,name,description,folder,access,shared_users,shared_roles,period,components,filter,created_by,updated_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12) on conflict (organization_id,idempotency_key) do nothing returning *",
          [ctx.orgId, key, ...values(input), ctx.userId],
        );
        const row = inserted.rows[0] ?? (await byKey(tx, ctx, key));
        return row ? project(row) : reject("unavailable");
      }),
    update: (ctx, input, revision) =>
      run(ctx, async (tx) => {
        const updated = await tx.query(
          "update dashboards set name=$4,description=$5,folder=$6,access=$7,shared_users=$8,shared_roles=$9,period=$10,components=$11,filter=$12,updated_by=$13,updated_at=now(),revision=revision+1 where organization_id=$1 and id=$2 and revision=$3 and deleted_at is null returning *",
          [ctx.orgId, input.id, revision, ...values(input), ctx.userId],
        );
        if (updated.rows[0]) return project(updated.rows[0]);
        const exists = await tx.query(
          "select id from dashboards where organization_id=$1 and id=$2 and deleted_at is null",
          [ctx.orgId, input.id],
        );
        return reject(exists.rowCount ? "conflict" : "not_found");
      }),
    remove: (ctx, id) =>
      run(ctx, async (tx) => {
        const removed = await tx.query(
          "update dashboards set deleted_at=now() where organization_id=$1 and id=$2 and deleted_at is null",
          [ctx.orgId, id],
        );
        if (!removed.rowCount) reject("not_found");
      }),
    states: (ctx) =>
      run(ctx, async (tx) =>
        (
          await tx.query(
            "select dashboard_id,favorite,is_default,filter from dashboard_user_state where organization_id=$1 and user_id=$2",
            [ctx.orgId, ctx.userId],
          )
        ).rows.map((row) => ({
          dashboardId: String(row.dashboard_id),
          favorite: row.favorite === true,
          isDefault: row.is_default === true,
          ...(row.filter
            ? { filter: row.filter as NonNullable<DashboardUserState["filter"]> }
            : {}),
        })),
      ),
    setState: (ctx, dashboardId, change) =>
      run(ctx, async (tx) => {
        const [column, value] =
          "favorite" in change
            ? (["favorite", change.favorite] as const)
            : "isDefault" in change
              ? (["is_default", change.isDefault] as const)
              : (["filter", change.filter && JSON.stringify(change.filter)] as const);
        if (column === "is_default" && value)
          await tx.query(
            "update dashboard_user_state set is_default=false where organization_id=$1 and user_id=$2 and is_default",
            [ctx.orgId, ctx.userId],
          );
        await tx.query(
          `insert into dashboard_user_state (organization_id,user_id,dashboard_id,${column}) values ($1,$2,$3,$4) on conflict (organization_id,user_id,dashboard_id) do update set ${column}=excluded.${column}`,
          [ctx.orgId, ctx.userId, dashboardId, value],
        );
      }),
  };
}
