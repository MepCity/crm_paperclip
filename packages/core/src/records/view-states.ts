import { sql } from "drizzle-orm";
import { ValidationError } from "../errors";
import { withOrg } from "../tenancy";
import {
  MAX_SAVED_FILTERS,
  MAX_SAVED_FILTERS_SIZE,
  type SavedListFilter,
  type ViewUserStateChange,
  type ViewUserStateRepository,
} from "./custom-views";

function changedFilters(
  stored: readonly SavedListFilter[],
  { saveFilter, deleteFilter }: ViewUserStateChange,
): readonly SavedListFilter[] {
  const kept = stored.filter(({ id }) => id !== deleteFilter);
  if (!saveFilter) return kept;
  const next = kept.some(({ id }) => id === saveFilter.id)
    ? kept.map((item) => (item.id === saveFilter.id ? saveFilter : item))
    : [...kept, saveFilter];
  if (
    next.length > MAX_SAVED_FILTERS ||
    new TextEncoder().encode(JSON.stringify(next)).length > MAX_SAVED_FILTERS_SIZE
  )
    throw new ValidationError({ save_filter: ["Too many saved filters."] }, undefined, "limit");
  return next;
}

/** What users chose for views; every statement carries the organization and the user. */
export const viewUserStates: ViewUserStateRepository = {
  list: (ctx, module) =>
    withOrg(ctx, async (tx) => {
      const { rows } = await tx.execute(sql`
        SELECT view_id, favorite, is_default, last_used_at, filters FROM custom_view_user_state
        WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId} AND module = ${module}`);
      return rows.map((row) => ({
        viewId: String(row.view_id),
        favorite: row.favorite === true,
        isDefault: row.is_default === true,
        lastUsedAt: row.last_used_at ? new Date(String(row.last_used_at)).toISOString() : null,
        filters: row.filters as SavedListFilter[],
      }));
    }),
  change: (ctx, module, viewId, change) =>
    withOrg(ctx, async (tx) => {
      const favorite = change.favorite ?? null;
      const isDefault = change.isDefault ?? null;
      const usedAt = change.used ? sql`now()` : sql`NULL::timestamptz`;
      if (change.isDefault)
        await tx.execute(sql`
          UPDATE custom_view_user_state SET is_default = false
          WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}
            AND module = ${module} AND is_default`);
      await tx.execute(sql`
        INSERT INTO custom_view_user_state AS state
          (organization_id, user_id, module, view_id, favorite, is_default, last_used_at)
        VALUES (${ctx.orgId}, ${ctx.userId}, ${module}, ${viewId},
          coalesce(${favorite}::boolean, false), coalesce(${isDefault}::boolean, false), ${usedAt})
        ON CONFLICT (organization_id, user_id, module, view_id) DO UPDATE SET
          favorite = coalesce(${favorite}::boolean, state.favorite),
          is_default = coalesce(${isDefault}::boolean, state.is_default),
          last_used_at = coalesce(excluded.last_used_at, state.last_used_at)`);
      if (!change.saveFilter && !change.deleteFilter) return;
      // The row is locked by the statement above until the end of the transaction.
      const own = sql`organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}
        AND module = ${module} AND view_id = ${viewId}`;
      const { rows } = await tx.execute(
        sql`SELECT filters FROM custom_view_user_state WHERE ${own}`,
      );
      const next = changedFilters(rows[0]?.filters as SavedListFilter[], change);
      await tx.execute(sql`
        UPDATE custom_view_user_state SET filters = ${JSON.stringify(next)}::jsonb WHERE ${own}`);
    }),
};
