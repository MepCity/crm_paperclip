import type { OrgContext } from "@crm/core";
import { recordSettingChanges, type SettingChange } from "@crm/core/audit-log";
import type { LayoutSaveResult } from "@crm/core/customization";
import { settingChange, settingOf } from "./change";
import { customizationChange, customizedNames, layoutSaveChanges } from "./customization";

/**
 * Notes changes that are already stored. A failure here must not turn them into an error the user
 * would answer by repeating the change, so it is only logged.
 */
export async function noteSettings(
  ctx: OrgContext,
  ...changes: readonly SettingChange[]
): Promise<void> {
  await noteSettingList(ctx, changes);
}

/** As `noteSettings`, for a list without a limit: a call takes only so many arguments. */
export async function noteSettingList(
  ctx: OrgContext,
  changes: readonly SettingChange[],
): Promise<void> {
  try {
    await recordSettingChanges(ctx, changes);
  } catch (error) {
    console.error("The audit log entry was not stored", error);
  }
}

const CUSTOMIZED = new Set([
  "modules_fields",
  "validation_rules",
  "layout_rules",
  "map_dependency",
]);

/**
 * Prepares the audit entry of a settings request before its body is read; null for any other
 * request. The returned function notes the change once the request has succeeded.
 */
export async function watchSettingRequest(
  request: Request,
  ctx: OrgContext,
  params: Record<string, string>,
  query: Record<string, string>,
) {
  const { pathname } = new URL(request.url);
  const area = settingOf(request.method, pathname);
  if (!area) return null;
  const copy = request.clone();
  const module = params.module ?? query.module;
  // An unknown module is refused by the request itself.
  const names = async () =>
    module && CUSTOMIZED.has(area) ? customizedNames(ctx.orgId, module).catch(() => null) : null;
  const before = await names();
  return async (result: unknown): Promise<void> => {
    if (result instanceof Response && !result.ok) return;
    const body = await copy.json().catch(() => null);
    const change = settingChange(
      { method: request.method, pathname, params, query },
      body,
      result instanceof Response ? null : result,
    );
    if (!change) return;
    const batch = layoutSaveChanges(body, result, before ?? new Map());
    if (batch) {
      const sets = (result as { savedLayout?: LayoutSaveResult }).savedLayout?.sets ?? [];
      await noteSettings(
        ctx,
        ...batch.map((item) => ({ ...change, ...item })),
        ...sets.map(({ id, name }) => ({
          area: "global_sets" as const,
          action: "created" as const,
          targetId: id,
          targetName: name,
        })),
      );
      return;
    }
    const after = before && (await names());
    const customized = before && after && customizationChange(body, before, after);
    await noteSettings(ctx, customized ? { ...change, ...customized } : change);
  };
}
