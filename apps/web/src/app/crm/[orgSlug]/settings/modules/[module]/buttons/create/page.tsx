import { PageTitle } from "@/components/shell/page-title";
import { saveCustomButton } from "@/lib/custom-actions/actions";
import { loadButtonSettings, requireModuleSettings } from "@/lib/custom-actions/load";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ButtonForm } from "@/modules/custom-actions/button-form";

export const generateMetadata = titleMetadata("shell.settings");

export default async function CreateCustomButtonPage({
  params,
}: {
  params: Promise<{ orgSlug: string; module: string }>;
}) {
  const { orgSlug, module: segment } = await params;
  const { ctx, module } = await requireModuleSettings(orgSlug, segment);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ButtonForm
        orgSlug={orgSlug}
        module={module}
        data={await loadButtonSettings(ctx, module)}
        button={null}
        save={saveCustomButton.bind(null, orgSlug, module)}
      />
    </>
  );
}
