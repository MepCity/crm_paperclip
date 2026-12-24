import { hasMassMail } from "@crm/core/mass-mail/model";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { MassMailScreen } from "@/modules/mass-mail/mass-mail-screen";
import { type ModuleRouteParams, requireModulePage } from "@/modules/module-route";

export const generateMetadata = titleMetadata("records.chrome.massEmail");

/** The mass e-mails of a module; its data comes from a route that checks the profile. */
export default async function MassEmailPage({ params }: { params: Promise<ModuleRouteParams> }) {
  const route = await params;
  const { definition } = await requireModulePage(route);
  if (!hasMassMail(definition.apiName)) notFound();
  return (
    <>
      <PageTitle title={definition.pageTitle} />
      <MassMailScreen
        orgSlug={route.orgSlug}
        module={definition.apiName}
        plural={definition.list.pluralLabel}
      />
    </>
  );
}
