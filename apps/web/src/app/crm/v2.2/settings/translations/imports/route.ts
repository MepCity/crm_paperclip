import { importTranslations } from "@crm/core/translations";
import { apiRoute } from "@/lib/api/server";
import { nameCatalogue } from "@/server/translations/names";
import { readFile, TRANSLATIONS_PERMISSION } from "@/server/translations/request";

export const dynamic = "force-dynamic";

/** The file is the request body, as in every other upload. */
export const POST = apiRoute(
  async ({ ctx, request }) => ({
    imports: await importTranslations(ctx, await readFile(request), nameCatalogue),
  }),
  { permission: TRANSLATIONS_PERMISSION },
);
