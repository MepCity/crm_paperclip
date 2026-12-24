import { BUTTON_PLACES } from "@crm/core/custom-actions/limits";
import { PageTitle } from "@/components/shell/page-title";
import { saveCustomButton } from "@/lib/custom-actions/actions";
import { loadButtonSettings, requireModuleSettings } from "@/lib/custom-actions/load";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ButtonForm } from "@/modules/custom-actions/button-form";

export const generateMetadata = titleMetadata("shell.settings");

export default async function CreateCustomButtonPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; module: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ orgSlug, module: segment }, { place }] = await Promise.all([params, searchParams]);
  const { ctx, module } = await requireModuleSettings(orgSlug, segment);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ButtonForm
        orgSlug={orgSlug}
        module={module}
        data={await loadButtonSettings(ctx, module)}
        button={null}
        start={BUTTON_PLACES.find((id) => id === place)}
        save={saveCustomButton.bind(null, orgSlug, module)}
      />
    </>
  );
}
