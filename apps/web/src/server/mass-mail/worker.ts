import { memberContext, type OrgContext } from "@crm/core";
import { isAppError, NotFoundError } from "@crm/core/errors";
import type { JobHandler } from "@crm/core/jobs";
import type { EmailTemplateContent } from "@crm/core/mail";
import { mailSendingRefusal } from "@crm/core/mail/recipient-policy";
import { organizationAddressId } from "@crm/core/mail/sender-name";
import { MASS_MAIL_JOB_KIND, type MassMail, type MassMailStop } from "@crm/core/mass-mail";
import { organizationSenderFailure } from "@/server/mail/provider";
import { mailSendingNow } from "@/server/mail/sending";
import { getTemplateStore } from "@/server/mail/templates";
import { massMails, maySend, recordsOf, senderOf, sendingSkip, sortOut } from "./service";
import { isRefusal, isRefusedMessage, openTemplateWriter } from "./writer";

const BATCH = 25;

/** Thrown when it cannot go on; the creator reads why. */
class Halt extends Error {
  constructor(readonly reason: MassMailStop) {
    super(reason);
  }
}
async function templateOf(ctx: OrgContext, mail: MassMail): Promise<EmailTemplateContent> {
  if (!mail.templateId) throw new Halt("template_gone");
  try {
    const template = await getTemplateStore(ctx).get(mail.templateId);
    if (template.module === mail.module) return template;
  } catch (error) {
    if (!isRefusal(error)) throw error;
  }
  throw new Halt("template_gone");
}

async function audienceOf(ctx: OrgContext, mail: MassMail): Promise<string[] | null> {
  if (mail.viewId === null) return null;
  try {
    return await recordsOf(ctx, mail.module, mail.viewId);
  } catch (error) {
    if (!isRefusal(error)) throw error;
    const many = isAppError(error) && "fieldErrors" in error && "ids" in Object(error.fieldErrors);
    throw new Halt(many ? "too_many" : "list_gone");
  }
}

/** The permission to send ended: the others wait, and only its creator can start it again. */
function haltOf(error: unknown): Halt | undefined {
  const refusal = mailSendingRefusal(error);
  if (refusal === "mail_not_permitted") return new Halt("not_allowed");
  return refusal && refusal !== "recipient_not_allowed" ? new Halt(refusal) : undefined;
}

/** The sender as they are now: still a member, allowed to send, with their account and template. */
async function senderNow(orgId: string, mail: MassMail) {
  const ctx = await memberContext(orgId, mail.createdBy);
  if (!ctx) throw new Halt("not_a_member");
  if (!(await maySend(ctx, mail.module))) throw new Halt("not_allowed");
  try {
    (await mailSendingNow(orgId, { at: mail.requestedAt })).assertOpen();
  } catch (error) {
    throw haltOf(error) ?? error;
  }
  const sender = await senderOf(ctx, mail.mailboxId, true).catch((error: unknown) => {
    if (isAppError(error) && error.code === "sender_choice_disabled") throw new Halt(error.code);
    throw error;
  });
  if (!sender) {
    const addressId = organizationAddressId(mail.mailboxId);
    throw new Halt(addressId ? await organizationSenderFailure(orgId, addressId) : "no_mailbox");
  }
  return { ctx, sender, template: await templateOf(ctx, mail) };
}

async function send(orgId: string, mail: MassMail, checkpoint: () => Promise<void>): Promise<void> {
  const { ctx } = await senderNow(orgId, mail);
  if (mail.status === "scheduled") {
    if (!(await massMails.begin(mail, ctx.orgId, await audienceOf(ctx, mail)))) return;
  }
  for (;;) {
    const batch = await massMails.waiting(mail, ctx.orgId, BATCH);
    if (!batch.length) return massMails.finish(mail, ctx.orgId);
    // A long one takes a while: rights that were taken away meanwhile count from the next batch.
    const { ctx: now, sender, template } = await senderNow(orgId, mail);
    const prepare = await openTemplateWriter(now, {
      template,
      sender,
      requestedAt: mail.requestedAt,
      right: "mass_email",
    });
    const verdicts = await sortOut(
      now,
      mail.module,
      batch.flatMap(({ recordId }) => (recordId ? [recordId] : [])),
    );
    for (const { position, recordId } of batch) {
      await checkpoint();
      const verdict = (recordId && verdicts.get(recordId)) || { skip: "not_visible" as const };
      if ("skip" in verdict && verdict.skip === "mail_sending_closed") throw new Halt(verdict.skip);
      const settle = (what: Parameters<typeof massMails.settle>[3]) =>
        massMails.settle(mail, ctx.orgId, position, what);
      let result: Awaited<ReturnType<typeof settle>>;
      if ("skip" in verdict || !recordId) {
        result = await settle({ skip: "skip" in verdict ? verdict.skip : "not_visible" });
      } else {
        try {
          const write = await prepare(recordId, verdict.address, `mass-${mail.id}-${position}`);
          result = await settle({ address: verdict.address, write });
        } catch (error) {
          if (!isRefusedMessage(error)) throw error;
          const halt = haltOf(error);
          if (halt) throw halt;
          result = await settle({ skip: sendingSkip(error) ?? "refused" });
        }
      }
      if (result === "over") return;
      if (result === "limit") break;
    }
  }
}

/** Writes the messages of one mass e-mail, from wherever an earlier run stopped. */
export const massMailHandler = (): JobHandler => ({
  kind: MASS_MAIL_JOB_KIND,
  version: 1,
  isCurrent: async () => true,
  async run({ organizationId, job, checkpoint }) {
    const { massMailId = "", runGeneration } = job.payload;
    let mail: MassMail;
    try {
      mail = await massMails.get({ orgId: organizationId }, massMailId);
    } catch (error) {
      if (isAppError(error) && error.code === new NotFoundError().code) return;
      throw error;
    }
    if (String(mail.generation) !== runGeneration) return;
    if (mail.status !== "scheduled" && mail.status !== "sending") return;
    try {
      await send(organizationId, mail, checkpoint);
    } catch (error) {
      if (!(error instanceof Halt)) throw error;
      await massMails.fail(organizationId, mail.id, mail.generation, error.reason);
    }
  },
  async onFailed({ organizationId, payload: { massMailId = "", runGeneration } }) {
    await massMails.fail(organizationId, massMailId, Number(runGeneration), "failed");
  },
});
