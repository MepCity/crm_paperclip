import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { McpScreen } from "@/modules/mcp/mcp-screen";
import { readMcpPage } from "@/server/mcp/page";

export const generateMetadata = titleMetadata("mcp.title");

/** The same page as in the menu, among the settings for developers. */
export default async function McpSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const data = await readMcpPage(await requireOrgContext((await params).orgSlug));
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <McpScreen {...data} />
    </>
  );
}
