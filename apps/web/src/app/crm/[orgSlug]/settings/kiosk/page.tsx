import { listMembers } from "@crm/core";
import { PageTitle } from "@/components/shell/page-title";
import { ofOpenModules } from "@/lib/access/own-module";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getKioskSetup } from "@/lib/kiosks";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { KioskList } from "@/modules/kiosks/kiosk-list";

export const generateMetadata = titleMetadata("kiosks.title");

export default async function KiosksPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ orgSlug }, { create, module }] = await Promise.all([params, searchParams]);
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const [kiosks, members] = await Promise.all([
    ofOpenModules(ctx, getKioskSetup().list(ctx)),
    listMembers(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <KioskList
        orgSlug={orgSlug}
        kiosks={kiosks.map(({ draft: _draft, published, uses, ...kiosk }) => ({
          ...kiosk,
          published: published !== null,
          uses,
        }))}
        createFor={create && typeof module === "string" ? module : undefined}
        members={members.map(({ userId, name }) => ({ id: userId, name }))}
      />
    </>
  );
}
