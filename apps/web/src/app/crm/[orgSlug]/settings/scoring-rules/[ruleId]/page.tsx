import { isAppError } from "@crm/core/errors";
import { isScorable, SCORING_MODULES } from "@crm/core/records/scoring";
import { customKey } from "@crm/core/signals";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { scoringRules } from "@/lib/scoring-rules";
import { shellPageTitle } from "@/lib/shell-page-title";
import { getSignals } from "@/lib/signals";
import { loadUsers } from "@/modules/automation-rules/load";
import { ScoringEditor } from "@/modules/scoring-rules/scoring-editor";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ScoringRulePage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; ruleId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, ruleId } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const query = await searchParams;
  const rule =
    ruleId === "new"
      ? undefined
      : await scoringRules(ctx)
          .get(ruleId)
          .catch((error) => {
            if (isAppError(error) && error.code === "not_found") notFound();
            throw error;
          });
  const module = rule?.module ?? SCORING_MODULES.find((name) => name === query.module);
  if (!module) notFound();
  const [{ fields }, users, definitions] = await Promise.all([
    getRecordService(ctx).getModule(module),
    loadUsers(ctx),
    getSignals().definitions(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ScoringEditor
        key={ruleId}
        orgSlug={orgSlug}
        module={module}
        fields={fields.filter(isScorable)}
        users={users}
        raised={definitions.map(({ id, label, service }) => ({
          id: customKey(id),
          label: `${service}: ${label}`,
        }))}
        rule={rule}
        start={{
          name: String(query.name ?? "").slice(0, 25),
          description: String(query.description ?? "").slice(0, 500),
        }}
      />
    </>
  );
}
