import {
  getTranslationSetup,
  removeTranslationLanguage,
  setTranslationLanguageActive,
} from "@crm/core/translations";
import { apiRoute } from "@/lib/api/server";
import { readBody, TRANSLATIONS_PERMISSION } from "@/server/translations/request";

export const dynamic = "force-dynamic";

type Params = { language: string };

export const PATCH = apiRoute<Params>(
  async ({ ctx, request, params }) => {
    const { active } = await readBody(request);
    await setTranslationLanguageActive(ctx, params.language, active as boolean);
    return getTranslationSetup(ctx);
  },
  { permission: TRANSLATIONS_PERMISSION },
);
export const DELETE = apiRoute<Params>(
  async ({ ctx, params }) => {
    await removeTranslationLanguage(ctx, params.language);
    return getTranslationSetup(ctx);
  },
  { permission: TRANSLATIONS_PERMISSION },
);
