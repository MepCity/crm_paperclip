import { listMembers, type OrgContext, storedNames, userNameMap, withOrg } from "@crm/core";
import { outgoingFields } from "@crm/core/compliance";
import { defaultLanguage } from "@crm/core/default-language";
import { ForbiddenError, NotFoundError, parseInput, ValidationError } from "@crm/core/errors";
import type { FormatOptions } from "@crm/core/format";
import {
  EmailTemplateStore,
  emailBodySchema,
  emailTemplateModuleSchema,
  isEmailTemplateModule,
} from "@crm/core/mail";
import { emailImageIds, sanitizeEmailHtml } from "@crm/core/mail/email-html";
import {
  DATE_ONLY_SUFFIX,
  type MergeValues,
  mergeHtml,
  mergeLine,
  UNSUBSCRIBE,
  usedMergeFields,
} from "@crm/core/mail/merge";
import { masksTemplates } from "@crm/core/masking";
import {
  type FieldDefinition,
  type FieldValue,
  linkedRefs,
  type RecordData,
} from "@crm/core/records";
import { isAllDayValue } from "@crm/core/records/activities";
import { templateVariables, typedValue, type VariableType } from "@crm/core/variables";
import { z } from "zod";
import { withTranslatedOptions } from "@/i18n/name-translations";
import { supportedLanguage } from "@/i18n/resolve-language";
import { loadCurrencyFormats, loadOrganizationFormat } from "@/lib/format-settings";
import { getRecordService } from "@/lib/records";
import { recordFormat } from "@/lib/records/record-format";
import { valueText } from "@/lib/records/value-text";
import { blobs } from "@/server/documents/service";
import { recordName } from "@/server/record-name";
import { shownTranslations } from "@/server/translations/shown-names";

export const getTemplateStore = (ctx: OrgContext) => new EmailTemplateStore(ctx, blobs);

export async function templateSendAttachments(ctx: OrgContext, templateId: string) {
  const files = await withOrg(ctx, (tx) => getTemplateStore(ctx).filesOf(tx, templateId));
  return files
    .filter(({ inline }) => !inline)
    .map(({ id, name, byte_size, media_type }) => ({
      id,
      name,
      size: Number(byte_size),
      contentType: media_type,
      blobRef: `template:${templateId}:${id}`,
    }));
}

/** The person who writes the message. */
export const SENDER = "Users";
export const SENDER_FIELDS = ["Name", "Email"] as const;
/** Values of the organization that an administrator opened to templates (ADR 0035). */
export const VARIABLES = "Variables";
const PREVIEW_RECORDS = 50;

/** Values that are not text a person would put in a message. */
const NOT_TEXT = new Set(["subform", "profileimage", "multireminder", "ALARM", "RRULE"]);
export const isMergeField = (field: FieldDefinition) =>
  !field.apiName.startsWith("$") &&
  (!field.acceptsJsonArray ||
    field.dataType === "multiselectpicklist" ||
    field.dataType === "multiselectlookup") &&
  !NOT_TEXT.has(field.dataType);

export async function listMergeFields(ctx: OrgContext, module: string) {
  if (!isEmailTemplateModule(module)) throw new NotFoundError();
  const [metadata, variables] = await Promise.all([
    getRecordService(ctx).getModule(module),
    templateVariables(ctx),
  ]);
  return [
    ...metadata.fields
      .filter(isMergeField)
      .map((field) => ({ module, name: field.apiName, label: field.label })),
    ...variables.map(({ apiName, name }) => ({ module: VARIABLES, name: apiName, label: name })),
  ];
}

/** The variables a text names, written as this person reads numbers and dates. */
export async function variableTexts(
  ctx: OrgContext,
  used: ReadonlySet<string>,
  format: FormatOptions,
) {
  const names = [...used].flatMap((path) => {
    const [source, name] = path.split(".");
    return source === VARIABLES && name ? [name] : [];
  });
  const variables = await templateVariables(ctx, names);
  if (!variables.length) return new Map<string, string>();
  return new Map(
    variables.map(({ apiName, name, type, value }): [string, string] => {
      const dataType = SHOWN_AS[type] ?? "text";
      const field = {
        apiName,
        label: name,
        dataType,
        ...(type === "percent" ? { percent: true } : {}),
      } as FieldDefinition;
      return [apiName, valueText(field, typedValue({ type, value }), {}, format) ?? ""];
    }),
  );
}
const SHOWN_AS: Partial<Record<VariableType, FieldDefinition["dataType"]>> = {
  integer: "integer",
  percent: "double",
  decimal: "double",
  currency: "currency",
  date: "date",
  datetime: "datetime",
  checkbox: "boolean",
};

