import { audienceChoices } from "@crm/core/audience";
import { PageTitle } from "@/components/shell/page-title";
import { requireFound } from "@/lib/access/require-found";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getHomePages } from "@/lib/home-pages";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { HomePageEditor } from "@/modules/home-pages/home-page-editor";

export const generateMetadata = titleMetadata("homePages.edit");

export default async function EditHomePagePage({
  params,
}: {
  params: Promise<{ orgSlug: string; pageId: string }>;
}) {
  const { orgSlug, pageId } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "customizeHome");
  await requireFound(pageId, (id) => getHomePages().get(ctx, id));
  const [page, choices] = await Promise.all([
    getHomePages().get(ctx, pageId),
    audienceChoices(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <HomePageEditor
        key={`${page.id}:${page.revision}`}
        orgSlug={orgSlug}
        page={page}
        choices={choices}
      />
    </>
  );
}
