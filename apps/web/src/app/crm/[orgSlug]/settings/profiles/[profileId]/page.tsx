import { getProfile } from "@crm/core/access";
import { PageTitle } from "@/components/shell/page-title";
import { requireFound } from "@/lib/access/require-found";
import { requireOrgContext } from "@/lib/session";
import { shellPageMetadata, shellPageTitle } from "@/lib/shell-page-title";
import { ProfileDetailScreen } from "@/modules/settings-access/profile-detail-screen";
import { AccessPage, canManageAccess } from "@/server/access/page-gate";

export const metadata = shellPageMetadata(shellPageTitle.settings);

export default async function ProfileDetailPage({
  params,
}: {
  params: Promise<{ orgSlug: string; profileId: string }>;
}) {
  const { orgSlug, profileId } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if (await canManageAccess(orgSlug)) await requireFound(profileId, (key) => getProfile(ctx, key));
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <AccessPage orgSlug={orgSlug}>
        <ProfileDetailScreen orgSlug={orgSlug} profileId={profileId} />
      </AccessPage>
    </>
  );
}
