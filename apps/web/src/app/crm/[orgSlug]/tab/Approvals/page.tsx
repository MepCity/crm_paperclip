import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { MyJobsScreen } from "@/modules/approvals/my-jobs-screen";

export const generateMetadata = titleMetadata("shell.my-jobs");

export default async function ApprovalsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { orgSlug } = await params;
  const { tab } = await searchParams;
  const { role } = await requireOrgContext(orgSlug);
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.my-jobs")} />
      <MyJobsScreen
        orgSlug={orgSlug}
        isAdmin={role === "admin"}
        {...(tab === "blueprint" ? { initialTab: tab } : {})}
      />
    </>
  );
}
