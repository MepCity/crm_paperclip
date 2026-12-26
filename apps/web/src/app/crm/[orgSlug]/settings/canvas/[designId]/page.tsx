import { isAppError } from "@crm/core/errors";
import { notFound, redirect } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireOwnModule } from "@/lib/access/own-module";
import { ApiProvider } from "@/lib/api/client/provider";
import { getCanvas } from "@/lib/canvas";
import { canvasSettings, designLayouts, designPeople } from "@/lib/canvas-page";
import { titleMetadata } from "@/lib/page-language";
import { OpenDesign } from "@/modules/canvas/open-editor";

export const generateMetadata = titleMetadata("canvas.title");

export default async function CanvasDesignPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; designId: string }>;
  searchParams: Promise<{ rule?: string | string[]; mode?: string; view?: string }>;
}) {
  const [{ orgSlug, designId }, { rule, mode, view }] = await Promise.all([params, searchParams]);
  const { ctx, modules } = await canvasSettings(orgSlug);
  const [design, people, t, layouts, initialViews] = await Promise.all([
    getCanvas()
      .get(ctx, designId)
      .catch((error) => {
        if (
          isAppError(error) &&
          ["not_found", "forbidden", "permission_denied"].includes(error.code)
        )
          notFound();
        throw error;
      }),
    designPeople(ctx),
    getUiTranslations(),
    modules ? designLayouts(ctx) : [],
    modules && (mode === "mapping" || mode === "associate")
      ? getCanvas()
          .templateViews(ctx, designId)
          .catch((error) => {
            if (
              isAppError(error) &&
              ["not_found", "forbidden", "permission_denied"].includes(error.code)
            )
              return undefined;
            throw error;
          })
      : undefined,
  ]);
  if (design.orphaned) notFound();
  if (design.kind !== "home") await requireOwnModule(ctx, design.module);
  if (design.templateId)
    redirect(`/crm/${orgSlug}/settings/canvas/${design.templateId}?mode=mapping&view=${design.id}`);
  return (
    <>
      <PageTitle title={t("canvas.title")} />
      <ApiProvider key={orgSlug} orgSlug={orgSlug}>
        <OpenDesign
          orgSlug={orgSlug}
          design={design}
          people={people}
          layouts={layouts}
          mode={mode}
          initialView={view}
          initialViews={initialViews}
          openRule={typeof rule === "string" ? rule : undefined}
        />
      </ApiProvider>
    </>
  );
}
