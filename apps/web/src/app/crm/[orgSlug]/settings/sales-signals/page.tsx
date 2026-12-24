import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getAutomationRules } from "@/lib/automation";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { getSignals } from "@/lib/signals";
import { loadUsers } from "@/modules/automation-rules/load";
import { SignalsScreen } from "@/modules/signals/signals-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function SignalsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const [{ settings, ours, definitions }, users, directory] = await Promise.all([
    getSignals().settings(ctx),
    loadUsers(ctx),
    getAutomationRules().directory(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SignalsScreen
        key={JSON.stringify(settings)}
        orgSlug={orgSlug}
        settings={settings}
        ours={ours}
        definitions={definitions}
        people={{ users, ...directory }}
      />
    </>
  );
}
