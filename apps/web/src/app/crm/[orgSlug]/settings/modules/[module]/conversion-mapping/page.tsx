import { offeredFields } from "@crm/core/apps";
import { schemaRevision } from "@crm/core/customization";
import { conversionFits } from "@crm/core/records/conversion-fit";
import { leadConvertMapping } from "@crm/core/records/fixture/convert-mapping";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getCustomizationService } from "@/lib/customization";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import {
  CONVERSION_TARGETS,
  type MappedField,
} from "@/modules/settings-modules/conversion-mapping";
import { ConversionMappingScreen } from "@/modules/settings-modules/conversion-mapping-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ConversionMappingPage({
  params,
}: {
  params: Promise<{ orgSlug: string; module: string }>;
}) {
  const { orgSlug, module } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  if (
    module !== "Leads" ||
    !(await getCustomizationService(ctx).prepare()).capabilities("Leads").fields
  )
    notFound();
  const port = fixtureCustomizationPort();
  const { conversionMapping } = await port.readEffective(ctx.orgId, "Leads");
  const read = async (name: string) => {
    const effective = await port.readEffective(ctx.orgId, name);
    const active = effective.fields.filter((f) => f.lifecycle === "active");
    return { effective, fields: await offeredFields(ctx, name, active, conversionMapping) };
  };
  const leads = await read("Leads");
  const targets = await Promise.all(
    CONVERSION_TARGETS.map(async (name) => {
      const { fields } = await read(name);
      return {
        module: name,
        defaults: leadConvertMapping[name] as Record<string, string>,
        custom: leads.effective.conversionMapping?.[name] ?? {},
        fields: fields.filter((field) => !field.readOnly).map(mapped),
        fits: Object.fromEntries(
          leads.fields.map((source) => [
            source.apiName,
            fields
              .filter((field) => !field.readOnly && conversionFits(source, field))
              .map((field) => field.apiName),
          ]),
        ),
      };
    }),
  );
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ConversionMappingScreen
        orgSlug={orgSlug}
        revision={schemaRevision(leads.effective)}
        leadFields={leads.fields.map(mapped)}
        targets={targets}
      />
    </>
  );
}

const mapped = (field: { id: string; apiName: string; label: string }): MappedField => ({
  apiName: field.apiName,
  label: field.label,
  custom: !field.id.startsWith("field:"),
});
