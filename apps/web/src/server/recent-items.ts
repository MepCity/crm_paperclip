import type { OrgContext } from "@crm/core";
import { can, getAccessSnapshot, isCatalogueModule, profileModuleOf } from "@crm/core/access";
import { errorText, ForbiddenError, NotFoundError, ValidationError } from "@crm/core/errors";
import type { ModuleApiName, RecordData } from "@crm/core/records";
import { recentItems } from "@crm/core/records/recent-items";
import { getRecordService } from "@/lib/records";
import { recordName } from "./record-name";

export interface RecentItem {
  module: string;
  id: string;
  name: string;
}

/** The record as this user may read it now, or null when it is gone or hidden from them. */
async function readable(
  ctx: OrgContext,
  module: string,
  recordId: string,
): Promise<RecordData | null> {
  const snapshot = await getAccessSnapshot(ctx);
  const profileModule = profileModuleOf(module);
  if (!isCatalogueModule(profileModule) || !can(snapshot, profileModule, "view")) return null;
  try {
    return await getRecordService(ctx).get(module as ModuleApiName, recordId);
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ForbiddenError) return null;
    throw error;
  }
}

/** The opened records that still exist and are visible, newest first, under their current names. */
export async function listRecentItems(ctx: OrgContext): Promise<RecentItem[]> {
  const found = await Promise.all(
    (await recentItems.list(ctx)).map(async ({ module, recordId }) => {
      const record = await readable(ctx, module, recordId);
      return record ? { module, id: recordId, name: recordName(module, record) } : null;
    }),
  );
  return found.filter((item) => item !== null);
}

/** Remembers only a record the user can read, so the list cannot be used to probe for ids. */
export async function rememberRecentItem(ctx: OrgContext, body: unknown): Promise<void> {
  const { module, id } = (body ?? {}) as { module?: unknown; id?: unknown };
  if (typeof module !== "string" || typeof id !== "string") {
    throw new ValidationError({
      module: [errorText("recentItemRequired", "Name the module and the record.")],
    });
  }
  if (!(await readable(ctx, module, id))) throw new NotFoundError();
  await recentItems.remember(ctx, { module, recordId: id });
}
