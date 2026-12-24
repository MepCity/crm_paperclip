import { DEAL_TEAM_MODULE } from "@crm/core/records/deal-team";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getCustomizationCoordinator } from "@/lib/customization";
import { pageTranslations, titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { shellPageTitle } from "@/lib/shell-page-title";
import { TeamSellingScreen } from "@/modules/deal-teams/team-selling-screen";

export const generateMetadata = titleMetadata("dealTeams.title");

export default async function TeamSellingPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const records = getRecordService(ctx);
  const [settings, t] = await Promise.all([records.dealTeams?.settings(), pageTranslations()]);
  const { layouts } = getCustomizationCoordinator().read(ctx.orgId, DEAL_TEAM_MODULE);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <TeamSellingScreen
        orgSlug={orgSlug}
        settings={settings ?? null}
        layouts={layouts.map(({ id, label, isDefault }) => ({
          id,
          name: isDefault ? t("dealTeams.standardLayout") : label,
        }))}
      />
    </>
  );
}
