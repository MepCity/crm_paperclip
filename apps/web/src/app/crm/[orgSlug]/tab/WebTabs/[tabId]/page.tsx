import { frameSandbox } from "@crm/core/web-tabs";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireFound } from "@/lib/access/require-found";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { getUiComponents } from "@/lib/ui-components";
import { appOrigin, getWebTabs } from "@/lib/web-tabs";
import { WebTabWidget } from "@/modules/client-code/offered-widgets";
import { ComponentTab } from "@/modules/ui-builder/component-host";
import { WebTabView } from "@/modules/web-tabs/web-tab-view";

export const generateMetadata = titleMetadata("webTabs.title");

export default async function WebTabPage({
  params,
}: {
  params: Promise<{ orgSlug: string; tabId: string }>;
}) {
  const { orgSlug, tabId } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const component = (await getUiComponents().tabs(ctx)).find(({ id }) => id === tabId);
  if (component)
    return (
      <>
        <PageTitle title={component.name} />
        <ComponentTab key={tabId} orgSlug={orgSlug} id={tabId} name={component.name} />
      </>
    );
  await requireFound(tabId, (id) => getWebTabs().open(ctx, id));
  const { name, url, widgetId, componentId } = await getWebTabs().open(ctx, tabId);
  if (componentId)
    return (
      <>
        <PageTitle title={name} />
        <ComponentTab key={tabId} orgSlug={orgSlug} id={tabId} name={name} from="web_tab" />
      </>
    );
  if (widgetId)
    return (
      <>
        <PageTitle title={name} />
        <WebTabWidget key={tabId} orgSlug={orgSlug} widgetId={widgetId} name={name} />
      </>
    );
  const origin = appOrigin();
  const sandbox = frameSandbox(url, { origin });
  if (sandbox === null) notFound();
  return (
    <>
      <PageTitle title={name} />
      <WebTabView
        key={tabId}
        orgSlug={orgSlug}
        id={tabId}
        name={name}
        address={url}
        sandbox={sandbox}
        mixed={origin.startsWith("https:") && url.toLowerCase().startsWith("http:")}
      />
    </>
  );
}
