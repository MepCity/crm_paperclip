import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { saveCustomButton } from "@/lib/custom-actions/actions";
import { loadButtonSettings, requireModuleSettings } from "@/lib/custom-actions/load";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ButtonForm } from "@/modules/custom-actions/button-form";
import { customButtons } from "@/server/custom-actions/service";

export const generateMetadata = titleMetadata("shell.settings");

export default async function EditCustomButtonPage({
  params,
}: {
  params: Promise<{ orgSlug: string; module: string; buttonId: string }>;
}) {
  const { orgSlug, module: segment, buttonId } = await params;
  const { ctx, module } = await requireModuleSettings(orgSlug, segment);
  const [data, buttons] = await Promise.all([
    loadButtonSettings(ctx, module),
    customButtons().list(ctx, module),
  ]);
  const button = buttons.find(({ id }) => id === buttonId);
  if (!button) notFound();
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ButtonForm
        orgSlug={orgSlug}
        module={module}
        data={data}
        button={button}
        save={saveCustomButton.bind(null, orgSlug, module)}
      />
    </>
  );
}
