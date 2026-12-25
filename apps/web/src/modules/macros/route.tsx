import { hasMacros } from "@crm/core/macros/model";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { PageTitle } from "@/components/shell/page-title";
import type { MessageKey } from "@/i18n/catalogs";
import { getUiTranslations } from "@/i18n/request";
import { requireOwnModule } from "@/lib/access/own-module";
import { ApiProvider } from "@/lib/api/client/provider";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";

type RouteProps = {
  params: Promise<{ orgSlug: string; macroId?: string }>;
  searchParams: Promise<{ module?: string | string[] }>;
};

export const macroPageMetadata = titleMetadata("macros.manage.title");

/** The page of a macro screen, for the module its address names. */
export function macroPage(
  title: MessageKey,
  screen: (props: { orgSlug: string; module: string; id: string }) => ReactNode,
) {
  return async function MacroPage({ params, searchParams }: RouteProps) {
    const { orgSlug, macroId = "" } = await params;
    const { module } = await searchParams;
    const context = await requireOrgContext(orgSlug);
    if (typeof module !== "string" || !hasMacros(module)) notFound();
    await requireOwnModule(context, module);
    const t = await getUiTranslations();
    return (
      <>
        <PageTitle title={t(title)} />
        <ApiProvider key={orgSlug} orgSlug={orgSlug}>
          {screen({ orgSlug, module, id: macroId })}
        </ApiProvider>
      </>
    );
  };
}
