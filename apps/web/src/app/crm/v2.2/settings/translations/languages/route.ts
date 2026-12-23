import { addTranslationLanguage, getTranslationSetup } from "@crm/core/translations";
import { apiRoute } from "@/lib/api/server";
import { readBody, TRANSLATIONS_PERMISSION } from "@/server/translations/request";

export const dynamic = "force-dynamic";

export const POST = apiRoute(
  async ({ ctx, request }) => {
    const { language } = await readBody(request);
    await addTranslationLanguage(ctx, language as string);
    return getTranslationSetup(ctx);
  },
  { permission: TRANSLATIONS_PERMISSION },
);
