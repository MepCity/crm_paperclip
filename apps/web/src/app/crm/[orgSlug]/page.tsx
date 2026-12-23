import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { getHomePages } from "@/lib/home-pages";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext, requireUser } from "@/lib/session";
import { PersonalHome } from "@/modules/home/personal-home";

export const generateMetadata = titleMetadata("shell.home");

export default async function HomePage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const user = await requireUser(`/crm/${orgSlug}`);
  const home = await getHomePages().personal(await requireOrgContext(orgSlug));
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.home")} />
      <PersonalHome
        key={`${home.current.id}:${home.revision}`}
        orgSlug={orgSlug}
        userName={user.name}
        home={home}
      />
    </>
  );
}
