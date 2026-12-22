import { PageTitle } from "@/components/shell/page-title";
import { english } from "@/i18n/catalogs";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { FeedsScreen } from "@/modules/feeds/feeds-screen";

export const generateMetadata = titleMetadata("shell.feeds");

export default async function FeedsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  return (
    <>
      <PageTitle title={english.shell.feeds} />
      <FeedsScreen orgSlug={orgSlug} userId={ctx.userId} />
    </>
  );
}
