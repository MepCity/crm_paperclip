import { type CanvasPlace, LIST_STYLES } from "@crm/core/canvas/model";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { designLayouts, designPeople } from "@/lib/canvas-page";
import { titleMetadata } from "@/lib/page-language";
import { NewDesign } from "@/modules/canvas/open-editor";

export const generateMetadata = titleMetadata("canvas.title");

export default async function NewCanvasPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ orgSlug }, { kind, module, style }] = await Promise.all([params, searchParams]);
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const [layouts, people, t] = await Promise.all([
    designLayouts(ctx),
    designPeople(ctx),
    getUiTranslations(),
  ]);
  const layout = layouts.find((item) => item.module === module);
  const listStyle = LIST_STYLES.find((id) => id === style) ?? "custom";
  if (!layout || (kind !== "detail" && kind !== "list")) notFound();
  const place: CanvasPlace =
    kind === "detail"
      ? { kind, module: layout.module, layoutId: layout.layoutId, listStyle: null }
      : { kind, module: layout.module, layoutId: null, listStyle };
  return (
    <>
      <PageTitle title={t("canvas.title")} />
      <ApiProvider key={orgSlug} orgSlug={orgSlug}>
        <NewDesign orgSlug={orgSlug} place={place} people={people} />
      </ApiProvider>
    </>
  );
}
