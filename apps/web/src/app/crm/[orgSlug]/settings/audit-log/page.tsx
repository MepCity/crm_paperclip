import { userNameMap } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { listAudit } from "@crm/core/audit-log";
import { deletedModuleNames, madeModuleNames } from "@crm/core/records/made";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadAuditLogAction } from "@/modules/settings-security/actions";
import { AuditLogScreen } from "@/modules/settings-security/audit-log-screen";
import { AUDITED_MODULES, userOptions } from "@/modules/settings-security/options";

export const generateMetadata = titleMetadata("setup.items.audit-log");

export default async function AuditLogPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "userManagement");
  const [first, names, snapshot, deletedModules] = await Promise.all([
    listAudit(ctx, {}),
    userNameMap(ctx),
    getAccessSnapshot(ctx),
    deletedModuleNames(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <AuditLogScreen
        orgSlug={orgSlug}
        first={first}
        users={userOptions(names)}
        modules={
          snapshot.profileKind === "administrator"
            ? [...AUDITED_MODULES, ...(await madeModuleNames(ctx))]
            : []
        }
        deletedModules={deletedModules}
        load={loadAuditLogAction.bind(null, orgSlug)}
      />
    </>
  );
}
