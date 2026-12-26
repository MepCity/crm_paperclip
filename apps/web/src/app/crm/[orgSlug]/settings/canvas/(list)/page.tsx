import { listProfiles } from "@crm/core/access";
import type { ModuleApiName } from "@crm/core/records";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { ofOpenModules } from "@/lib/access/own-module";
import { getCanvas } from "@/lib/canvas";
import { canvasSettings, designLayouts, designPeople } from "@/lib/canvas-page";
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
  const { ctx, modules: managesModules, home } = await canvasSettings(orgSlug);
  const [moduleDesigns, homeDesigns, rules, layouts, profiles, people, t] = await Promise.all([
    managesModules ? ofOpenModules(ctx, getCanvas().list(ctx)) : [],
    home ? getCanvas().list(ctx, "home") : [],
    managesModules && (rulesOpen === "1" || tab === "rules") ? getCanvas().rules(ctx) : [],
    managesModules ? designLayouts(ctx) : [],
    managesModules ? listProfiles(ctx) : [],
    designPeople(ctx),
    getUiTranslations(),
  ]);
  const designs = [...moduleDesigns, ...homeDesigns];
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
        managesModules={managesModules}
        managesHome={home}
        showRules={managesModules && (rulesOpen === "1" || tab === "rules")}
      />
    </>
  );
}
