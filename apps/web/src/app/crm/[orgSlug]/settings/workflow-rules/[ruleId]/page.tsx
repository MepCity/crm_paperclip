import { AUTOMATION_MODULES } from "@crm/core/automation";
import { NotFoundError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getAutomationRules } from "@/lib/automation";
import { shellPageMetadata, shellPageTitle } from "@/lib/shell-page-title";
import { loadChoices } from "@/modules/automation-rules/load";
import { WorkflowEditor } from "@/modules/automation-rules/workflow-editor";

export const metadata = shellPageMetadata(shellPageTitle.settings);

export default async function WorkflowRulePage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; ruleId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, ruleId } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  if (ruleId === "new") {
    const query = await searchParams;
    const module = AUTOMATION_MODULES.find((name) => name === query.module);
    if (!module) notFound();
    return (
      <>
        <PageTitle title={shellPageTitle.settings} />
        <WorkflowEditor
          orgSlug={orgSlug}
          choices={await loadChoices(ctx, module)}
          start={{ name: String(query.name ?? ""), description: String(query.description ?? "") }}
        />
      </>
    );
  }
  const rule = await getAutomationRules()
    .getWorkflow(ctx, ruleId)
    .catch((error) => {
      if (error instanceof NotFoundError) notFound();
      throw error;
    });
  const [choices, runs] = await Promise.all([
    loadChoices(ctx, rule.module),
    getAutomationRules().runs(ctx, ruleId),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <WorkflowEditor
        // A saved change starts the editor again from what was stored.
        key={rule.revision}
        orgSlug={orgSlug}
        choices={choices}
        rule={rule}
        runs={runs}
      />
    </>
  );
}
