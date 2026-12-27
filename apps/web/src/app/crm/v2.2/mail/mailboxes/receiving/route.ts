import { apiRoute } from "@/lib/api/server";
import { requestGoogleReceiving } from "@/server/mail/receiving";

export const POST = apiRoute(
  async ({ ctx }) => {
    await requestGoogleReceiving(ctx, true);
    return null;
  },
  { permission: { memberOnly: "Only the current member can enable receiving in their mailbox." } },
);

export const PATCH = apiRoute(
  async ({ ctx }) => {
    await requestGoogleReceiving(ctx);
    return null;
  },
  { permission: { memberOnly: "Only the current member can refresh their mailbox." } },
);
