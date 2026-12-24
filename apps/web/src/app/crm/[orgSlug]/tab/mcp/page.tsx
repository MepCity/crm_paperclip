import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { McpScreen } from "@/modules/mcp/mcp-screen";
import { readMcpPage } from "@/server/mcp/page";

export const generateMetadata = titleMetadata("mcp.title");

export default async function McpPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const data = await readMcpPage(await requireOrgContext((await params).orgSlug));
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("mcp.title")} />
      <McpScreen {...data} />
    </>
  );
}
