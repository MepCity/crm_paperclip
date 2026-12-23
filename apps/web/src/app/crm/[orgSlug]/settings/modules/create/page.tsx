import { profileChoices } from "@crm/core/access";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { CreateModuleScreen } from "@/modules/settings-modules/create-module-screen";

export const generateMetadata = titleMetadata("shell.settings");

/** Nothing is stored before Save, so leaving the page leaves nothing behind. */
export default async function CreateModulePage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ moduleType?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const { moduleType = "custom" } = await searchParams;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  if (moduleType !== "custom") notFound();
  const profiles = (await profileChoices(ctx)).map(({ id, name, kind }) => ({ id, name, kind }));
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <CreateModuleScreen orgSlug={orgSlug} profiles={profiles} />
    </>
  );
}
