import { systemOrgContext } from "@crm/core";
import { namedOptions } from "@/i18n/name-translations";
import { exemptRoute } from "@/lib/access/route-permission";
import { visitorLanguage } from "@/lib/public-language";
import { getPortalData, portalHandler, withPortalSession } from "@/server/portals";
import { shownTranslations } from "@/server/translations/names";

export const dynamic = "force-dynamic";

type Params = { slug: string; module: string };

/** The lists of the form for a new case, a registered deal or a record the visitor may change, in the language of the page. */
export const GET = exemptRoute(
  "portal",
  "Choices of the fields the user type may edit: portal session and projection (ADR 0019a §4).",
  async (request: Request, context: { params: Promise<Params> }) => {
    const { module } = await context.params;
    const language = visitorLanguage(request.headers.get("accept-language"));
    return portalHandler((ctx) =>
      withPortalSession(ctx, async (principal) => {
        const result = await getPortalData().choices(
          principal,
          module,
          new URL(request.url).searchParams.get("id"),
        );
        if (!result.ok) return result;
        const names = await shownTranslations(systemOrgContext(principal.orgId), language);
        const fields = result.data.fields.map(({ globalSet, alphabetical, ...field }) => ({
          ...field,
          options: namedOptions(names, language, module, field.apiName, field.options, {
            globalSet,
            alphabetical,
          }),
        }));
        return { ...result, data: { ...result.data, fields } };
      }),
    )(request, context);
  },
);
