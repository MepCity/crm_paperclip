import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { errorText, ForbiddenError } from "@crm/core/errors";
import { holdsMailRight } from "@crm/core/mail/sending";

/**
 * Whether the profile lets the person send e-mail from this module; without a module, from any.
 * Asked first on every way to send in somebody's name: the pages only hide their buttons. The
 * outbox stores the right with the message and asks again before it leaves.
 */
export async function maySendMail(ctx: OrgContext, module?: string): Promise<boolean> {
  return holdsMailRight(await getAccessSnapshot(ctx), { kind: "email", module: module ?? null });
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
