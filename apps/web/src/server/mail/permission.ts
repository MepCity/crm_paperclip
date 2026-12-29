import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { errorText, ForbiddenError } from "@crm/core/errors";

/**
 * Whether the profile lets the person send e-mail from this module; without a module, from any.
 * Asked on every way to send in somebody's name: the pages only hide their buttons.
 */
export async function maySendMail(ctx: OrgContext, module?: string): Promise<boolean> {
  const { profileKind, permissions } = await getAccessSnapshot(ctx);
  const allowed: readonly string[] = permissions.email.send;
  if (profileKind === "administrator") return true;
  return module === undefined ? allowed.length > 0 : allowed.includes(module);
}

export async function assertMaySendMail(ctx: OrgContext, module?: string): Promise<void> {
  if (!(await maySendMail(ctx, module)))
    throw new ForbiddenError(
      errorText(
        "mailNotPermitted",
        "Your profile does not have the permission to send email here.",
      ),
      "permission_denied",
    );
}
