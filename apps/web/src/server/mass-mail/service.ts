import { assertNotSandbox, listMembers, type OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { addressesWithoutMail } from "@crm/core/compliance";
import {
  AppError,
  ForbiddenError,
  isAppError,
  NotFoundError,
  parseInput,
  RecordLockedError,
  ValidationError,
} from "@crm/core/errors";
import { optedOutAddresses } from "@crm/core/mail/opt-out";
import { mailSendingRefusal } from "@crm/core/mail/recipient-policy";
import { organizationAddressId } from "@crm/core/mail/sender-name";
import { senderPolicyError, senderPolicyFailure } from "@crm/core/mail/sender-policy";
import { type MailParticipant, mailParticipantSchema } from "@crm/core/mail/types";
import {
  createMassMailStore,
  hasMassMail,
  MASS_MAIL_RECORDS,
  type MassMail,
  type MassMailSkip,
  mailsThroughContact,
  tooMany,
} from "@crm/core/mass-mail";
import type { ModuleApiName, RecordData } from "@crm/core/records";
import { LOCK_FIELD } from "@crm/core/records/locking";
import { z } from "zod";
import { permissionAllows } from "@/lib/access/route-permission";
import { getRecordService } from "@/lib/records";
import { jobQueue } from "@/server/automation/queue";
import { composeSenders } from "@/server/mail/mailboxes";
import { assertMailSendingOpen, mailSendingNow } from "@/server/mail/sending";
import { getTemplateStore } from "@/server/mail/templates";
import { recordName } from "@/server/record-name";

export const massMails = createMassMailStore({ jobQueue });

const PAGE = 100;
type Records = ReturnType<typeof getRecordService>;

/** Whether the person may send mass e-mail to the module now; asked again while it is sent. */
export const maySend = async (ctx: OrgContext, module: string): Promise<boolean> =>
  permissionAllows(await getAccessSnapshot(ctx), { moduleList: "massEmail", module });
async function assertMaySend(ctx: OrgContext, module: string): Promise<void> {
  if (!(await maySend(ctx, module))) throw new ForbiddenError(undefined, "permission_denied");
}

/** The field the messages go to: the first address of the module, or of the contact. */
async function addressField(records: Records, module: string): Promise<string> {
  if (!hasMassMail(module)) throw new NotFoundError();
  const { fields } = await records.getModule(mailsThroughContact(module) ? "Contacts" : module);
  const found =
    fields.find((field) => field.apiName === "Email" && field.dataType === "email") ??
    fields.find((field) => field.dataType === "email");
  if (!found) throw new NotFoundError();
  return found.apiName;
}

/** Customer mail uses the configured default or its recorded explicit selection. */
export async function senderOf(
  ctx: OrgContext,
  mailboxId?: string,
  queued = false,
): Promise<{ mailboxId: string; from: MailParticipant } | null> {
  const { data, policy, defaultId } = await composeSenders(ctx);
  const refusal = senderPolicyFailure(
    policy,
    mailboxId === undefined ? undefined : organizationAddressId(mailboxId),
    queued,
  );
  if (refusal) throw senderPolicyError(refusal);
  const selected = data.find(({ id }) => id === (mailboxId ?? defaultId));
  if (!selected) return null;
  const { address, name } = selected;
  return { mailboxId: selected.id, from: { address, ...(name ? { name } : {}) } };
}

export type Verdict = { address: string } | { skip: MassMailSkip };

/** For each record its address, or why it gets no message at this moment. */
export async function sortOut(
  ctx: OrgContext,
  module: ModuleApiName,
  ids: readonly string[],
): Promise<Map<string, Verdict>> {
  const service = getRecordService(ctx);
  const field = await addressField(service, module);
  const verdicts = new Map<string, Verdict>(ids.map((id) => [id, { skip: "not_visible" }]));
  const found: RecordData[] = [];
  for (const record of await service.scan(module, { ids: new Set(ids) }))
    if (record) found.push(record);
  // An address the person may not see on the contact is no address for the deal either.
  const contactOf = ({ fields }: RecordData) => (fields.Contact_Name as { id?: string } | null)?.id;
  const ofContact = new Map<string | undefined, RecordData["fields"][string]>();
  if (mailsThroughContact(module)) {
    const contacts = new Set(found.flatMap((record) => contactOf(record) ?? []));
    for (const contact of await service.scan("Contacts", { ids: contacts }))
      if (contact) ofContact.set(contact.id, contact.fields[field] ?? null);
  }
  const addresses = new Map<string, string>();
  for (const record of found) {
    const { id, fields } = record;
    const value = mailsThroughContact(module) ? ofContact.get(contactOf(record)) : fields[field];
    const parsed = mailParticipantSchema.shape.address.safeParse(
      typeof value === "string" ? value.trim() : value,
    );
    if (parsed.success) addresses.set(id, parsed.data);
    else verdicts.set(id, { skip: "no_address" });
  }
  const all = [...new Set([...addresses.values()].map((address) => address.toLowerCase()))];
  const [out, stopped] = [
    new Set(await optedOutAddresses(ctx, all, { members: true })),
    new Set(await addressesWithoutMail(ctx, all)),
  ];
  const sending = await mailSendingNow(ctx.orgId);
  for (const { id, fields } of found) {
    const address = addresses.get(id);
    if (!address) continue;
    const key = address.toLowerCase();
    verdicts.set(
      id,
      out.has(key)
        ? { skip: "opted_out" }
        : stopped.has(key)
          ? { skip: "restricted" }
          : fields[LOCK_FIELD] === true && (await isLocked(service, module, id))
            ? { skip: "locked" }
            : refusalOf(sending, address),
    );
  }
  return verdicts;
}
async function isLocked(service: Records, module: ModuleApiName, id: string): Promise<boolean> {
  try {
    await service.locking.assertAllowed(module, id, "send_email");
    return false;
  } catch (error) {
    if (isAppError(error) && error.code === new RecordLockedError().code) return true;
    throw error;
  }
}
function refusalOf(sending: Awaited<ReturnType<typeof mailSendingNow>>, address: string): Verdict {
  try {
    sending.assertAllowed([{ address }]);
    return { address };
  } catch (error) {
    const skip = sendingSkip(error);
    if (skip) return { skip };
    throw error;
  }
}
/** The reason a list of recipients has for a message the setting holds back. */
export function sendingSkip(
  error: unknown,
): "mail_sending_closed" | "mail_sending_changed" | "test_only" | undefined {
  const refusal = mailSendingRefusal(error);
  // Of the sender, not of the setting.
  if (refusal === "mail_not_permitted") return undefined;
  return refusal === "recipient_not_allowed" ? "test_only" : refusal;
}

/** The records of a list view as it is now, in its order, as far as the person may see them. */
export async function recordsOf(
  ctx: OrgContext,
  module: ModuleApiName,
  viewId: string,
): Promise<string[]> {
  const view = await getRecordService(ctx).openView(module, { viewId });
  if (view.total > MASS_MAIL_RECORDS) throw tooMany();
  const ids: string[] = [];
  for await (const { id } of view) ids.push(id);
  return ids;
}

const recordId = z.string().min(1).max(256);
const audienceSchema = z.union([
  z.strictObject({ ids: z.array(recordId).min(1).max(MASS_MAIL_RECORDS) }),
  z.strictObject({ viewId: z.string().min(1).max(256) }),
]);

/** Who would get a message now, and what stands in the way, before anything is stored. */
export async function previewAudience(ctx: OrgContext, module: ModuleApiName, input: unknown) {
  await assertMaySend(ctx, module);
  const audience = parseInput(audienceSchema, input);
  const ids =
    "ids" in audience ? [...new Set(audience.ids)] : await recordsOf(ctx, module, audience.viewId);
  const skipped: Partial<Record<MassMailSkip, number>> = {};
  const addresses = new Set<string>();
  for (const verdict of (await sortOut(ctx, module, ids)).values()) {
    const address = "address" in verdict ? verdict.address.toLowerCase() : null;
    const skip = "skip" in verdict ? verdict.skip : "same_address";
    if (address === null || addresses.has(address)) skipped[skip] = (skipped[skip] ?? 0) + 1;
    else addresses.add(address);
  }
  const { data, policy, defaultId } = await composeSenders(ctx);
  const senders = data.map(({ id, address, name }) => ({
    mailboxId: id,
    address,
    name: name ?? "",
  }));
  const sender = senders.find(({ mailboxId }) => mailboxId === defaultId);
  return {
    total: ids.length,
    ready: addresses.size,
    skipped,
    left: await massMails.left(ctx),
    sender: sender ?? null,
    canChoose: policy.canChoose,
    defaultUnavailable: policy.defaultUnavailable,
    senders,
    sending: (await mailSendingNow(ctx.orgId)).state,
  };
}

const createSchema = z.strictObject({
  audience: audienceSchema,
  templateId: z.string().min(1).max(100),
  mailboxId: z.string().min(1).max(256).optional(),
  scheduledAt: z.iso.datetime({ offset: true }).nullable().default(null),
});

export async function createMassMail(ctx: OrgContext, module: ModuleApiName, input: unknown) {
  await assertMaySend(ctx, module);
  await assertNotSandbox(ctx.orgId);
  const askedAt = await assertMailSendingOpen(ctx.orgId);
  const { audience, templateId, mailboxId, scheduledAt } = parseInput(createSchema, input);
  await addressField(getRecordService(ctx), module);
  const sender = await senderOf(ctx, mailboxId);
  if (!sender)
    throw new AppError(
      "mail_not_connected",
      "The message was not sent: no mail account is connected.",
    );
  const templates = getTemplateStore(ctx);
  const template = await templates.get(templateId);
  if (template.module !== module)
    throw new ValidationError({ templateId: ["This template belongs to another module."] });
  const name =
    "ids" in audience ? "" : (await getRecordService(ctx).getView(module, audience.viewId)).name;
  const id = await massMails.create(ctx, {
    module,
    templateId: template.id,
    templateName: template.name,
    mailboxId: sender.mailboxId,
    scheduledAt,
    audience: "ids" in audience ? audience : { ...audience, name },
    askedAt,
  });
  await templates.markUsed(template.id);
  return { id };
}

const shown = (
  mail: MassMail,
  ctx: OrgContext,
  names: ReadonlyMap<string, string>,
  isAdmin: boolean,
) => {
  const {
    viewId,
    mailboxId: _,
    generation: __,
    requestedAt: ___,
    createdBy,
    templateId,
    ...rest
  } = mail;
  return {
    ...rest,
    isList: viewId !== null,
    hasTemplate: templateId !== null,
    createdBy: names.get(createdBy) ?? "",
    isMine: createdBy === ctx.userId,
    canDelete: isAdmin || createdBy === ctx.userId,
  };
};
export type ShownMassMail = ReturnType<typeof shown>;
const showing = async (ctx: OrgContext) => {
  const [members, access] = await Promise.all([listMembers(ctx), getAccessSnapshot(ctx)]);
  const names = new Map(members.map((member) => [member.userId, member.name]));
  return (mail: MassMail) => shown(mail, ctx, names, access.profileKind === "administrator");
};

export async function listMassMails(ctx: OrgContext, module: ModuleApiName) {
  await assertMaySend(ctx, module);
  const show = await showing(ctx);
  return {
    data: (await massMails.list(ctx, module)).map(show),
    left: await massMails.left(ctx),
    sending: (await mailSendingNow(ctx.orgId)).state,
  };
}

/** Whoever may send mass e-mail to its module may look at one; the store says who may change it. */
async function open(ctx: OrgContext, id: string): Promise<MassMail> {
  const mail = await massMails.get(ctx, id);
  // The answer for one that does not exist.
  if (!(await maySend(ctx, mail.module))) throw new NotFoundError();
  return mail;
}
export const getMassMail = async (ctx: OrgContext, id: string) =>
  (await showing(ctx))(await open(ctx, id));

const changeSchema = z.union([
  z.strictObject({ action: z.enum(["stop", "start"]) }),
  z.strictObject({ scheduledAt: z.iso.datetime({ offset: true }) }),
]);
export async function changeMassMail(ctx: OrgContext, id: string, input: unknown) {
  const change = parseInput(changeSchema, input);
  await open(ctx, id);
  if ("action" in change && change.action === "stop") await massMails.stop(ctx, id);
  else {
    await assertNotSandbox(ctx.orgId);
    const askedAt = await assertMailSendingOpen(ctx.orgId);
    if ("scheduledAt" in change) await massMails.reschedule(ctx, id, change.scheduledAt, askedAt);
    else await massMails.start(ctx, id, askedAt);
  }
  return getMassMail(ctx, id);
}
export async function removeMassMail(ctx: OrgContext, id: string): Promise<void> {
  await open(ctx, id);
  const { profileKind } = await getAccessSnapshot(ctx);
  await massMails.remove(ctx, id, profileKind === "administrator");
}

/** A page of the recipients; a record the reader may not see has no name and no id. */
export async function listRecipients(ctx: OrgContext, id: string, after: number) {
  const mail = await open(ctx, id);
  const rows = await massMails.recipients(ctx, id, { after, limit: PAGE + 1 });
  const page = rows.slice(0, PAGE);
  const names = new Map<string, string>();
  const ids = new Set(page.flatMap(({ recordId }) => (recordId ? [recordId] : [])));
  for (const record of await getRecordService(ctx).scan(mail.module, { ids }))
    if (record) names.set(record.id, recordName(mail.module, record));
  return {
    data: page.map(({ recordId, ...row }) => {
      const name = recordId === null ? undefined : names.get(recordId);
      return { ...row, record: recordId && name !== undefined ? { id: recordId, name } : null };
    }),
    next: rows.length > PAGE ? (page.at(-1)?.position ?? null) : null,
  };
}
