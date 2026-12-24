import { sandboxChanges } from "@crm/core/sandbox";
import { PageTitle } from "@/components/shell/page-title";
import { requireFound } from "@/lib/access/require-found";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ChangeSet } from "@/modules/sandbox/change-set";
import { InsideSandbox } from "@/modules/sandbox/inside-sandbox";

export const generateMetadata = titleMetadata("dataAdmin.sandbox.changeSet");

export default async function ChangeSetPage({
  params,
}: {
  params: Promise<{ orgSlug: string; sandboxId: string }>;
}) {
  const { orgSlug, sandboxId } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageSandbox");
  if (ctx.sandboxOf) return <InsideSandbox />;
  await requireFound(sandboxId, (id) => sandboxChanges(ctx, id));
  const { sandbox, changes } = await sandboxChanges(ctx, sandboxId);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ChangeSet orgSlug={orgSlug} sandbox={sandbox} changes={changes} />
    </>
  );
}
