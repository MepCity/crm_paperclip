import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { assignmentThresholds } from "@/lib/assignment-thresholds";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ThresholdList } from "@/modules/assignment-thresholds/threshold-list";
import { loadUsers } from "@/modules/automation-rules/load";

export const generateMetadata = titleMetadata("shell.settings");

export default async function AssignmentThresholdsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const [thresholds, users] = await Promise.all([assignmentThresholds(ctx).list(), loadUsers(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ThresholdList orgSlug={orgSlug} thresholds={thresholds} users={users} />
    </>
  );
}
