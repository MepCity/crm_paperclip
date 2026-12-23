import { getTranslationImport } from "@crm/core/translations";
import { apiRoute } from "@/lib/api/server";
import { TRANSLATIONS_PERMISSION } from "@/server/translations/request";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>(
  ({ ctx, params }) => getTranslationImport(ctx, params.id),
  { permission: TRANSLATIONS_PERMISSION },
);
