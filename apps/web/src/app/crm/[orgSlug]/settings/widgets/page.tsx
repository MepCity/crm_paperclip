import { clientCodeEnabled } from "@crm/core/client-code";
import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { getWidgets } from "@/lib/client-code";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { appOrigin } from "@/lib/web-tabs";
import { loadUsers } from "@/modules/automation-rules/load";
import { WidgetList } from "@/modules/client-code/widget-list";

export const generateMetadata = titleMetadata("shell.settings");

export default async function WidgetsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const [widgets, users, enabled] = await Promise.all([
    getWidgets().list(ctx),
    loadUsers(ctx),
    clientCodeEnabled(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <WidgetList
        orgSlug={orgSlug}
        widgets={widgets}
        users={users}
        enabled={enabled}
        sdk={`${appOrigin()}/widget-sdk/v1.js`}
      />
    </>
  );
}
