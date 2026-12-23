import type { AutomationModule } from "@crm/core/automation";
import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { getConnectedWorkflows } from "@/lib/automation";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadChoices } from "@/modules/automation-rules/load";
import { ConnectedEditor } from "@/modules/connected-workflows/connected-editor";

export const generateMetadata = titleMetadata("connected.title");

export default async function ConnectedWorkflowPage({
  params,
}: {
  params: Promise<{ orgSlug: string; workflowId: string }>;
}) {
  const { orgSlug, workflowId } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const setup = getConnectedWorkflows();
  const workflow = await setup.get(ctx, workflowId).catch((error: unknown) => {
    if (isAppError(error) && error.code === "not_found") notFound();
    throw error;
  });
  const names = (workflow.draft ?? workflow.published)?.modules.map(({ module }) => module) ?? [
    workflow.module,
  ];
  const [runs, choices] = await Promise.all([
    setup.runs(ctx, workflowId),
    Promise.all(
      names.map(async (module) =>
        // A module deleted since is shown without fields, and publishing names it.
        loadChoices(ctx, module as AutomationModule).then(
          (found) => [[module, found] as const],
          (error: unknown) => {
            if (isAppError(error) && error.code === "not_found") return [];
            throw error;
          },
        ),
      ),
    ),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ApiProvider key={orgSlug} orgSlug={orgSlug}>
        <ConnectedEditor
          key={workflow.id}
          orgSlug={orgSlug}
          workflow={workflow}
          choices={Object.fromEntries(choices.flat())}
          runs={runs}
        />
      </ApiProvider>
    </>
  );
}
