import { getMailFont, listMailSignatures } from "@crm/core";
import { apiRoute } from "@/lib/api/server";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx }) => ({
    data: await listMailSignatures(ctx.userId),
    font: await getMailFont(ctx.userId),
  }),
  {
    permission: { memberOnly: "Lists only the signed-in user's own signatures." },
  },
);
