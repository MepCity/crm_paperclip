import { isAutomationModule } from "@crm/core/automation";
import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireOwnModule } from "@/lib/access/own-module";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getAutomationRules } from "@/lib/automation";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { AssignmentEditor } from "@/modules/automation-rules/assignment-editor";
import { loadChoices } from "@/modules/automation-rules/load";

export const generateMetadata = titleMetadata("shell.settings");

export default async function AssignmentRulePage({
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
    const { module } = query;
    if (!isAutomationModule(module)) notFound();
    await requireOwnModule(ctx, module);
    return (
      <>
        <PageTitle title={shellPageTitle.settings} />
        <AssignmentEditor
          orgSlug={orgSlug}
          choices={await loadChoices(ctx, module)}
          start={{ name: String(query.name ?? ""), description: String(query.description ?? "") }}
        />
      </>
    );
  }
  const rule = await getAutomationRules()
    .getAssignment(ctx, ruleId)
    .catch((error) => {
      if (isAppError(error) && error.code === "not_found") notFound();
      throw error;
    });
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <AssignmentEditor
        key={rule.id}
        orgSlug={orgSlug}
        choices={await loadChoices(ctx, rule.module)}
        rule={rule}
      />
    </>
  );
}
