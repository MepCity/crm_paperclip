import { abDesignSchema, generateChallenge } from "@crm/core/webforms";
import { apiRoute, errorLanguage } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { loadOrganizationFormat } from "@/lib/format-settings";
import { renderWebformHtml } from "@/lib/webform-public-html";
import { getAbTests, getWebforms } from "@/lib/webforms";
import { publicFormFields } from "@/server/public-form-fields";

export const dynamic = "force-dynamic";

/** The page visitors would get for a design that need not be saved yet; it cannot be sent. */
export const POST = apiRoute<{ id: string }>(
  async ({ ctx, params, request }) => {
    const design = await parseBody(request, abDesignSchema);
    const form = await getWebforms().getForm(ctx, (await getAbTests().get(ctx, params.id)).formId);
    const language = await errorLanguage(ctx.userId);
    return {
      html: renderWebformHtml({
        language,
        publicKey: "preview",
        formName: form.name,
        token: "",
        ...(await publicFormFields(form, design.fields, language)),
        buttonLabel: design.buttonLabel,
        challengeSvg: form.publishedVersion?.settings.challenge ? generateChallenge().svg : null,
        numberFormat: await loadOrganizationFormat(undefined),
        style: design.style,
        still: true,
      }),
    };
  },
  { permission: { admin: "manageWebforms" } },
);
