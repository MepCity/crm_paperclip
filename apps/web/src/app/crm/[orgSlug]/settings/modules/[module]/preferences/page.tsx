import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { shellPageTitle } from "@/lib/shell-page-title";
import { BookingPreferencesScreen } from "@/modules/settings-modules/booking-preferences-screen";
import { PREFERENCE_MODULES } from "@/modules/settings-modules/fields-model";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ModulePreferencesPage({
  params,
}: {
  params: Promise<{ orgSlug: string; module: string }>;
}) {
  const { orgSlug, module } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  if (!PREFERENCE_MODULES.includes(module)) notFound();
  const settings = await getRecordService(ctx).bookingSettings?.();
  if (!settings) notFound();
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ApiProvider orgSlug={orgSlug}>
        <BookingPreferencesScreen
          orgSlug={orgSlug}
          module={module}
          initial={settings.preferences}
        />
      </ApiProvider>
    </>
  );
}
