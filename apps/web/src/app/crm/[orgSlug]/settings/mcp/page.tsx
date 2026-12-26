import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { McpSettingsScreen } from "@/modules/mcp/mcp-settings-screen";
import { readMcpPage } from "@/server/mcp/page";

export const generateMetadata = titleMetadata("mcp.title");

export default async function McpSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const data = await readMcpPage(await requireOrgContext((await params).orgSlug), true);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <McpSettingsScreen {...data} />
    </>
  );
}
