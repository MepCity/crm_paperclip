import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { AudienceProvider } from "@/modules/incentives/audience";
import { PlanWizard } from "@/modules/incentives/plan-wizard";
import { incentives } from "@/server/incentives";

export const generateMetadata = titleMetadata("partnerCommissions.words.wizard.new");

export default async function NewCommissionPlanPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if (!(await incentives().home(ctx, "partners")).manages) notFound();
  const t = await getUiTranslations();
  return (
    <AudienceProvider audience="partners">
      <PageTitle title={t("shell.partner-commissions")} />
      <PlanWizard
        orgSlug={orgSlug}
        plan={null}
        choices={await incentives().choices(ctx, "partners")}
      />
    </AudienceProvider>
  );
}
