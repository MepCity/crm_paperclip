import { transferOverview } from "@crm/core/copy-customization";
import { PageTitle } from "@/components/shell/page-title";
import { requireAdministratorOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { CopyScreen } from "@/modules/copy-customization/copy-screen";
import { InsideSandbox } from "@/modules/sandbox/inside-sandbox";

export const generateMetadata = titleMetadata("setup.items.copy-customization");

export default async function CopyCustomizationPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireAdministratorOrg(orgSlug);
  if (ctx.sandboxOf) return <InsideSandbox />;
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <CopyScreen orgSlug={orgSlug} overview={await transferOverview(ctx)} />
    </>
  );
}
