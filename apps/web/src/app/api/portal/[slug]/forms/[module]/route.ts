import { systemOrgContext } from "@crm/core";
import { translator } from "@/i18n/catalogs";
import { optionTexts } from "@/i18n/name-translations";
import { exemptRoute } from "@/lib/access/route-permission";
import { visitorLanguage } from "@/lib/public-language";
import { getPortalData, portalHandler, withPortalSession } from "@/server/portals";
import { shownTranslations } from "@/server/translations/names";

export const dynamic = "force-dynamic";

const PRIORITIES = {
  Low: "publicPages.portal.newCase.priorityLow",
  Medium: "publicPages.portal.newCase.priorityMedium",
  High: "publicPages.portal.newCase.priorityHigh",
} as const;

type Params = { slug: string; module: string };

/** The lists of the form for a new case or the own contact, in the language of the page. */
export const GET = exemptRoute(
  "portal",
  "Choices of the fields the user type may edit: portal session and projection (ADR 0019a §4).",
  async (request: Request, context: { params: Promise<Params> }) => {
    const { module } = await context.params;
    const language = visitorLanguage(request.headers.get("accept-language"));
    const t = translator(language);
    return portalHandler((ctx) =>
      withPortalSession(ctx, async (principal) => {
        const result = await getPortalData().choices(principal, module);
        if (!result.ok) return result;
        const names = await shownTranslations(systemOrgContext(principal.orgId), language);
        const fields = result.data.fields.map((field) => {
          const textFor = optionTexts(names, language, module, field.apiName);
          // The CRM leaves these as they are stored; the portal has always worded them.
          const own = (text: string) =>
            module === "Cases" && field.apiName === "Priority" && Object.hasOwn(PRIORITIES, text)
              ? t(PRIORITIES[text as keyof typeof PRIORITIES])
              : text;
          return {
            ...field,
            options: field.options.map((option) => ({
              ...option,
              displayValue: textFor?.(option) ?? own(option.displayValue),
            })),
          };
        });
        return { ...result, data: { fields } };
      }),
    )(request, context);
  },
);
