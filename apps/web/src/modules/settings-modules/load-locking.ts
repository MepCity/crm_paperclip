import type { OrgContext } from "@crm/core";
import { listProfiles } from "@crm/core/access";
import { NotFoundError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { getRecordService } from "@/lib/records";
import { type AllowedSettingsModule, isAllowedSettingsModule } from "./fields-model";
import { loadRulesPage } from "./load-rules";
import type { LockingPageData } from "./locking-screen";

/** What both locking pages show; a module that cannot be locked has neither. */
export async function loadLockingPage(
  ctx: OrgContext,
  segment: string,
): Promise<{ module: AllowedSettingsModule; data: LockingPageData }> {
  const module = decodeURIComponent(segment);
  if (!isAllowedSettingsModule(module)) notFound();
  const [setup, { page }, profiles] = await Promise.all([
    getRecordService(ctx)
      .locking.setup(module)
      .catch((error: unknown) => {
        if (error instanceof NotFoundError) return null;
        throw error;
      }),
    loadRulesPage(ctx, module),
    listProfiles(ctx),
  ]);
  if (!setup) notFound();
  return {
    module,
    data: {
      setup,
      fields: page.fields,
      users: page.users,
      names: page.names,
      profiles: profiles.map(({ id, name }) => ({ id, name })),
    },
  };
}
