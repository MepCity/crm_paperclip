"use server";

import type { OrgContext } from "@crm/core";
import type { CustomLinkInput } from "@crm/core/custom-actions";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { RoutePermission } from "@/lib/access/route-permission";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { orgBasePath } from "@/lib/crm-paths";
import { requireOrgContext } from "@/lib/session";
import type { ActionResult } from "@/modules/custom-actions/port";
import { noteSettings } from "@/server/audit-log/record";
import { customLinks } from "@/server/custom-actions/service";

const CUSTOMIZE: RoutePermission = { admin: "moduleCustomization" };

async function act(
  orgSlug: string,
  permit: (ctx: OrgContext) => Promise<void>,
  work: (ctx: OrgContext) => Promise<void>,
): Promise<ActionResult> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await permit(ctx);
    await work(ctx);
  } catch (error) {
    return (await actionErrorState(error)) as Extract<ActionState, { status: "error" }>;
  }
  revalidatePath(`${orgBasePath(orgSlug)}/settings/modules`, "layout");
  return { status: "success" };
}

/** `stored` names the link that is changed; without it a new one is made. */
export async function saveCustomLink(
  orgSlug: string,
  module: string,
  stored: { id: string; revision: number } | null,
  input: CustomLinkInput,
) {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, CUSTOMIZE),
    async (ctx) => {
      const targetId = stored?.id ?? (await customLinks().create(ctx, module, input));
      if (stored) await customLinks().update(ctx, module, stored.id, stored.revision, input);
      await noteSettings(ctx, {
        area: "custom_links",
        action: stored ? "updated" : "created",
        module,
        targetId,
        targetName: input.name.trim(),
      });
    },
  );
}

export async function deleteCustomLink(orgSlug: string, module: string, id: string) {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, CUSTOMIZE),
    async (ctx) => {
      const targetName = await customLinks().remove(ctx, module, id);
      await noteSettings(ctx, {
        area: "custom_links",
        action: "deleted",
        module,
        targetId: id,
        targetName,
      });
    },
  );
}
