import { userNameMap } from "@crm/core";
import { complianceOverview, complianceSettings, markableModules } from "@crm/core/compliance";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ComplianceScreen } from "@/modules/compliance/compliance-screen";

export const generateMetadata = titleMetadata("shell.compliance");

export default async function CompliancePage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageCompliance");
  const [settings, modules, overview, names] = await Promise.all([
    complianceSettings(ctx),
    markableModules(ctx),
    complianceOverview(ctx),
    userNameMap(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ComplianceScreen
        orgSlug={orgSlug}
        initial={settings}
        modules={modules}
        overview={overview}
        users={Object.fromEntries(names)}
      />
    </>
  );
}
