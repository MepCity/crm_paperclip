import { type OrgContext, storedNames, userNameMap } from "@crm/core";
import {
  type ButtonSource,
  createCustomButtonService,
  createCustomLinkService,
} from "@crm/core/custom-actions";
import { enabledKiosks } from "@crm/core/kiosks";
import {
  type FieldDefinition,
  type FieldValue,
  linkedRefs,
  type RecordData,
} from "@crm/core/records";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { loadOrganizationFormat } from "@/lib/format-settings";
import { buttonFunctions } from "@/lib/functions";
import { getKioskRunner, getKioskSetup } from "@/lib/kiosks";
import { getRecordService } from "@/lib/records";
import { valueText } from "@/lib/records/value-text";
import { getUiComponents } from "@/lib/ui-components";
import { getWebTabs } from "@/lib/web-tabs";
import { isMergeField, linkedName } from "@/server/mail/templates";

/** The record's own id can be used in every module, whether or not it is listed as a field. */
export const RECORD_ID = "id";

/** Fields of a module that make sense in an address. */
export async function addressFieldsOf(orgId: string, module: string) {
  const { fields } = await fixtureCustomizationPort().readEffective(orgId, module);
  return fields.filter(
    (field) => field.lifecycle === "active" && field.apiName !== RECORD_ID && isMergeField(field),
  );
}

/**
 * The text of a value in an address: names and choices read as on the screen, numbers and dates
 * stay as they are stored, because another program reads them.
 */
function plainText(
  field: FieldDefinition,
  value: FieldValue,
  names: Readonly<Record<string, string>>,
  format: Parameters<typeof valueText>[3],
): string {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (field.dataType === "date" || field.dataType === "datetime") return String(value ?? "");
  return valueText(field, value, names, format) ?? "";
}

export async function layoutsOf(orgId: string, module: string) {
  return (await fixtureCustomizationPort().readEffective(orgId, module)).layouts;
}

/** Reads through the reader's own record service, which leaves hidden records and fields out. */
export const actionSource: ButtonSource = {
  layouts: async (ctx, module) => new Set((await layoutsOf(ctx.orgId, module)).map(({ id }) => id)),
  webTabs: async (ctx, which) => {
    const tabs = which === "all" ? getWebTabs().list(ctx) : getWebTabs().links(ctx);
    return new Set((await tabs).map(({ id }) => id));
  },
  components: async (ctx) =>
    new Map((await getUiComponents().choices(ctx)).map(({ id, variables }) => [id, variables])),
  record: (ctx, module, id) => getRecordService(ctx).get(module, id),
  runFunction: buttonFunctions.run,
  kiosks: {
    enabled: enabledKiosks,
    place: (ctx, kioskId, button) => getKioskSetup().placeButton(ctx, kioskId, button),
    unplace: (ctx, buttonId) => getKioskSetup().removeButton(ctx, buttonId),
    start: (ctx, buttonId, record, fresh) =>
      getKioskRunner().startFromButton(ctx, buttonId, record, fresh),
  },
  fields: async (ctx, module) =>
    new Set([
      RECORD_ID,
      ...(await addressFieldsOf(ctx.orgId, module)).map(({ apiName }) => apiName),
    ]),
  /** The address of another program gets them, or a component somebody wrote. */
  async values(ctx: OrgContext, module, target, used) {
    const service = getRecordService(ctx, { channel: "external" });
    const [metadata, names, format] = await Promise.all([
      service.getModule(module),
      userNameMap(storedNames(ctx)),
      loadOrganizationFormat(ctx.timeZone),
    ]);
    const people = Object.fromEntries(names);
    const fields = metadata.fields.filter(
      (field) => used.has(field.apiName) && isMergeField(field),
    );
    const texts = async (record: RecordData): Promise<ReadonlyMap<string, string>> => {
      const row = new Map([[RECORD_ID, record.id]]);
      for (const field of fields) {
        const value = record.fields[field.apiName];
        if (field.apiName === RECORD_ID || value === undefined || value === null) continue;
        if (field.dataType === "multiselectlookup") {
          const linked = linkedRefs(value).map((ref) => linkedName(service, field, ref));
          row.set(field.apiName, (await Promise.all(linked)).filter(Boolean).join(", "));
          continue;
        }
        const audit = field.apiName === "Created_By" || field.apiName === "Modified_By";
        row.set(
          field.apiName,
          field.dataType === "lookup" || (typeof value === "object" && !Array.isArray(value))
            ? await linkedName(service, field, value)
            : (audit || field.dataType === "ownerlookup") && typeof value === "string"
              ? (people[value] ?? "")
              : plainText(field, value, people, format),
        );
      }
      return row;
    };
    if ("recordIds" in target)
      return Promise.all(target.recordIds.map(async (id) => texts(await service.get(module, id))));
    const stored = target.recordId ? await service.get(module, target.recordId) : null;
    const form = target.form as Readonly<Record<string, FieldValue>>;
    return [await texts({ id: stored?.id ?? "", fields: { ...stored?.fields, ...form } })];
  },
};

let links: ReturnType<typeof createCustomLinkService> | undefined;
export const customLinks = () => (links ??= createCustomLinkService(actionSource));

let buttons: ReturnType<typeof createCustomButtonService> | undefined;
export const customButtons = () => (buttons ??= createCustomButtonService(actionSource));
