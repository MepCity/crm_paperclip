import { PageTitle } from "@/components/shell/page-title";
import { deleteCustomLink, saveCustomLink } from "@/lib/custom-actions/actions";
import { loadActionSettings, requireModuleSettings } from "@/lib/custom-actions/load";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { LinksScreen } from "@/modules/custom-actions/links-screen";
import { customLinks } from "@/server/custom-actions/service";

export const generateMetadata = titleMetadata("shell.settings");

export default async function CustomLinksPage({
  params,
}: {
  params: Promise<{ orgSlug: string; module: string }>;
}) {
  const { orgSlug, module: segment } = await params;
  const { ctx, module } = await requireModuleSettings(orgSlug, segment);
  const [data, links] = await Promise.all([
    loadActionSettings(ctx, module),
    customLinks().list(ctx, module),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <LinksScreen
        orgSlug={orgSlug}
        module={module}
        data={data}
        links={links}
        actions={{
          save: saveCustomLink.bind(null, orgSlug, module),
          remove: deleteCustomLink.bind(null, orgSlug, module),
        }}
      />
    </>
  );
}
