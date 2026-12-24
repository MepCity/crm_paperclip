import { userNameMap } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { getTranslationSetup } from "@crm/core/translations";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { TranslationsScreen } from "@/modules/settings-translations/translations-screen";

export const generateMetadata = titleMetadata("setup.items.translations");

export default async function TranslationSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if ((await getAccessSnapshot(ctx)).profileKind !== "administrator") notFound();
  const [setup, names] = await Promise.all([getTranslationSetup(ctx), userNameMap(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <TranslationsScreen orgSlug={orgSlug} initial={setup} users={Object.fromEntries(names)} />
    </>
  );
}
