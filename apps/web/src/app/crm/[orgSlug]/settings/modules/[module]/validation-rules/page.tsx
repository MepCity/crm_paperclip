import { renameCriteria } from "@crm/core/records/validation-rules";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireModuleConfiguration } from "@/lib/access/settings-gate";
import { getCustomizationService } from "@/lib/customization";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadRulesPage } from "@/modules/settings-modules/load-rules";
import { requireSettingsModule } from "@/modules/settings-modules/require-module";
import { ValidationRulesScreen } from "@/modules/settings-modules/validation-rules-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ValidationRulesPage({
  params,
}: {
  params: Promise<{ orgSlug: string; module: string }>;
}) {
  const { orgSlug, module } = await params;
  const ctx = await requireModuleConfiguration(orgSlug, decodeURIComponent(module));
  const name = await requireSettingsModule(ctx, module);
  if (!(await getCustomizationService(ctx).prepare()).capabilities(name).fields) notFound();
  const { effective, page, name: apiName } = await loadRulesPage(ctx, name);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ValidationRulesScreen
        orgSlug={orgSlug}
        module={name}
        data={{
          ...page,
          rules: effective.validationRules.map((rule) => ({
            ...rule,
            field: apiName(rule.field),
            criteria: renameCriteria(rule.criteria, apiName),
          })),
        }}
      />
    </>
  );
}
