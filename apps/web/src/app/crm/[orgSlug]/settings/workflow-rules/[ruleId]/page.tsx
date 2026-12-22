import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { shellPageMetadata, shellPageTitle } from "@/lib/shell-page-title";
import { createAutomationPort } from "@/modules/automation/port";
import { readWorkflowRule } from "@/modules/workflow-rules/reads";
import { WorkflowRuleDetailScreen } from "@/modules/workflow-rules/workflow-rule-detail-screen";

export const metadata = shellPageMetadata(shellPageTitle.settings);

export default async function WorkflowRuleDetailPage({
  params,
}: {
  params: Promise<{ orgSlug: string; ruleId: string }>;
}) {
  const { orgSlug, ruleId } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const result = await readWorkflowRule(createAutomationPort(), ctx, ruleId);
  if (!result.ok && result.error.code === "not_found") notFound();

  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <WorkflowRuleDetailScreen orgSlug={orgSlug} ruleId={ruleId} result={result} />
    </>
  );
}
