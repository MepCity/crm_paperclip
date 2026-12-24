import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { getFunctions } from "@/lib/functions";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { FunctionCredits } from "@/modules/functions/credits";

export const generateMetadata = titleMetadata("shell.settings");

export default async function FunctionCreditsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const { total } = await getFunctions().usage(await requireFunctionOrg(orgSlug), "last24");
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <FunctionCredits orgSlug={orgSlug} used={total.done + total.failed + total.open} />
    </>
  );
}
