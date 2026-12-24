import type { ModuleMetadata, RecordData } from "@crm/core/records";
import type { BusinessCardField } from "@/components/records/detail/business-card";

type CardBuilder = (module: ModuleMetadata, record: RecordData) => readonly BusinessCardField[];

/**
 * The fields of the business card. A customized card shows exactly the chosen fields, in the
 * chosen order; the module still draws the ones it knows, with their call button or suffix.
 */
export function businessCardFields(
  build: CardBuilder,
  module: ModuleMetadata,
  record: RecordData,
): readonly BusinessCardField[] {
  if (!module.businessCard) return build(module, record);
  const names = module.businessCardFields;
  if (!module.businessCard.shown || !names.length) return [];
  const own = new Map(build(module, record).map((entry) => [entry.field.apiName, entry]));
  return names.flatMap((name) => {
    const known = own.get(name);
    if (known) return [known];
    const field = module.fields.find((candidate) => candidate.apiName === name);
    return field?.views.view && Object.hasOwn(record.fields, name)
      ? [{ field, value: record.fields[name] ?? null }]
      : [];
  });
}
