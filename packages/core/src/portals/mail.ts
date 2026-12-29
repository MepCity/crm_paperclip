import { sql } from "drizzle-orm";
import { errorText, ValidationError } from "../errors";
import { JobCatalog, type JobDefinition, type JobQueue } from "../jobs";
import { mailSenderName } from "../mail/sender-name";
import { systemOrgContext, withOrg } from "../tenancy";

export interface PortalMailSender {
  address: string;
  name?: string;
}

/** `registration`: something was decided about a deal the partner registered. */
export type PortalMailKind = "invite" | "reset" | "registration";

export interface PortalMail {
  /** `portal_tokens.id` (ADR 0019a §5), or what the mail is about. */
  idempotencyKey: string;
  kind: PortalMailKind;
  from: PortalMailSender;
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** ADR 0010 job queue + outbox seam for portal mails (ADR 0019a §5). */
export interface PortalMailer {
  resolveSender(orgId: string): Promise<PortalMailSender | null>;
  /**
   * Refuses what may not be sent to the address now. Asked before a link is made, because a new
   * one ends the link before it.
   */
  assertMaySend?(orgId: string, to: string): Promise<void>;
  /** Called after the token's transaction committed. */
  deliver(orgId: string, mail: PortalMail): Promise<void>;
}

export const PORTAL_MAIL_JOB_KIND = "portal_mail";
export const PORTAL_MAIL_JOB_VERSION = 1;
export const portalMailJobDefinition: JobDefinition = {
  kind: PORTAL_MAIL_JOB_KIND,
  version: PORTAL_MAIL_JOB_VERSION,
  referenceKeys: ["portalMailId"],
  // A crash after provider acceptance must never send the link twice.
  retrySafe: false,
};
export function createPortalMailJobCatalog(): JobCatalog {
  return new JobCatalog([portalMailJobDefinition]);
}

export function senderMissingError(): ValidationError {
  return new ValidationError(
    {
      mail: [
        errorText(
          "portalSenderNotVerified",
          "No usable sender address is configured for this organization. Verify an address in Email Settings with a connected Google mailbox.",
        ),
      ],
    },
    errorText("portalSenderMissing", "No verified sender address is configured for portal mails."),
  );
}

/**
 * The organisation's sender: its first verified organisation email address (A6-13). An
 * unverified address grants no send capability, so without a verified one nothing is sent.
 */
export async function organizationSender(orgId: string): Promise<PortalMailSender | null> {
  return withOrg(systemOrgContext(orgId), async (tx) => {
    const result = await tx.execute(
      sql`SELECT a.display_name, a.address_normalized FROM organization_email_addresses a
          WHERE a.organization_id = ${orgId} AND public.organization_mail_sender_usable(a.id)
          ORDER BY a.created_at, a.id LIMIT 1`,
    );
    const row = result.rows[0] as
      | { display_name?: string; address_normalized?: string }
      | undefined;
    if (!row?.address_normalized) return null;
    return {
      address: String(row.address_normalized),
      name: mailSenderName(row.display_name) ?? "CRM",
    };
  });
}

/**
 * Queue-backed mailer: the rendered message is kept by the outbox store and the job carries
 * only its opaque id; the idempotency key is the token id, so a replay never sends twice.
 */
export function createQueuedPortalMailer(options: {
  queue: JobQueue;
  resolveSender?: (orgId: string) => Promise<PortalMailSender | null>;
  assertMaySend?: PortalMailer["assertMaySend"];
  outbox?: Map<string, PortalMail & { orgId: string }>;
  /** Set once a worker with a mail provider empties the queue. */
  connected?: boolean;
}): PortalMailer & {
  outbox: Map<string, PortalMail & { orgId: string }>;
  /** Whether queued mail really leaves; pages do not promise an email otherwise. */
  connected: boolean;
} {
  const outbox = options.outbox ?? new Map();
  return {
    outbox,
    connected: options.connected ?? false,
    resolveSender: options.resolveSender ?? organizationSender,
    ...(options.assertMaySend ? { assertMaySend: options.assertMaySend } : {}),
    async deliver(orgId, mail) {
      outbox.set(`${orgId}:${mail.idempotencyKey}`, { ...mail, orgId });
      await options.queue.enqueue(
        { organizationId: orgId },
        {
          kind: PORTAL_MAIL_JOB_KIND,
          payloadVersion: PORTAL_MAIL_JOB_VERSION,
          payload: { portalMailId: mail.idempotencyKey },
          idempotencyKey: mail.idempotencyKey,
        },
      );
    },
  };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const TEXTS = {
  en: {
    invite: {
      subject: (p: string) => `Your invitation to ${p}`,
      lead: (p: string) => `You have been invited to ${p}.`,
      action: "Open the link below to set your password. The link is valid for 7 days.",
    },
    reset: {
      subject: (p: string) => `Reset your ${p} password`,
      lead: (p: string) => `A password reset was requested for your ${p} account.`,
      action:
        "Open the link below to choose a new password. The link is valid for 1 hour. If you did not ask for this, ignore this message.",
    },
    registration: {
      subject: (p: string) => `Your deal registration at ${p}`,
      lead: (p: string) => `A deal you registered at ${p} has been reviewed.`,
      action: "Open the link below to see the decision.",
    },
  },
  tr: {
    invite: {
      subject: (p: string) => `${p} davetiniz`,
      lead: (p: string) => `${p} portalına davet edildiniz.`,
      action: "Parolanızı belirlemek için aşağıdaki bağlantıyı açın. Bağlantı 7 gün geçerlidir.",
    },
    reset: {
      subject: (p: string) => `${p} parolanızı sıfırlayın`,
      lead: (p: string) => `${p} hesabınız için parola sıfırlama istendi.`,
      action:
        "Yeni parola seçmek için aşağıdaki bağlantıyı açın. Bağlantı 1 saat geçerlidir. Bu isteği siz yapmadıysanız bu iletiyi yok sayın.",
    },
    registration: {
      subject: (p: string) => `${p} fırsat kaydınız`,
      lead: (p: string) => `${p} portalında kaydettiğiniz bir fırsat incelendi.`,
      action: "Kararı görmek için aşağıdaki bağlantıyı açın.",
    },
  },
} as const;

/** Fixed templates: portal name and link only, never record data (ADR 0019a §5). */
export function buildPortalMail(input: {
  kind: PortalMailKind;
  portalName: string;
  link: string;
  language: string;
}): { subject: string; text: string; html: string } {
  const t = (input.language === "tr" ? TEXTS.tr : TEXTS.en)[input.kind];
  const subject = t.subject(input.portalName);
  const text = `${t.lead(input.portalName)}\n\n${t.action}\n\n${input.link}\n`;
  const html = `<!DOCTYPE html><html><body><p>${escapeHtml(t.lead(input.portalName))}</p><p>${escapeHtml(
    t.action,
  )}</p><p><a href="${escapeHtml(input.link)}">${escapeHtml(input.link)}</a></p></body></html>`;
  return { subject, text, html };
}

/** Links carry the token in the fragment so it never reaches server logs (ADR 0019a §2.2). */
export function portalLink(appUrl: string, slug: string, kind: "invite" | "reset", token: string) {
  const base = new URL(appUrl).origin;
  return `${base}/portal/${slug}/${kind === "invite" ? "accept" : "reset"}#t=${token}`;
}
