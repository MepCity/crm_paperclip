import { userNameMap } from "@crm/core";
import { listLogins } from "@crm/core/audit-log";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadLoginHistoryAction } from "@/modules/settings-security/actions";
import { LoginHistoryScreen } from "@/modules/settings-security/login-history-screen";
import { userOptions } from "@/modules/settings-security/options";

export const generateMetadata = titleMetadata("setup.items.login-history");

export default async function LoginHistoryPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "userManagement");
  const [first, names] = await Promise.all([listLogins(ctx, {}), userNameMap(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <LoginHistoryScreen
        first={first}
        users={userOptions(names)}
        load={loadLoginHistoryAction.bind(null, orgSlug)}
      />
    </>
  );
}
