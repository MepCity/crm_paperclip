import { audienceChoices } from "@crm/core/audience";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getHomePages } from "@/lib/home-pages";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { HomePageList } from "@/modules/home-pages/home-page-list";

export const generateMetadata = titleMetadata("homePages.title");

export default async function HomeCustomizationPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "customizeHome");
  const [pages, choices] = await Promise.all([getHomePages().list(ctx), audienceChoices(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <HomePageList orgSlug={orgSlug} pages={pages} choices={choices} />
    </>
  );
}
