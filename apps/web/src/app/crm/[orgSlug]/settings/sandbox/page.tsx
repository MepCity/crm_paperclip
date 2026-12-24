import { listMembers, userNameMap } from "@crm/core";
import {
  deploymentHistory,
  listSandboxes,
  sandboxChanges,
  sandboxChoices,
} from "@crm/core/sandbox";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { InsideSandbox } from "@/modules/sandbox/inside-sandbox";
import { type ListedSandbox, SandboxScreen } from "@/modules/sandbox/sandbox-screen";

export const generateMetadata = titleMetadata("dataAdmin.sandbox.title");

export default async function SandboxPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageSandbox");
  if (ctx.sandboxOf) return <InsideSandbox />;
  const [stored, choices, history, members, names] = await Promise.all([
    listSandboxes(ctx),
    sandboxChoices(ctx),
    deploymentHistory(ctx),
    listMembers(ctx),
    userNameMap(ctx),
  ]);
  const sandboxes: ListedSandbox[] = [];
  for (const sandbox of stored)
    sandboxes.push({
      ...sandbox,
      changes: (await sandboxChanges(ctx, sandbox.id)).changes.length,
    });
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SandboxScreen
        orgSlug={orgSlug}
        userId={ctx.userId}
        sandboxes={sandboxes}
        choices={choices}
        members={members.map(({ userId, name }) => ({ id: userId, name }))}
        names={Object.fromEntries(names)}
        history={history}
      />
    </>
  );
}
