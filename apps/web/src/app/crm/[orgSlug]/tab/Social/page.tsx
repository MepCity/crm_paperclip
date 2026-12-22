import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { resolveSocialState } from "@/modules/social/fixture";
import { SocialConnectedScreen } from "@/modules/social/social-connected-screen";
import { SocialEntryScreen } from "@/modules/social/social-entry-screen";

export const generateMetadata = titleMetadata("shell.social");

export default async function SocialPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ fixture?: string }>;
}) {
  const { orgSlug } = await params;
  const { fixture } = await searchParams;
  await requireOrgContext(orgSlug);
  const t = await getUiTranslations();
  const state = resolveSocialState(fixture);
  return (
    <>
      <PageTitle title={t("shell.social")} />
      {state === "not-connected" ? <SocialEntryScreen /> : <SocialConnectedScreen state={state} />}
    </>
  );
}
