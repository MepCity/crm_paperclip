import { type SQL, sql } from "drizzle-orm";
import { recordSettingChanges } from "../audit-log/record-settings";
import { errorText, ValidationError } from "../errors";
import { withOrg } from "../tenancy";
import type { SortSpec } from "./contract";
import {
  ALL_MODULES,
  ALL_VIEWS,
  type ListSettings,
  MAX_SAVED_FILTERS,
  MAX_SAVED_FILTERS_SIZE,
  type SavedListFilter,
  type ViewTab,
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
    throw new ValidationError(
      { save_filter: [errorText("tooManySavedFilters", "Too many saved filters.")] },
      undefined,
      "limit",
    );
  return next;
}

/** Stands for an order the person took off, which an older browser must not bring back. */
const NO_SORT = "-";
const storedSort = ({ field, order }: SortSpec) => `${field}:${order}`;
function readSort(stored: unknown): SortSpec | null {
  if (typeof stored !== "string" || stored === NO_SORT) return null;
  const at = stored.lastIndexOf(":");
  return { field: stored.slice(0, at), order: stored.endsWith(":desc") ? "desc" : "asc" };
}
/** Named settings replace the stored ones and a null takes one off. */
const changedSettings = (change: object) =>
  sql`jsonb_strip_nulls(state.settings || ${JSON.stringify(change)}::jsonb)`;
const newSettings = (change: object) => sql`jsonb_strip_nulls(${JSON.stringify(change)}::jsonb)`;
const time = (stored: unknown) => (stored ? new Date(String(stored)).toISOString() : null);

