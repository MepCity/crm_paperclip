import { isAppError } from "@crm/core/errors";
import { isScorable } from "@crm/core/records/scoring";
import { THRESHOLD_MODULES } from "@crm/core/records/thresholds";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { assignmentThresholds } from "@/lib/assignment-thresholds";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadPeople } from "@/modules/assignment-thresholds/people";
import { ThresholdForm } from "@/modules/assignment-thresholds/threshold-form";

export const generateMetadata = titleMetadata("shell.settings");

/** Values that have one obvious order. */
const SORTED = new Set([
  "text",
  "email",
  "integer",
  "bigint",
  "currency",
  "double",
  "date",
  "datetime",
  "picklist",
]);

export default async function AssignmentThresholdPage({
  params,
}: {
  params: Promise<{ orgSlug: string; thresholdId: string }>;
}) {
  const { orgSlug, thresholdId } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const threshold =
    thresholdId === "create"
      ? undefined
      : await assignmentThresholds(ctx)
          .get(thresholdId)
          .catch((error) => {
            if (isAppError(error) && error.code === "not_found") notFound();
            throw error;
          });
  const records = getRecordService(ctx);
  const [modules, people] = await Promise.all([
    Promise.all(
      (threshold ? [threshold.module] : THRESHOLD_MODULES).map((name) => records.getModule(name)),
    ),
    loadPeople(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ThresholdForm
        key={thresholdId}
        orgSlug={orgSlug}
        threshold={threshold}
        people={people}
        fields={Object.fromEntries(
          modules.map(({ apiName, fields }) => {
            const compared = fields.filter(isScorable);
            return [
              apiName,
              { compared, sorted: compared.filter(({ dataType }) => SORTED.has(dataType)) },
            ];
          }),
        )}
      />
    </>
  );
}
