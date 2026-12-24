import { listPathFinders } from "@crm/core/path-finder";
import { PageTitle } from "@/components/shell/page-title";
import { requireFeatureView } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { PathFinderList } from "@/modules/path-finder/path-finder-list";

export const generateMetadata = titleMetadata("shell.settings");

export default async function PathFinderPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireFeatureView(orgSlug, "journeys");
  return (
    <>
      <PageTitle title="PathFinder" />
      <PathFinderList
        orgSlug={orgSlug}
        finders={(await listPathFinders(ctx)).map(({ stages: _stages, ...finder }) => finder)}
      />
    </>
  );
}
