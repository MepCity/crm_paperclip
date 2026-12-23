import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { getUiComponents } from "@/lib/ui-components";
import { loadUsers } from "@/modules/automation-rules/load";
import { ComponentList } from "@/modules/ui-builder/component-list";

export const generateMetadata = titleMetadata("uiBuilder.title");

export default async function UiBuilderPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const [components, users] = await Promise.all([getUiComponents().list(ctx), loadUsers(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ComponentList orgSlug={orgSlug} components={components} users={users} />
    </>
  );
}
