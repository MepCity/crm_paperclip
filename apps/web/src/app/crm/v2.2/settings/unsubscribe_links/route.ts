import { appAddress } from "@crm/core/mail/unsubscribe";
import { UnsubscribeLinkStore } from "@crm/core/mail/unsubscribe-links";
import { apiRoute } from "@/lib/api/server";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx }) => ({
    data: await new UnsubscribeLinkStore(ctx).list(),
    /** Where the form on a page of the organization posts to. */
    address: `${appAddress()}/unsubscribe/`,
  }),
  { permission: { memberOnly: "Everybody who writes a message can put a link into it." } },
);

export const POST = apiRoute(
  async ({ ctx, request }) => ({
    data: await new UnsubscribeLinkStore(ctx).create(await readMailJson(request)),
  }),
  { permission: { admin: "emailSettings" } },
);
