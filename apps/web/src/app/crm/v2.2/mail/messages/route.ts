import { apiRoute } from "@/lib/api/server";
import { composeMail, markMail, readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";
export const POST = apiRoute(
  async ({ ctx, request }) => composeMail(ctx, await readMailJson(request)),
  { permission: { memberOnly: "Mailbox ownership rules apply in the mail service (ADR 0009)." } },
);
/** Read, unread and starred: `{ ids, unread?, starred? }`. */
export const PATCH = apiRoute(
  async ({ ctx, request }) => markMail(ctx, await readMailJson(request)),
  { permission: { memberOnly: "Mailbox ownership rules apply in the mail service (ADR 0009)." } },
);
