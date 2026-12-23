import { exportTranslations } from "@crm/core/translations";
import { apiRoute } from "@/lib/api/server";
import { nameCatalogue } from "@/server/translations/names";
import { TRANSLATIONS_PERMISSION } from "@/server/translations/request";

export const dynamic = "force-dynamic";

/** `language` is a language or `all`; `scope` says which names. */
export const GET = apiRoute(
  async ({ ctx, query }) => {
    const { content, fileName, type } = await exportTranslations(
      ctx,
      { language: query.language ?? "", scope: query.scope ?? "both" },
      nameCatalogue,
    );
    return new Response(content as BodyInit, {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
  { permission: TRANSLATIONS_PERMISSION, orgFromQuery: true },
);
