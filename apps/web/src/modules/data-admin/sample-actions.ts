"use server";

import { getAccessSnapshot } from "@crm/core/access";
import { ForbiddenError } from "@crm/core/errors";
import { removeSampleData } from "@crm/core/records/sample-data";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { recordWriteObserver } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

type Failure = Extract<ActionState, { status: "error" }>;

export async function removeSamples(
  orgSlug: string,
): Promise<Failure | { status: "success"; count: number }> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { admin: "dataManagement" });
    if ((await getAccessSnapshot(ctx)).profileKind !== "administrator")
      throw new ForbiddenError(undefined, "permission_denied");
    const { count, modules } = await removeSampleData(ctx, recordWriteObserver(ctx));
    if (count)
      await noteSettings(ctx, {
        area: "sample_data",
        action: "purged",
        targetName: `${count}: ${modules.map(({ module, ids }) => `${module} ${ids.length}`).join(", ")}`,
      });
    revalidatePath(`/crm/${orgSlug}`, "layout");
    return { status: "success", count };
  } catch (error) {
    return (await actionErrorState(error)) as Failure;
  }
}
