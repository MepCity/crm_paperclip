import { listMembers } from "@crm/core";
import { profileChoices } from "@crm/core/access";
import { isAppError } from "@crm/core/errors";
import { isFunctionAdmin } from "@crm/core/functions";
import { emptyKiosk, kioskModules } from "@crm/core/kiosks/model";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireOwnModule } from "@/lib/access/own-module";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { getFunctions } from "@/lib/functions";
import { getKioskSetup } from "@/lib/kiosks";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { shellPageTitle } from "@/lib/shell-page-title";
import { KioskEditor } from "@/modules/kiosks/kiosk-editor";
import { kioskPlaces } from "@/server/custom-actions/kiosk-places";

export const generateMetadata = titleMetadata("kiosks.title");

export default async function KioskPage({
  params,
}: {
  params: Promise<{ orgSlug: string; kioskId: string }>;
}) {
  const { orgSlug, kioskId } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const setup = getKioskSetup();
  const kiosk = await setup.get(ctx, kioskId).catch((error: unknown) => {
    if (isAppError(error) && error.code === "not_found") notFound();
    throw error;
  });
  const records = getRecordService(ctx);
  const modules = kioskModules(kiosk.draft ?? kiosk.published ?? emptyKiosk(), kiosk.module);
  for (const module of modules) await requireOwnModule(ctx, module);
  const [places, members, profiles, fields, functions] = await Promise.all([
    kioskPlaces(ctx, kiosk),
    listMembers(ctx),
    profileChoices(ctx),
    Promise.all(
      modules.map(async (name) => [name, (await records.getModule(name)).fields] as const),
    ),
    isFunctionAdmin(ctx).then((admin) => (admin ? getFunctions().kioskChoices(ctx) : null)),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ApiProvider key={orgSlug} orgSlug={orgSlug}>
        <KioskEditor
          key={kiosk.id}
          orgSlug={orgSlug}
          kiosk={kiosk}
          places={places}
          fields={Object.fromEntries(fields)}
          users={members.map(({ userId, name, email }) => ({ id: userId, name: name || email }))}
          profiles={profiles
            .filter(({ kind }) => kind !== "administrator")
            .map(({ id, name }) => ({ id, name }))}
          functions={functions}
        />
      </ApiProvider>
    </>
  );
}
