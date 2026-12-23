import { listMembers } from "@crm/core";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getKioskSetup } from "@/lib/kiosks";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { KioskList } from "@/modules/kiosks/kiosk-list";

export const generateMetadata = titleMetadata("kiosks.title");

export default async function KiosksPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const [kiosks, members] = await Promise.all([getKioskSetup().list(ctx), listMembers(ctx)]);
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
        members={members.map(({ userId, name }) => ({ id: userId, name }))}
      />
    </>
  );
}
