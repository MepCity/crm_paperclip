import type { OrgContext } from "@crm/core";
import { listProfiles } from "@crm/core/access";
import { NotFoundError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { getRecordService } from "@/lib/records";
import { loadRulesPage } from "./load-rules";
import type { LockingPageData } from "./locking-screen";
import { requireSettingsModule } from "./require-module";

/** What both locking pages show; a module that cannot be locked has neither. */
export async function loadLockingPage(
  ctx: OrgContext,
  segment: string,
): Promise<{ module: string; data: LockingPageData }> {
  const module = await requireSettingsModule(ctx, segment);
  const [setup, profiles] = await Promise.all([
    getRecordService(ctx)
      .locking.setup(module)
      .catch((error: unknown) => {
        if (error instanceof NotFoundError) return null;
        throw error;
      }),
    listProfiles(ctx),
  ]);
  if (!setup) notFound();
  const { page } = await loadRulesPage(ctx, module, setup);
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