/** What users chose for views; every statement carries the organization and the user. */
export const viewUserStates: ViewUserStateRepository = {
  list: (ctx, module) =>
    withOrg(ctx, async (tx) => {
      const { rows } = await tx.execute(sql`
        SELECT module, view_id, favorite, is_default, last_used_at, filters, tab, tab_at, sort,
          as_dropdown, settings
        FROM custom_view_user_state
        WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}
          AND (module = ${module} OR (module = ${ALL_MODULES} AND view_id = ${ALL_VIEWS}))`);
      const locks = await tx.execute(sql`
        SELECT view_id FROM locked_ready_views
        WHERE organization_id = ${ctx.orgId} AND module = ${module}`);
      const lockedReady = locks.rows.map((row) => String(row.view_id));
      const everywhere = rows.find((row) => row.module === ALL_MODULES);
      const own = rows.filter((row) => row !== everywhere);
      if (everywhere) {
        const ofModule = own.find((row) => row.view_id === ALL_VIEWS);
        if (ofModule)
          ofModule.settings = {
            ...(everywhere.settings as ListSettings),
            ...(ofModule.settings as ListSettings),
          };
        else own.push(everywhere);
      }
      if (lockedReady.length && !own.some((row) => row.view_id === ALL_VIEWS))
        own.push({ view_id: ALL_VIEWS, filters: [], settings: {} });
      return own.map((row) => ({
        viewId: String(row.view_id),
        favorite: row.favorite === true,
        isDefault: row.is_default === true,
        lastUsedAt: time(row.last_used_at),
        filters: row.filters as SavedListFilter[],
        tab: (row.tab as ViewTab | null) ?? null,
        tabAt: time(row.tab_at),
        sort: readSort(row.sort),
        asDropdown: row.as_dropdown === true,
        settings: row.settings as ListSettings,
        lockedReady: row.view_id === ALL_VIEWS ? lockedReady : [],
      }));
    }),
  lockReady: (ctx, module, view, locked) =>
    withOrg(ctx, async (tx) => {
      const { rowCount } = await tx.execute(
        locked
          ? sql`INSERT INTO locked_ready_views (organization_id, module, view_id)
              VALUES (${ctx.orgId}, ${module}, ${view.id}) ON CONFLICT DO NOTHING`
          : sql`DELETE FROM locked_ready_views WHERE organization_id = ${ctx.orgId}
              AND module = ${module} AND view_id = ${view.id}`,
      );
      // Locked twice is locked once.
      if (!rowCount) return;
      await recordSettingChanges(ctx, [
        {
          area: "list_views",
          action: locked ? "locked" : "unlocked",
          module,
          targetId: view.id,
          targetName: view.name,
        },
      ]);
    }),
  change: (ctx, module, viewId, change) =>
    withOrg(ctx, async (tx) => {
      const favorite = change.favorite ?? null;
      const isDefault = change.isDefault ?? null;
      const usedAt = change.used ? sql`now()` : sql`NULL::timestamptz`;
      const tab = change.tab ?? null;
      const sort = change.sort ? storedSort(change.sort) : change.sort === null ? NO_SORT : null;
      if (change.isDefault)
        await tx.execute(sql`
          UPDATE custom_view_user_state SET is_default = false
          WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}
            AND module = ${module} AND is_default`);
      await tx.execute(sql`
        INSERT INTO custom_view_user_state AS state
          (organization_id, user_id, module, view_id, favorite, is_default, last_used_at,
          tab, tab_at, sort, settings)
        VALUES (${ctx.orgId}, ${ctx.userId}, ${module}, ${viewId},
          coalesce(${favorite}::boolean, false), coalesce(${isDefault}::boolean, false), ${usedAt},
          ${tab}::text, CASE WHEN ${tab}::text IS NOT NULL THEN now() END, ${sort}::text,
          ${newSettings(change.settings ?? {})})
        ON CONFLICT (organization_id, user_id, module, view_id) DO UPDATE SET
          favorite = coalesce(${favorite}::boolean, state.favorite),
          is_default = coalesce(${isDefault}::boolean, state.is_default),
          last_used_at = coalesce(excluded.last_used_at, state.last_used_at),
          tab = coalesce(excluded.tab, state.tab),
          tab_at = coalesce(excluded.tab_at, state.tab_at),
          sort = ${change.sort === undefined ? sql`state.sort` : sql`excluded.sort`},
          settings = ${change.settings ? changedSettings(change.settings) : sql`state.settings`}`);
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
  changeModule: (ctx, module, { asDropdown, settings, carried = [], carriedSettings }) =>
    withOrg(ctx, async (tx) => {
      const keep = (place: string, change: object, stored: SQL) =>
        Object.keys(change).length
          ? tx.execute(sql`
              INSERT INTO custom_view_user_state AS state
                (organization_id, user_id, module, view_id, settings)
              VALUES (${ctx.orgId}, ${ctx.userId}, ${place}, ${ALL_VIEWS}, ${newSettings(change)})
              ON CONFLICT (organization_id, user_id, module, view_id)
                DO UPDATE SET settings = ${stored}`)
          : undefined;
      if (settings) {
        const { perPage, ...ofModule } = settings;
        await keep(module, ofModule, changedSettings(ofModule));
        if (perPage !== undefined)
          await keep(ALL_MODULES, { perPage }, changedSettings({ perPage }));
      }
      if (carriedSettings) {
        const { perPage, ...ofModule } = carriedSettings;
        const missing = sql`excluded.settings || state.settings`;
        await keep(module, ofModule, missing);
        if (perPage !== undefined) await keep(ALL_MODULES, { perPage }, missing);
      }
      if (asDropdown !== undefined)
        await tx.execute(sql`
          INSERT INTO custom_view_user_state (organization_id, user_id, module, view_id, as_dropdown)
          VALUES (${ctx.orgId}, ${ctx.userId}, ${module}, ${ALL_VIEWS}, ${asDropdown})
          ON CONFLICT (organization_id, user_id, module, view_id)
            DO UPDATE SET as_dropdown = excluded.as_dropdown`);
      if (!carried.length) return;
      // One row per view: a statement cannot change the same one twice.
      const byView = new Map(carried.map((item) => [item.viewId, item]));
      const rows = [...byView.values()].map(({ viewId, tab, sort, settings: own }) => ({
        id: viewId,
        tab: tab ?? null,
        sort: sort ? storedSort(sort) : null,
        settings: own ?? {},
      }));
      // Older than any tab opened from now on, in the order they stood in.
      await tx.execute(sql`
        INSERT INTO custom_view_user_state AS state
          (organization_id, user_id, module, view_id, tab, tab_at, sort, settings)
        SELECT ${ctx.orgId}, ${ctx.userId}, ${module}, item.value->>'id', item.value->>'tab',
          CASE WHEN item.value->>'tab' IS NOT NULL
            THEN now() - interval '1 day' + item.place * interval '1 second' END,
          item.value->>'sort', item.value->'settings'
        FROM jsonb_array_elements(${JSON.stringify(rows)}::jsonb)
          WITH ORDINALITY AS item(value, place)
        ON CONFLICT (organization_id, user_id, module, view_id) DO UPDATE SET
          tab_at = CASE WHEN state.tab IS NULL THEN excluded.tab_at ELSE state.tab_at END,
          tab = coalesce(state.tab, excluded.tab),
          sort = coalesce(state.sort, excluded.sort),
          settings = excluded.settings || state.settings`);
    }),
};

export { assertViewUnused } from "./view-uses";
