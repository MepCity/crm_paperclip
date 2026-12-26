import {
  CANVAS_KINDS,
  type CanvasPlace,
  hasCanvasLayout,
  LIST_STYLES,
} from "@crm/core/canvas/model";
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
  const [{ orgSlug }, { kind: requestedKind, module, style, layout: requestedLayout }] =
    await Promise.all([params, searchParams]);
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const [layouts, people, t] = await Promise.all([
    designLayouts(ctx),
    designPeople(ctx),
    getUiTranslations(),
  ]);
  const layout = layouts.find((item) => item.module === module);
  const listStyle = LIST_STYLES.find((id) => id === style) ?? "custom";
  const kind = CANVAS_KINDS.find((item) => item === requestedKind);
  if (
    !layout ||
    !kind ||
    (hasCanvasLayout(kind) && requestedLayout && requestedLayout !== layout.layoutId)
  )
    notFound();
  const place: CanvasPlace = {
    kind,
    module: layout.module,
    layoutId: hasCanvasLayout(kind) ? layout.layoutId : null,
    listStyle: kind === "list" ? listStyle : null,
  };
  return (
    <>
      <PageTitle title={t("canvas.title")} />
      <ApiProvider key={orgSlug} orgSlug={orgSlug}>
        <NewDesign orgSlug={orgSlug} place={place} people={people} />
      </ApiProvider>
    </>
  );
}
