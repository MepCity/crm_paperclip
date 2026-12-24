import { userNameMap } from "@crm/core";
import { PageTitle } from "@/components/shell/page-title";
import { requireAdministratorOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { BackupScreen } from "@/modules/data-admin/backup-screen";
import { backups } from "@/server/data-admin/backups";

export const generateMetadata = titleMetadata("setup.items.data-backup");

export default async function DataBackupPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireAdministratorOrg(orgSlug);
  const [overview, names] = await Promise.all([backups.overview(ctx), userNameMap(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <BackupScreen orgSlug={orgSlug} initial={overview} users={Object.fromEntries(names)} />
    </>
  );
}
