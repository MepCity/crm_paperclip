import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { territories } from "@/lib/territories";
import { loadUsers } from "@/modules/automation-rules/load";
import { TerritoryEditor } from "@/modules/territories/territory-editor";
import { requireAccessManager } from "@/server/access/page-gate";

export const generateMetadata = titleMetadata("territories.title");

export default async function TerritoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; territoryId: string }>;
  searchParams: Promise<{ parent?: string | string[] }>;
}) {
  const { orgSlug, territoryId } = await params;
  const { parent } = await searchParams;
  const ctx = await requireAccessManager(orgSlug);
  const service = territories(ctx);
  const { settings, territories: all } = await service.overview();
  const territory = all.find(({ id }) => id === territoryId);
  if (!settings?.active || (!territory && territoryId !== "new")) notFound();
  const [users, Accounts, Leads, Deals] = await Promise.all([
    loadUsers(ctx),
    service.ruleFields("Accounts"),
    service.ruleFields("Leads"),
    service.ruleFields("Deals"),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <TerritoryEditor
        key={territoryId}
        orgSlug={orgSlug}
        territory={territory}
        parentId={all.find(({ id }) => id === parent)?.id ?? null}
        territories={all}
        settings={settings}
        fields={{ Accounts, Leads, Deals }}
        users={users}
      />
    </>
  );
}
