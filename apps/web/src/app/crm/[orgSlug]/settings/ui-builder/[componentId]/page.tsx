import { profileChoices } from "@crm/core/access";
import { NotFoundError } from "@crm/core/errors";
import { listQueries } from "@crm/core/queries";
import { columnKey, parseQuery } from "@crm/core/queries/language";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { getUiComponents } from "@/lib/ui-components";
import { loadUsers } from "@/modules/automation-rules/load";
import { ComponentEditor } from "@/modules/ui-builder/component-editor";

export const generateMetadata = titleMetadata("uiBuilder.title");

export default async function ComponentPage({
  params,
}: {
  params: Promise<{ orgSlug: string; componentId: string }>;
}) {
  const { orgSlug, componentId } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const component = await getUiComponents()
    .get(ctx, componentId)
    .catch((error: unknown) => {
      if (error instanceof NotFoundError) notFound();
      throw error;
    });
  const [places, queries, users, profiles] = await Promise.all([
    getUiComponents().places(ctx, componentId),
    listQueries(ctx),
    loadUsers(ctx),
    profileChoices(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ApiProvider key={orgSlug} orgSlug={orgSlug}>
        <ComponentEditor
          key={component.id}
          orgSlug={orgSlug}
          component={component}
          places={places}
          stored={queries.map(({ apiName, name, text }) => {
            const { params: wanted, columns } = parseQuery(text);
            return { apiName, name, params: wanted, columns: columns.map(columnKey) };
          })}
          users={users}
          profiles={profiles
            .filter(({ kind }) => kind !== "administrator")
            .map(({ id, name }) => ({ id, name }))}
        />
      </ApiProvider>
    </>
  );
}
