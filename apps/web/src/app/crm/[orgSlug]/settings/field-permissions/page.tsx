import { closedModules } from "@crm/core/access";
import { OWNED_MODULES } from "@crm/core/access/catalogue";
import { offeredFields } from "@crm/core/apps";
import { readFixtureModuleProjection } from "@crm/core/records/fixture/metadata-projection";
import { sharedMadeModules } from "@crm/core/records/made";
import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import {
  type FieldInfo,
  FieldPermissionsScreen,
} from "@/modules/settings-access/field-permissions-screen";
import { settingsModuleOf } from "@/modules/settings-modules/fields-model";
import { AccessPage, canManageAccess } from "@/server/access/page-gate";

export const generateMetadata = titleMetadata("shell.settings");

export default async function FieldPermissionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ module?: string | string[] }>;
}) {
  const { module: initialModule } = await searchParams;
  const { orgSlug } = await params;
  const org = await requireOrgContext(orgSlug);
  const fieldsByModule: Record<string, FieldInfo[]> = {};
  if (await canManageAccess(orgSlug)) {
    const closed = await closedModules(org);
    for (const module of [...OWNED_MODULES, ...(await sharedMadeModules(org))]) {
      if (closed.has(module)) continue;
      try {
        const projection = await readFixtureModuleProjection(
          org.orgId,
          settingsModuleOf(module) ?? module,
        );
        fieldsByModule[module] = (await offeredFields(org, module, projection.fields)).map(
          (field) => ({
            apiName: field.apiName,
            label: field.label,
            required: field.required,
          }),
        );
      } catch {
        fieldsByModule[module] = [];
      }
    }
  }
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <AccessPage orgSlug={orgSlug}>
        <FieldPermissionsScreen
          orgSlug={orgSlug}
          fieldsByModule={fieldsByModule}
          initialModule={String(initialModule ?? "")}
        />
      </AccessPage>
    </>
  );
}
