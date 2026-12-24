import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireOwnModule } from "@/lib/access/own-module";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { getCanvas } from "@/lib/canvas";
import { designPeople } from "@/lib/canvas-page";
import { titleMetadata } from "@/lib/page-language";
import { OpenDesign } from "@/modules/canvas/open-editor";

export const generateMetadata = titleMetadata("canvas.title");

export default async function CanvasDesignPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; designId: string }>;
  searchParams: Promise<{ rule?: string | string[] }>;
}) {
  const [{ orgSlug, designId }, { rule }] = await Promise.all([params, searchParams]);
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const [design, people, t] = await Promise.all([
    getCanvas()
      .get(ctx, designId)
      .catch((error) => {
        if (isAppError(error) && error.code === "not_found") notFound();
        throw error;
      }),
    designPeople(ctx),
    getUiTranslations(),
  ]);
  if (design.orphaned) notFound();
  await requireOwnModule(ctx, design.module);
  return (
    <>
      <PageTitle title={t("canvas.title")} />
      <ApiProvider key={orgSlug} orgSlug={orgSlug}>
        <OpenDesign
          orgSlug={orgSlug}
          design={design}
          people={people}
          openRule={typeof rule === "string" ? rule : undefined}
        />
      </ApiProvider>
    </>
  );
}
