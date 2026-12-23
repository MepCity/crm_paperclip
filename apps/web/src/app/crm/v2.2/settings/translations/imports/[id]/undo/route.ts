import { undoTranslationImport } from "@crm/core/translations";
import { apiRoute } from "@/lib/api/server";
import { TRANSLATIONS_PERMISSION } from "@/server/translations/request";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ id: string }>(
  ({ ctx, params }) => undoTranslationImport(ctx, params.id),
  { permission: TRANSLATIONS_PERMISSION },
);
