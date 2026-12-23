import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getCustomizationService } from "@/lib/customization";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { shellPageTitle } from "@/lib/shell-page-title";
import type { FieldEditorData } from "@/modules/settings-modules/fields-editor";
import {
  type FieldRow,
  fieldRowsFromMetadata,
  isAllowedSettingsModule,
  typeLabel,
} from "@/modules/settings-modules/fields-model";
import { FieldsScreen } from "@/modules/settings-modules/fields-screen";
import { loadFieldEditor } from "@/modules/settings-modules/load-editor";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ModuleFieldsPage({
  params,
}: {
  params: Promise<{ orgSlug: string; module: string }>;
}) {
  const { orgSlug, module } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const name = decodeURIComponent(module);
  if (!isAllowedSettingsModule(name)) notFound();
  const meta = await getRecordService(ctx).getModule(name);
  let editor: FieldEditorData | undefined;
  let editorRows: FieldRow[] | undefined;
  if ((await getCustomizationService(ctx).prepare()).capabilities(name).fields) {
    const { effective, editor: loaded } = await loadFieldEditor(ctx, name);
    const layout = loaded?.layout;
    if (layout) {
      const placed = new Set(layout.sections.flatMap((s) => s.columns.flat()));
      const row = (f: (typeof effective.fields)[number]): FieldRow => ({
        id: f.id,
        apiName: f.apiName,
        label: f.label,
        dataType: typeLabel(f),
        custom: !f.id.startsWith("field:"),
        placed: placed.has(f.id),
      });
      editorRows = effective.fields.filter((f) => f.lifecycle === "active").map(row);
      editor = loaded;
    }
  }
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <FieldsScreen
        orgSlug={orgSlug}
        module={name}
        rows={editorRows ?? fieldRowsFromMetadata(meta)}
        editor={editor}
      />
    </>
  );
}
