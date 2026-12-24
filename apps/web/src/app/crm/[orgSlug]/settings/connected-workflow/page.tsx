import { pointsTo } from "@crm/core/automation/connected";
import { AUTOMATION_MODULES } from "@crm/core/automation/model";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getConnectedWorkflows } from "@/lib/automation";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { ConnectedList } from "@/modules/connected-workflows/connected-list";

export const generateMetadata = titleMetadata("connected.title");

export default async function ConnectedWorkflowsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const records = getRecordService(ctx);
  const [workflows, users, modules] = await Promise.all([
    getConnectedWorkflows().list(ctx),
    loadUsers(ctx),
    // A module that is closed to this person takes no part.
    Promise.all(
      AUTOMATION_MODULES.map((id) =>
        records.getModule(id).then(
          ({ fields }) => ({ id, fields }),
          () => null,
        ),
      ),
    ).then((all) => all.filter((module) => module !== null)),
  ]);
  const relations = modules
    .map(({ id, fields }) => ({
      module: id as string,
      related: modules
        .filter(
          (other) =>
            other.id !== id &&
            (fields.some((field) => pointsTo(field, other.id)) ||
              other.fields.some((field) => pointsTo(field, id))),
        )
        .map((other) => other.id as string),
    }))
    .filter(({ related }) => related.length > 0);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ConnectedList orgSlug={orgSlug} workflows={workflows} users={users} relations={relations} />
    </>
  );
}
