import { userNameMap } from "@crm/core";
import { closedModules, getAccessSnapshot } from "@crm/core/access";
import type { AppId } from "@crm/core/apps/model";
import { AUDIT_AREAS, type AuditArea, listAudit } from "@crm/core/audit-log";
import { deletedModuleNames, madeModuleNames } from "@crm/core/records/made";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadAuditLogAction } from "@/modules/settings-security/actions";
import { AuditLogScreen } from "@/modules/settings-security/audit-log-screen";
import { AUDITED_MODULES, userOptions } from "@/modules/settings-security/options";
import { auditedRecord } from "@/server/audit-log/readable";

export const generateMetadata = titleMetadata("setup.items.audit-log");

/** Settings that an app brings; its earlier entries stay in the list. */
const AREA_APPS: Partial<Record<AuditArea, AppId>> = {
  abm: "abm",
  incentives: "incentives",
  partner_programs: "prm",
};

export default async function AuditLogPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "userManagement");
  const [first, names, snapshot, deletedModules, closed] = await Promise.all([
    listAudit(ctx, {}, auditedRecord(ctx)),
    userNameMap(ctx),
    getAccessSnapshot(ctx),
    deletedModuleNames(ctx),
    closedModules(ctx),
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
            ? [...AUDITED_MODULES, ...(await madeModuleNames(ctx))].filter(
                (name) => !closed.has(name),
              )
            : []
        }
        areas={AUDIT_AREAS.filter((area) => {
          const app = AREA_APPS[area];
          return !app || !snapshot.closedApps?.has(app);
        })}
        deletedModules={deletedModules}
        load={loadAuditLogAction.bind(null, orgSlug)}
      />
    </>
  );
}
