import { listProfiles } from "@crm/core/access";
import type { ModuleApiName } from "@crm/core/records";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { ofOpenModules } from "@/lib/access/own-module";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getCanvas } from "@/lib/canvas";
import { designLayouts, designPeople } from "@/lib/canvas-page";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { CanvasHome } from "@/modules/canvas/canvas-home";
import { homeTab } from "@/modules/canvas/home-tabs";

export const generateMetadata = titleMetadata("canvas.title");

export default async function CanvasPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ tab?: string | string[]; rules?: string }>;
}) {
  const [{ orgSlug }, { tab, rules: rulesOpen }] = await Promise.all([params, searchParams]);
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const [designs, rules, layouts, profiles, people, t] = await Promise.all([
    ofOpenModules(ctx, getCanvas().list(ctx)),
    getCanvas().rules(ctx),
    designLayouts(ctx),
    listProfiles(ctx),
    designPeople(ctx),
    getUiTranslations(),
  ]);
  const modules = new Map(designs.map((design) => [design.id, design.module]));
  const records = getRecordService(ctx);
  const labels = new Map(
    await Promise.all(
      [...new Set(rules.flatMap((rule) => modules.get(rule.designId) ?? []))].map(
        async (module) =>
          [
            module,
            await records
              .getModule(module as ModuleApiName)
              .then(({ fields }) => new Map(fields.map((field) => [field.apiName, field.label])))
              .catch(() => new Map<string, string>()),
          ] as const,
      ),
    ),
  );
  return (
    <>
      <PageTitle title={t("canvas.title")} />
      <CanvasHome
        orgSlug={orgSlug}
        designs={designs}
        rules={rules
          .filter((rule) => modules.has(rule.designId))
          .map((rule) => ({
            ...rule,
            fields: rule.fields.map(
              (name) => labels.get(modules.get(rule.designId) ?? "")?.get(name) ?? name,
            ),
          }))}
        layouts={layouts}
        profiles={profiles.map(({ id, name }) => ({ id, name }))}
        people={people}
        tab={homeTab(tab)}
        showRules={rulesOpen === "1" || tab === "rules"}
      />
    </>
  );
}
