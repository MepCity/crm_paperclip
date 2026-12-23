import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { SettingsScreen } from "@/modules/motivator/settings-screen";
import { motivator } from "@/server/motivator";

export const generateMetadata = titleMetadata("shell.motivator");

export default async function MotivatorSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageMotivator");
  const [setup, modules] = await Promise.all([motivator().setup(ctx), motivator().modules(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SettingsScreen orgSlug={orgSlug} initial={setup} modules={modules} />
    </>
  );
}
