import { ImportHistoryScreen } from "@/components/records/transfer/transfer-screens";
import { PageTitle } from "@/components/shell/page-title";
import { ApiProvider } from "@/lib/api/client/provider";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ImportHistoryPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireOrgContext(orgSlug);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ApiProvider key={orgSlug} orgSlug={orgSlug}>
        <ImportHistoryScreen />
      </ApiProvider>
    </>
  );
}
