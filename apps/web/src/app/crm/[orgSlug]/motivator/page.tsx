import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { MotivatorHomeScreen } from "@/modules/motivator/home-screen";
import { motivator } from "@/server/motivator";

export const generateMetadata = titleMetadata("shell.motivator");

export default async function MotivatorPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const [home, achievements] = await Promise.all([
    motivator().home(ctx),
    motivator().achievements(ctx),
  ]);
  if (!home.enabled) notFound();
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.motivator")} />
      <MotivatorHomeScreen orgSlug={orgSlug} home={home} achievements={achievements} />
    </>
  );
}
