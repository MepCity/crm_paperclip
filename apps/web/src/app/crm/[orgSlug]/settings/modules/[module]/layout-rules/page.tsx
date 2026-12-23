import { renameCriteria } from "@crm/core/records/validation-rules";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getCustomizationService } from "@/lib/customization";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { isAllowedSettingsModule } from "@/modules/settings-modules/fields-model";
import { LayoutRulesScreen } from "@/modules/settings-modules/layout-rules-screen";
import { loadRulesPage } from "@/modules/settings-modules/load-rules";

export const generateMetadata = titleMetadata("shell.settings");

export default async function LayoutRulesPage({
  params,
}: {
  params: Promise<{ orgSlug: string; module: string }>;
}) {
  const { orgSlug, module } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const name = decodeURIComponent(module);
  if (!isAllowedSettingsModule(name)) notFound();
  if (!(await getCustomizationService(ctx).prepare()).capabilities(name).fields) notFound();
  const { effective, page, name: apiName } = await loadRulesPage(ctx, name);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <LayoutRulesScreen
        orgSlug={orgSlug}
        module={name}
        data={{
          ...page,
          sections: (effective.layouts[0]?.sections ?? []).map((section) => ({
            id: section.id,
            label: section.label,
            fields: section.fields.map(apiName),
          })),
          rules: effective.layoutRules.map((rule) => ({
            ...rule,
            primaryField: apiName(rule.primaryField),
            conditions: rule.conditions.map((condition) => ({
              criteria: renameCriteria(condition.criteria, apiName),
              showFields: condition.showFields.map(apiName),
              showSections: condition.showSections,
              requireFields: condition.requireFields.map(apiName),
            })),
          })),
        }}
      />
    </>
  );
}
