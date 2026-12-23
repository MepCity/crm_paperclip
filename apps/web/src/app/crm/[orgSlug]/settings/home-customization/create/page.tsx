import { audienceChoices } from "@crm/core/audience";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { HomePageEditor } from "@/modules/home-pages/home-page-editor";

export const generateMetadata = titleMetadata("homePages.new");

export default async function CreateHomePagePage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "customizeHome");
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <HomePageEditor orgSlug={orgSlug} choices={await audienceChoices(ctx)} />
    </>
  );
}
