import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireModuleConfiguration } from "@/lib/access/settings-gate";
import { getCustomizationService } from "@/lib/customization";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadRulesPage } from "@/modules/settings-modules/load-rules";
import { MapDependencyScreen } from "@/modules/settings-modules/map-dependency-screen";
import { requireSettingsModule } from "@/modules/settings-modules/require-module";

export const generateMetadata = titleMetadata("shell.settings");

export default async function MapDependencyPage({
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
      <MapDependencyScreen
        orgSlug={orgSlug}
        module={name}
        data={{
          ...page,
          dependencies: effective.fieldDependencies.map((dependency) => ({
            ...dependency,
            parent: apiName(dependency.parent),
            child: apiName(dependency.child),
          })),
        }}
      />
    </>
  );
}
