import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireFound } from "@/lib/access/require-found";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { titleMetadata } from "@/lib/page-language";
import { getAbTests } from "@/lib/webforms";
import { AbTestScreen } from "@/modules/webforms/ab-test-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function AbTestPage({
  params,
}: {
  params: Promise<{ orgSlug: string; testId: string }>;
}) {
  const { orgSlug, testId } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageWebforms");
  await requireFound(testId, (key) => getAbTests().get(ctx, key));
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <ApiProvider orgSlug={orgSlug}>
        <AbTestScreen orgSlug={orgSlug} testId={testId} />
      </ApiProvider>
    </>
  );
}
