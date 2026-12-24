import { redirect } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireApp } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { ApprovalsView } from "@/modules/incentives/commission-table";
import { CommissionsView } from "@/modules/incentives/commissions-view";
import { IncentivesFrame } from "@/modules/incentives/incentives-screen";
import { PaymentsView } from "@/modules/incentives/payments-view";
import { PlansView } from "@/modules/incentives/plans-view";
import { filterFrom, INCENTIVE_TABS } from "@/modules/incentives/tabs";
import { incentives } from "@/server/incentives";

export const generateMetadata = titleMetadata("shell.incentives");

export default async function IncentivesPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ orgSlug }, query] = await Promise.all([params, searchParams]);
  const ctx = await requireOrgContext(orgSlug);
  await requireApp(ctx, "incentives");
  const service = incentives();
  const home = await service.home(ctx);
  const tabs = INCENTIVE_TABS.filter(
    (tab) => (tab !== "team" || home.team) && (tab !== "plans" || home.manages),
  );
  const tab = tabs.find((one) => one === query.tab) ?? "mine";
  if (query.tab !== undefined && query.tab !== tab) redirect(`/crm/${orgSlug}/incentives`);
  const t = await getUiTranslations();

  const content = async () => {
    if (tab === "plans") return <PlansView orgSlug={orgSlug} plans={await service.plans(ctx)} />;
    if (tab === "payments")
      return <PaymentsView orgSlug={orgSlug} home={home} payments={await service.payments(ctx)} />;
    if (tab === "approvals")
      return <ApprovalsView orgSlug={orgSlug} home={home} {...(await service.approvals(ctx))} />;
    const filter = filterFrom(tab === "mine" ? "me" : "team", query);
    const [filters, summary, list] = await Promise.all([
      service.filters(ctx),
      service.summary(ctx, filter),
      service.commissions(ctx, filter),
    ]);
    return (
      <CommissionsView
        orgSlug={orgSlug}
        tab={tab}
        home={home}
        filter={filter}
        filters={filters}
        summary={summary}
        {...list}
      />
    );
  };
  return (
    <>
      <PageTitle title={t("shell.incentives")} />
      <IncentivesFrame orgSlug={orgSlug} tab={tab} tabs={tabs} approvals={home.approvals}>
        {await content()}
      </IncentivesFrame>
    </>
  );
}
