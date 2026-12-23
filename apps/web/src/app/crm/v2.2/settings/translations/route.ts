import { getTranslationSetup, setTranslationsEnabled } from "@crm/core/translations";
import { apiRoute } from "@/lib/api/server";
import { readBody, TRANSLATIONS_PERMISSION } from "@/server/translations/request";

export const dynamic = "force-dynamic";

export const GET = apiRoute(({ ctx }) => getTranslationSetup(ctx), {
  permission: TRANSLATIONS_PERMISSION,
});
export const PUT = apiRoute(
  async ({ ctx, request }) => {
    const { enabled } = await readBody(request);
    await setTranslationsEnabled(ctx, enabled as boolean);
    return getTranslationSetup(ctx);
  },
  { permission: TRANSLATIONS_PERMISSION },
);
