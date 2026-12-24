import { getAccessSnapshot } from "@crm/core/access";
import { ForbiddenError } from "@crm/core/errors";
import { english } from "@/i18n/catalogs";
import { type AdminKey, permissionAllows } from "@/lib/access/route-permission";
import type { ToolContext } from "../tool";

type SettingRight = Extract<
  AdminKey,
  "moduleCustomization" | "manageAutomation" | "userManagement"
>;

/** The refusal names the right, so that the model can tell the person whom to ask for what. */
export const missingRight = (right: SettingRight) =>
  new ForbiddenError(
    `This needs the right "${english.access.permissions.rows[right]}", which the profile of this person does not have. Do not try again; tell the person that an administrator can give it.`,
    "permission_denied",
  );

/** Asks for the right of the settings page a tool stands for. The services ask once more. */
export async function requireRight({ ctx }: ToolContext, right: SettingRight): Promise<void> {
  if (!permissionAllows(await getAccessSnapshot(ctx), { admin: right })) throw missingRight(right);
}
