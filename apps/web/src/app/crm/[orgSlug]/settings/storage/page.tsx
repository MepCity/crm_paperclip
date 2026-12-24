import { userNameMap } from "@crm/core";
import { readStorage } from "@crm/core/data-admin";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { StorageScreen } from "@/modules/data-admin/storage-screen";
import { mutateRecycleBinAction } from "../recycle-bin/actions";

export const generateMetadata = titleMetadata("setup.items.storage");

const TABS = ["data", "file", "mail"] as const;

/** `?type=` opens a tab, as the address of the reference does. */
export default async function StoragePage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ type?: string }>;
}) {
  const { orgSlug } = await params;
  const { type } = await searchParams;
  const ctx = await requireSettingsOrg(orgSlug, "dataManagement");
  const [report, names] = await Promise.all([readStorage(ctx), userNameMap(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <StorageScreen
        orgSlug={orgSlug}
        report={report}
        users={Object.fromEntries(names)}
        tab={TABS.find((tab) => tab === type) ?? "data"}
        emptyBin={mutateRecycleBinAction.bind(null, orgSlug, "empty", [])}
      />
    </>
  );
}
