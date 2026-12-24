import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { PlanWizard } from "@/modules/incentives/plan-wizard";
import { incentives } from "@/server/incentives";

export const generateMetadata = titleMetadata("incentives.wizard.new");

export default async function NewIncentivePlanPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if (!(await incentives().home(ctx)).manages) notFound();
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.incentives")} />
      <PlanWizard orgSlug={orgSlug} plan={null} choices={await incentives().choices(ctx)} />
    </>
  );
}
