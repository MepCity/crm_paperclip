import { apiRoute } from "@/lib/api/server";
import { definitionPorts } from "@/lib/definitions/ports";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx }) => {
    try {
      const result = await (await definitionPorts()).organizationAddresses.list(ctx);
      if (!result.ok) return result;
      const { organizationSenderSettings } = await import("@/server/mail/organization-addresses");
      const { mailSendingSettings } = await import("@/server/mail/sending");
      return {
        ...result,
        senderSettings: await organizationSenderSettings(ctx),
        sending: await mailSendingSettings(ctx),
      };
    } catch {
      return { ok: false, error: { code: "unavailable" } };
    }
  },
  { permission: { admin: "emailSettings" } },
);

export const PATCH = apiRoute(
  async ({ ctx, request }) => {
    const { changeOrganizationAddress } = await import("@/server/mail/organization-addresses");
    const { readMailJson } = await import("@/server/mail/write");
    return changeOrganizationAddress(ctx, await readMailJson(request));
  },
  { permission: { admin: "emailSettings" } },
);
