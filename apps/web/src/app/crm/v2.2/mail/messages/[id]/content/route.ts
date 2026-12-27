import { apiRoute } from "@/lib/api/server";
import { readMailContent } from "@/server/mail/service";

export const GET = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({ data: await readMailContent(ctx, params.id) }),
  { permission: { memberOnly: "The mail service checks message and linked record visibility." } },
);
