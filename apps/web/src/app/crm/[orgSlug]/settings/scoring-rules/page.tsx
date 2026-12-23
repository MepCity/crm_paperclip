import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { scoringRules } from "@/lib/scoring-rules";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ScoringList } from "@/modules/scoring-rules/scoring-list";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ScoringRulesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ScoringList orgSlug={orgSlug} rules={await scoringRules(ctx).list()} />
    </>
  );
}
