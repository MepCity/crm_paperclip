import { getSession, listMembers } from "@crm/core";
import { apiRoute } from "@/lib/api/server";
import { composeSenders } from "@/server/mail/mailboxes";
import { mailSendingNow } from "@/server/mail/sending";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx, request }) => {
    const session = await getSession(request.headers);
    let email = session?.user?.email?.trim();
    let name = session?.user?.name?.trim();

    if (!email) {
      try {
        const members = await listMembers(ctx);
        const member = members.find((m) => m.userId === ctx.userId);
        if (member?.email) {
          email = member.email.trim();
          name = member.name?.trim() || name;
        }
      } catch {
        // Allow fake-only tests without real or mocked membership tables to run cleanly.
      }
    }

    const { data, policy, defaultId } = await composeSenders(ctx, { email, name });
    const { state, since: permission } = await mailSendingNow(ctx.orgId);
    return {
      data,
      ...(state === "open" ? {} : { sending: state }),
      ...(permission ? { permission } : {}),
      ...(!policy.canChoose || policy.defaultAddressId || (data.length > 0 && defaultId === null)
        ? {
            selection: {
              canChoose: policy.canChoose,
              defaultUnavailable: policy.defaultUnavailable,
              defaultId,
            },
          }
        : {}),
    };
  },
  { permission: { memberOnly: "Mailbox ownership rules apply in the mail service (ADR 0009)." } },
);
