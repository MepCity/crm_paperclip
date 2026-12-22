import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { SettingsModulesScreen } from "@/modules/settings-modules/settings-modules-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ModulesSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireSettingsOrg(orgSlug, "moduleCustomization");
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SettingsModulesScreen orgSlug={orgSlug} />
    </>
  );
}
