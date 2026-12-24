import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { PlanWizard } from "@/modules/incentives/plan-wizard";
import { incentives } from "@/server/incentives";

export const generateMetadata = titleMetadata("shell.incentives");

export default async function IncentivePlanPage({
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
  // Plans for partners are shown with their commissions.
  if (plan.partners) notFound();
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.incentives")} />
      <PlanWizard
        key={plan.version}
        orgSlug={orgSlug}
        plan={plan}
        choices={await incentives().choices(ctx)}
      />
    </>
  );
}