/**
 * The current name of a linked record. A lookup keeps the name of its record also for people who
 * may not open that record, so a message must not take it from there.
 */
export async function linkedName(
  service: ReturnType<typeof getRecordService>,
  field: FieldDefinition,
  value: FieldValue,
): Promise<string> {
  if (typeof value !== "object" || value === null || !("id" in value)) return "";
  const module = ("module" in value && value.module) || field.lookup?.module;
  if (typeof value.id !== "string" || typeof module !== "string") return "";
  try {
    return recordName(module, await service.get(module, value.id), "");
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ForbiddenError) return "";
    throw error;
  }
}

/**
 * The record as templates write it. While the organization masks templates, a message or document
 * is the same for everybody, also when somebody who may see the values makes it.
 */
export async function templateRecord(
  ctx: OrgContext,
  module: string,
  record: RecordData,
): Promise<RecordData> {
  if (!(await masksTemplates(ctx))) return record;
  return { ...record, fields: (await outgoingFields(ctx, module, record)) ?? {} };
}

/**
 * The fields of a record that `used` names, as text. The record service already leaves out hidden
 * records and fields, so the reader finds nothing here that the record's page would not show.
 */
export async function recordTexts(
  ctx: OrgContext,
  module: string,
  record: RecordData,
  used: ReadonlySet<string>,
  base: FormatOptions,
  { groupFormulaDecimals = false }: { groupFormulaDecimals?: boolean } = {},
): Promise<ReadonlyMap<string, string>> {
  const service = getRecordService(ctx);
  const [metadata, names, { fields }] = await Promise.all([
    service.getModule(module),
    userNameMap(storedNames(ctx)),
    templateRecord(ctx, module, record),
  ]);
  const format = recordFormat(base, record.fields);
  const people = Object.fromEntries(names);
  // List values read in the language the dates and numbers of the text have.
  const language = supportedLanguage(format.language) ?? defaultLanguage();
  const translations = await shownTranslations(ctx, language);
  const texts = new Map<string, string>();
  for (const field of metadata.fields.filter(isMergeField)) {
    const value = fields[field.apiName];
    if (value === undefined) continue;
    const path = `${module}.${field.apiName}`;
    const dateOnly = field.dataType === "datetime" && used.has(path + DATE_ONLY_SUFFIX);
    if (dateOnly)
      texts.set(
        field.apiName + DATE_ONLY_SUFFIX,
        valueText(field, value, people, format, {
          dateOnly: isAllDayValue(record, field.apiName) || "reader",
        }) ?? "",
      );
    if (!used.has(path)) continue;
    if (field.dataType === "multiselectlookup") {
      const names = await Promise.all(
        linkedRefs(value).map((ref) => linkedName(service, field, ref)),
      );
      texts.set(field.apiName, names.filter(Boolean).join(", "));
      continue;
    }
    if (field.dataType === "lookup" || (typeof value === "object" && !Array.isArray(value))) {
      texts.set(field.apiName, await linkedName(service, field, value));
      continue;
    }
    const audit = field.apiName === "Created_By" || field.apiName === "Modified_By";
    const shown =
      (audit || field.dataType === "ownerlookup") && typeof value === "string"
        ? (people[value] ?? "")
        : valueText(
            withTranslatedOptions(translations, language, module, field),
            value,
            people,
            format,
            { dateOnly: isAllDayValue(record, field.apiName), groupFormulaDecimals },
          );
    texts.set(field.apiName, shown ?? "");
  }
  return texts;
}

/** The person who writes or prints. */
export async function senderTexts(ctx: OrgContext): Promise<Readonly<Record<string, string>>> {
  const me = (await listMembers(storedNames(ctx))).find((member) => member.userId === ctx.userId);
  return { Name: me?.name ?? "", Email: me?.email ?? "" };
}

