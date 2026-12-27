import { apiRoute } from "@/lib/api/server";
import { disconnectGoogleMailbox } from "@/server/mail/google-connection";

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => {
    await disconnectGoogleMailbox(ctx, params.id);
    return null;
  },
  { permission: { memberOnly: "Disconnect checks mailbox ownership." } },
);
