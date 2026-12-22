import { listMembers, type OrgContext, userNameMap } from "@crm/core";
import { NotFoundError, parseInput, ValidationError } from "@crm/core/errors";
import { EMAIL_TEMPLATE_MODULES, EmailTemplateStore, emailBodySchema } from "@crm/core/mail";
import { type MergeValues, mergeHtml, mergeLine } from "@crm/core/mail/merge";
import type { FieldDefinition } from "@crm/core/records";
import { sanitizeNoteHtml } from "@crm/core/records/note-html";
import { z } from "zod";
import { loadOrganizationFormat } from "@/lib/format-settings";
import { getRecordService } from "@/lib/records";
import { fieldValueText } from "@/lib/records/field-value-text";
import { recordName } from "@/server/record-name";

export const getTemplateStore = (ctx: OrgContext) => new EmailTemplateStore(ctx);

/** The person who writes the message. */
export const SENDER = "Users";
export const SENDER_FIELDS = ["Name", "Email"] as const;
const PREVIEW_RECORDS = 50;

/** Values that are not text a person would put in a message. */
const NOT_TEXT = new Set(["subform", "profileimage", "multireminder", "ALARM", "RRULE"]);
const isMergeField = (field: FieldDefinition) =>
  !field.apiName.startsWith("$") && !field.acceptsJsonArray && !NOT_TEXT.has(field.dataType);

export async function listMergeFields(ctx: OrgContext, module: string) {
  if (!(EMAIL_TEMPLATE_MODULES as readonly string[]).includes(module)) throw new NotFoundError();
  const metadata = await getRecordService(ctx).getModule(module);
  return metadata.fields
    .filter(isMergeField)
    .map((field) => ({ module, name: field.apiName, label: field.label }));
}

/**
 * Values the reader may see. The record service already leaves out hidden records and fields;
 * those merge fields become empty. Without a record, the record's fields stay as written.
 */
async function mergeValues(
  ctx: OrgContext,
  module: string,
  recordId: string | null,
): Promise<{ values: MergeValues; name: string | null }> {
  const me = (await listMembers(ctx)).find((member) => member.userId === ctx.userId);
  const sender: Record<string, string> = { Name: me?.name ?? "", Email: me?.email ?? "" };
  const texts = new Map<string, string>();
  let name: string | null = null;
  if (recordId !== null) {
    const service = getRecordService(ctx);
    const record = await service.get(module, recordId);
    const [metadata, names, format] = await Promise.all([
      service.getModule(module),
      userNameMap(ctx),
      loadOrganizationFormat(),
    ]);
    const people = Object.fromEntries(names);
    for (const field of metadata.fields.filter(isMergeField)) {
      const value = record.fields[field.apiName];
      if (value === undefined) continue;
      const audit = field.apiName === "Created_By" || field.apiName === "Modified_By";
      const text =
        audit && typeof value === "string"
          ? (people[value] ?? "")
          : fieldValueText(field, value, people, format);
      texts.set(field.apiName, text ?? "");
    }
    name = recordName(module, record);
  }
  return {
    name,
    values: (source, field) => {
      if (source === SENDER) return sender[field] ?? "";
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
  const { values } = await mergeValues(ctx, template.module, target?.recordId ?? null);
  await store.markUsed(id);
  return {
    subject: mergeLine(template.subject, values),
    // Cleaned again: a value may have become part of a link address.
    bodyHtml: sanitizeNoteHtml(mergeHtml(template.bodyHtml, values)),
  };
}

const previewSchema = z.object({
  module: z.enum(EMAIL_TEMPLATE_MODULES),
  subject: z.string().max(998),
  bodyHtml: emailBodySchema,
  recordId: z.string().min(1).max(100).nullable().default(null),
});

/** Unsaved text shown with a real record: the given one, or the newest the reader can open. */
export async function previewTemplate(ctx: OrgContext, input: unknown) {
  const { module, subject, bodyHtml, recordId } = parseInput(previewSchema, input);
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
  const { values, name } = await mergeValues(ctx, module, chosen);
  if (chosen && name && !records.some((record) => record.id === chosen)) {
    records.unshift({ id: chosen, name });
  }
  return {
    subject: mergeLine(subject, values),
    bodyHtml: sanitizeNoteHtml(mergeHtml(bodyHtml, values)),
    recordId: chosen,
    records,
  };
}
