import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { AudienceProvider } from "@/modules/incentives/audience";
import { PlanWizard } from "@/modules/incentives/plan-wizard";
import { incentives } from "@/server/incentives";

export const generateMetadata = titleMetadata("shell.partner-commissions");

export default async function CommissionPlanPage({
  params,
}: {
  params: Promise<{ orgSlug: string; planId: string }>;
}) {
  const { orgSlug, planId } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const plan = await incentives()
    .plan(ctx, planId)
    .catch((error: unknown) => {
      if (isAppError(error)) notFound();
      throw error;
    });
  // Plans for people are shown with the incentives.
  if (!plan.partners) notFound();
  const t = await getUiTranslations();
  return (
    <AudienceProvider audience="partners">
      <PageTitle title={t("shell.partner-commissions")} />
      <PlanWizard
        key={plan.version}
        orgSlug={orgSlug}
        plan={plan}
        choices={await incentives().choices(ctx, "partners")}
      />
    </AudienceProvider>
  );
}
