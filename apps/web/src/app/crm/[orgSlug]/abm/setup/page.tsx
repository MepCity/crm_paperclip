import { AccessDenied } from "@/components/shell/access-denied";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { openAbm } from "@/lib/access/abm-page";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { AbmSetupScreen } from "@/modules/abm/setup-screen";
import { loadUsers } from "@/modules/automation-rules/load";

export const generateMetadata = titleMetadata("abm.title");

export default async function AbmSetupPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { ctx, service, rights } = await openAbm(orgSlug);
  if (!rights.manage) return <AccessDenied />;
  const [settings, choices, users, t] = await Promise.all([
    service.settings(),
    service.choices(),
    loadUsers(ctx),
    getUiTranslations(),
  ]);
  const names = new Set(
    choices.accounts.flatMap(({ module, contacts, deals }) => [
      module,
      ...[...contacts, ...deals].map((item) => item.module),
    ]),
  );
  const records = getRecordService(ctx);
  const fields = Object.fromEntries(
    await Promise.all(
      [...names].map(async (name) => [name, (await records.getModule(name)).fields] as const),
    ),
  );
  return (
    <>
      <PageTitle title={t("abm.title")} />
      <AbmSetupScreen
        // What somebody else saved replaces the form.
        key={settings?.revision ?? 0}
        orgSlug={orgSlug}
        settings={settings}
        choices={choices}
        fields={fields}
        users={users}
      />
    </>
  );
}
