import { apiRoute } from "@/lib/api/server";
import { readMailJson, rescheduleMail, withdrawMail } from "@/server/mail/write";

export const dynamic = "force-dynamic";
/** Another time for a message that waits: `{ scheduledAt }`. */
export const PUT = apiRoute<{ id: string }>(
  async ({ ctx, params, request }) => rescheduleMail(ctx, params.id, await readMailJson(request)),
  { permission: { memberOnly: "Mailbox ownership rules apply in the mail service (ADR 0009)." } },
);
/** Takes the message back; it becomes a draft again. */
export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => withdrawMail(ctx, params.id),
  { permission: { memberOnly: "Mailbox ownership rules apply in the mail service (ADR 0009)." } },
);