const mailFormat = async (ctx: OrgContext): Promise<FormatOptions> => {
  const [base, currencies] = await Promise.all([
    loadOrganizationFormat(ctx.timeZone),
    loadCurrencyFormats(ctx),
  ]);
  return { ...base, ...currencies };
};

/** Values the reader may see. Without a record, the record's fields stay as written. */
async function mergeValues(
  ctx: OrgContext,
  module: string,
  recordId: string | null,
  /** The subject and body: only the fields they use are read. */
  text: string,
): Promise<{ values: MergeValues; name: string | null }> {
  const used = usedMergeFields(text);
  const format = await mailFormat(ctx);
  const [sender, variables] = await Promise.all([
    senderTexts(ctx),
    variableTexts(ctx, used, format),
  ]);
  let texts: ReadonlyMap<string, string> = new Map();
  let name: string | null = null;
  if (recordId !== null) {
    const record = await getRecordService(ctx).get(module, recordId);
    texts = await recordTexts(ctx, module, record, used, format, { groupFormulaDecimals: false });
    name = recordName(module, record);
  }
  return {
    name,
    values: (source, field) => {
      if (source === SENDER) return sender[field] ?? "";
      if (source === VARIABLES) return variables.get(field) ?? "";
      // Its address belongs to one recipient and is written when the message is sent.
      if (source === UNSUBSCRIBE) return undefined;
      if (recordId === null) return undefined;
      return source === module ? (texts.get(field) ?? "") : "";
    },
  };
}

/** The template filled from the record, ready to edit in the compose window. */
export async function renderTemplate(
  ctx: OrgContext,
  id: string,
  target: { module: string; recordId: string } | null,
) {
  const store = getTemplateStore(ctx);
  const template = await store.get(id);
  if (target && target.module !== template.module) {
    throw new ValidationError({ module: ["This template belongs to another module."] });
  }
  const filled = await fillTemplate(ctx, template, target?.recordId ?? null);
  await store.markUsed(id);
  return {
    // The body is ready to edit; its files join the draft when the message is written.
    hasFiles: template.attachments.length > 0 || emailImageIds(template.bodyHtml).length > 0,
    ...filled,
  };
}

/** The subject and body of a template with the values of one record of its module. */
export async function fillTemplate(
  ctx: OrgContext,
  { module, subject, bodyHtml }: { module: string; subject: string; bodyHtml: string },
  recordId: string | null,
): Promise<{ subject: string; bodyHtml: string }> {
  const { values } = await mergeValues(ctx, module, recordId, `${subject}\n${bodyHtml}`);
  return {
    subject: mergeLine(subject, values),
    // Cleaned again: a value may have become part of a link address.
    bodyHtml: sanitizeEmailHtml(mergeHtml(bodyHtml, values)),
  };
}

const previewSchema = z.object({
  module: emailTemplateModuleSchema,
  subject: z.string().max(998),
  bodyHtml: emailBodySchema,
  recordId: z.string().min(1).max(100).nullable().default(null),
});

/** Unsaved text shown with a real record: the given one, or the newest the reader can open. */
export async function previewTemplate(ctx: OrgContext, input: unknown) {
  const { module, subject, recordId, ...text } = parseInput(previewSchema, input);
  const bodyHtml = sanitizeEmailHtml(text.bodyHtml);
  const service = getRecordService(ctx);
  const view = (await service.listViews(module)).find((entry) => entry.isDefault);
  const newest = view
    ? await service.list(module, {
        viewId: view.id,
        page: 1,
        perPage: PREVIEW_RECORDS,
        sort: { field: "Created_Time", order: "desc" },
      })
    : { records: [] };
  const records = newest.records.map((record) => ({
    id: record.id,
    name: recordName(module, record),
  }));
  const chosen = recordId ?? records[0]?.id ?? null;
  const { values, name } = await mergeValues(ctx, module, chosen, `${subject}\n${bodyHtml}`);
  if (chosen && name && !records.some((record) => record.id === chosen)) {
    records.unshift({ id: chosen, name });
  }
  return {
    subject: mergeLine(subject, values),
    bodyHtml: sanitizeEmailHtml(mergeHtml(bodyHtml, values)),
    recordId: chosen,
    records,
  };
}
