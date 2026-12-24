import { PageTitle } from "@/components/shell/page-title";
import { requireModuleConfiguration } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadLockingPage } from "@/modules/settings-modules/load-locking";
import { LockingFormScreen } from "@/modules/settings-modules/locking-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function LockingFormPage({
  params,
}: {
  params: Promise<{ orgSlug: string; module: string }>;
}) {
  const { orgSlug, module: segment } = await params;
  const ctx = await requireModuleConfiguration(orgSlug, decodeURIComponent(segment));
  const { module, data } = await loadLockingPage(ctx, segment);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <LockingFormScreen orgSlug={orgSlug} module={module} data={data} />
    </>
  );
}
