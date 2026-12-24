import { ValidationError } from "@crm/core/errors";
import { translator } from "@/i18n/catalogs";
import { getUiTranslations } from "@/i18n/request";
import { apiRoute } from "@/lib/api/server";
import { emailFolders } from "@/modules/emails/inbox/view-model";
import { isMailRecordName, listMailConversations } from "@/server/mail/service";

export const dynamic = "force-dynamic";

/** Error texts in the signed-in user's language; English when the language cannot be read. */
const translations = () => getUiTranslations().catch(() => translator("en"));

export const GET = apiRoute(
  async ({ ctx, query }) => {
    if (query.module !== undefined || query.recordId !== undefined) {
      if (
        (query.folder !== undefined && query.folder !== "scheduled") ||
        !isMailRecordName(query.module) ||
        !query.recordId?.trim() ||
        query.recordId.length > 256
      ) {
        const t = await translations();
        throw new ValidationError({
          module: [t("app.mail.invalidRecordQuery")],
          recordId: [t("app.mail.invalidRecordQuery")],
        });
      }
      return listMailConversations(
        ctx,
        {
          module: query.module,
          recordId: query.recordId,
          waiting: query.folder === "scheduled",
        },
        query.after,
      );
    }
    const folder = emailFolders.find((item) => item.id === query.folder)?.id;
    if (!folder) {
      const t = await translations();
      return Response.json(
        {
          code: "INVALID_FOLDER",
          status: "error",
          message: t("app.mail.invalidFolder"),
          details: { fields: { folder: [t("app.mail.invalidFolderField")] } },
        },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    return listMailConversations(ctx, folder, query.after);
  },
  { permission: { memberOnly: "Mailbox ownership rules apply in the mail service (ADR 0009)." } },
);
