import { userNameMap } from "@crm/core";
import { closedModules } from "@crm/core/access";
import {
  complianceOverview,
  complianceSettings,
  healthSettings,
  markableModules,
  markedHealthFields,
} from "@crm/core/compliance";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ComplianceScreen } from "@/modules/compliance/compliance-screen";
import { InsideSandbox } from "@/modules/sandbox/inside-sandbox";

export const generateMetadata = titleMetadata("setup.items.compliance-settings");

export default async function CompliancePage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageCompliance");
  if (ctx.sandboxOf) return <InsideSandbox />;
  const [settings, modules, overview, names, health, healthFields, closed] = await Promise.all([
    complianceSettings(ctx),
    markableModules(ctx),
    complianceOverview(ctx),
    userNameMap(ctx),
    healthSettings(ctx),
    markedHealthFields(ctx),
    closedModules(ctx),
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
        health={health}
        healthFields={healthFields.filter(({ module }) => !closed.has(module))}
      />
    </>
  );
}
