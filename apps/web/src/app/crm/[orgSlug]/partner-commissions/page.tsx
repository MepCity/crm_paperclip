import { notFound, redirect } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { AudienceProvider } from "@/modules/incentives/audience";
import { ApprovalsView } from "@/modules/incentives/commission-table";
import { CommissionsView } from "@/modules/incentives/commissions-view";
import { IncentivesFrame } from "@/modules/incentives/incentives-screen";
import { PaymentsView } from "@/modules/incentives/payments-view";
import { PlansView } from "@/modules/incentives/plans-view";
import { filterFrom, PARTNER_TABS } from "@/modules/incentives/tabs";
import { incentives } from "@/server/incentives";

export const generateMetadata = titleMetadata("shell.partner-commissions");

/** Commissions of partner companies: for who manages partners, and for who approves them. */
export default async function PartnerCommissionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ orgSlug }, query] = await Promise.all([params, searchParams]);
  const ctx = await requireOrgContext(orgSlug);
  const service = incentives();
  if (!(await service.opens(ctx, "partners"))) notFound();
  const home = await service.home(ctx, "partners");
  const tabs = PARTNER_TABS.filter((tab) => home.manages || tab === "approvals");
  const tab = tabs.find((one) => one === query.tab) ?? tabs[0] ?? "approvals";
  if (query.tab !== undefined && query.tab !== tab) redirect(`/crm/${orgSlug}/partner-commissions`);
  const t = await getUiTranslations();

  const content = async () => {
    if (tab === "plans")
      return <PlansView orgSlug={orgSlug} plans={await service.plans(ctx, "partners")} />;
    if (tab === "payments")
      return (
        <PaymentsView
          orgSlug={orgSlug}
          home={home}
          payments={await service.payments(ctx, undefined, "partners")}
        />
      );
    if (tab === "approvals")
      return (
        <ApprovalsView
          orgSlug={orgSlug}
          home={home}
          {...(await service.approvals(ctx, "partners"))}
        />
      );
    const filter = filterFrom("partners", query);
    const [filters, summary, list] = await Promise.all([
      service.filters(ctx, "partners"),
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
    <AudienceProvider audience="partners">
      <PageTitle title={t("shell.partner-commissions")} />
      <IncentivesFrame orgSlug={orgSlug} tab={tab} tabs={tabs} approvals={home.approvals}>
        {await content()}
      </IncentivesFrame>
    </AudienceProvider>
  );
}
