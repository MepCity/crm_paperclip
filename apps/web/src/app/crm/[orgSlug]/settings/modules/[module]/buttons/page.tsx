import { PageTitle } from "@/components/shell/page-title";
import { deleteCustomButton } from "@/lib/custom-actions/actions";
import { loadButtonSettings, requireModuleSettings } from "@/lib/custom-actions/load";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ButtonsScreen } from "@/modules/custom-actions/buttons-screen";
import { customButtons } from "@/server/custom-actions/service";

export const generateMetadata = titleMetadata("shell.settings");

export default async function CustomButtonsPage({
  params,
}: {
  params: Promise<{ orgSlug: string; module: string }>;
}) {
  const { orgSlug, module: segment } = await params;
  const { ctx, module } = await requireModuleSettings(orgSlug, segment);
  const [data, buttons] = await Promise.all([
    loadButtonSettings(ctx, module),
    customButtons().list(ctx, module),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ButtonsScreen
        orgSlug={orgSlug}
        module={module}
        data={data}
        buttons={buttons}
        remove={deleteCustomButton.bind(null, orgSlug, module)}
      />
    </>
  );
}
