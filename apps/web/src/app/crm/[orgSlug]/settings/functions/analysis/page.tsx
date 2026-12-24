import { functionPeriod } from "@crm/core/functions";
import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { getFunctions } from "@/lib/functions";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { FunctionAnalysis } from "@/modules/functions/analysis";

export const generateMetadata = titleMetadata("shell.settings");

export default async function FunctionAnalysisPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ period?: string | string[] }>;
}) {
  const [{ orgSlug }, { period }] = await Promise.all([params, searchParams]);
  const ctx = await requireFunctionOrg(orgSlug);
  const usage = await getFunctions().usage(ctx, functionPeriod(period));
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <FunctionAnalysis orgSlug={orgSlug} usage={usage} />
    </>
  );
}
