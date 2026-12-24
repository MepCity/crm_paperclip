import { listProfiles } from "@crm/core/access";
import { maskableModules, maskingSettings } from "@crm/core/masking";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { FieldMaskingScreen } from "@/modules/field-masking/field-masking-screen";
import { InsideSandbox } from "@/modules/sandbox/inside-sandbox";

export const generateMetadata = titleMetadata("settings.fieldMasking.title");

export default async function FieldMaskingPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  if (ctx.sandboxOf) return <InsideSandbox />;
  const [settings, modules, profiles] = await Promise.all([
    maskingSettings(ctx),
    maskableModules(ctx),
    listProfiles(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <FieldMaskingScreen
        orgSlug={orgSlug}
        initial={settings}
        modules={modules}
        profiles={profiles.map(({ id, name }) => ({ id, name }))}
      />
    </>
  );
}
