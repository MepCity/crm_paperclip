import { createAbTestSchema } from "@crm/core/webforms";
import { translator } from "@/i18n/catalogs";
import { apiRoute, errorLanguage } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getAbTests } from "@/lib/webforms";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async ({ ctx }) => ({ tests: await getAbTests().list(ctx) }), {
  permission: { admin: "manageWebforms" },
});

export const POST = apiRoute(
  async ({ ctx, request }) => {
    const input = await parseBody(request, createAbTestSchema);
    const t = translator(await errorLanguage(ctx.userId));
    return {
      test: await getAbTests().create(ctx, {
        ...input,
        originalName: t("modules.webforms.abTests.original"),
        variantName: t("modules.webforms.abTests.variantName", { number: 1 }),
      }),
    };
  },
  { permission: { admin: "manageWebforms" } },
);
