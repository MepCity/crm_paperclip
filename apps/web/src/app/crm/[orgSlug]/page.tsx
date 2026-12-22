import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireUser } from "@/lib/session";
import { resolveHomeView } from "@/modules/home/fixture";
import { HomeContent } from "@/modules/home/home-preview";

export const generateMetadata = titleMetadata("shell.home");

export default async function HomePage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ state?: string }>;
}) {
  const { orgSlug } = await params;
  const { state } = await searchParams;
  const user = await requireUser(`/crm/${orgSlug}`);
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.home")} />
      <HomeContent orgSlug={orgSlug} userName={user.name} initialView={resolveHomeView(state)} />
    </>
  );
}
