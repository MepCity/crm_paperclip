import type { LayoutDefinition } from "@crm/core/customization";
import { PageTitle } from "@/components/shell/page-title";
import { requireModuleConfiguration } from "@/lib/access/settings-gate";
import { getCustomizationService } from "@/lib/customization";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { defaultLayoutRow, type LayoutEditorData } from "@/modules/settings-modules/layouts-model";
import { LayoutsScreen } from "@/modules/settings-modules/layouts-screen";
import { loadFieldEditor } from "@/modules/settings-modules/load-editor";
import { requireSettingsModule } from "@/modules/settings-modules/require-module";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ModuleLayoutsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; module: string }>;
  searchParams: Promise<{ edit?: string | string[] }>;
}) {
  const { orgSlug, module } = await params;
  const ctx = await requireModuleConfiguration(orgSlug, decodeURIComponent(module));
  const name = await requireSettingsModule(ctx, module);

  let editor: LayoutEditorData | undefined;
  let layouts: readonly LayoutDefinition[] | undefined;
  if ((await getCustomizationService(ctx).prepare()).capabilities(name).layouts) {
    const loaded = await loadFieldEditor(ctx, name);
    editor = loaded.editor;
    layouts = loaded.effective.layouts;
  }

  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <LayoutsScreen
        orgSlug={orgSlug}
        module={name}
        rows={layouts?.map((layout) => ({
          ...defaultLayoutRow(),
          id: layout.id,
          name:
            layout.isDefault && ["Default", "Standard"].includes(layout.label)
              ? "Standard"
              : layout.label,
        }))}
        layouts={layouts}
        editor={editor}
        startEditing={(await searchParams).edit === "1"}
      />
    </>
  );
}
