import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { RequestsScreen } from "@/modules/team-modules/requests-screen";
import { myRequests, requestModules } from "@/server/team-modules/requests";

export const generateMetadata = titleMetadata("shell.my-requests");

export default async function MyRequestsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const lists = await Promise.all(
    (await requestModules(ctx)).map(async (module) => ({
      module,
      ...(await myRequests(ctx, module.module)),
    })),
  );
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.my-requests")} />
      <RequestsScreen orgSlug={orgSlug} lists={lists} />
    </>
  );
}
