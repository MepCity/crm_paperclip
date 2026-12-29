import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { BlobStore } from "../attachments/blob-store";
import {
  openContentBlob,
  releaseContentBlobs,
  storeContentBlob,
} from "../attachments/content-blobs";
import { NotFoundError, parseInput, ValidationError } from "../errors";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { emailImageIds, sanitizeEmailHtml } from "./email-html";
import { formatRecipientList } from "./recipient-list";
import { EmailTemplateStore, emailBodySchema } from "./templates";
import type { MailMessage } from "./types";

export const DRAFT_ATTACHMENTS_MAX = 50;
export const DRAFT_ATTACHMENTS_MAX_BYTES = 20 * 1024 * 1024;
const RECIPIENTS_MAX = 40_000;
/** The text of a message twice, with its design and as plain text, and what goes with it. */
const REQUEST_MAX = 4 * 1024 * 1024;

export interface MailDraftSummary {
  id: string;
  to: string;
  subject: string;
  bodyHtml: string;
  record: { module: string; id: string } | null;
  updatedAt: string;
  attachmentCount: number;
}
export interface MailDraftAttachment {
  id: string;
  name: string;
  size: number;
}
export interface MailDraft extends Omit<MailDraftSummary, "attachmentCount"> {
  cc: string;
  replyToMessageId?: string;
  bcc: string;
  /** What was sent for it, as JSON; gone as soon as its writer changes something. */
  request?: string;
  attachments: MailDraftAttachment[];
}

const isJson = (value: string) => {
  try {
    return typeof JSON.parse(value) === "object";
  } catch {
    return false;
  }
};

const draftSchema = z.object({
  replyToMessageId: z.string().min(1).max(256).optional(),
  to: z.string().max(RECIPIENTS_MAX).default(""),
  cc: z.string().max(RECIPIENTS_MAX).default(""),
  bcc: z.string().max(RECIPIENTS_MAX).default(""),
  subject: z.string().max(998).default(""),
  bodyHtml: emailBodySchema.default(""),
  request: z.string().max(REQUEST_MAX).refine(isJson).optional(),
  record: z
    .object({ module: z.string().min(1).max(100), id: z.string().min(1).max(100) })
    .nullable()
    .default(null),
});

export interface DraftDeps {
  blobs: BlobStore;
  /** Throws when the author cannot open the record. Asked when a draft is first stored. */
  assertRecord: (module: string, id: string) => Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// PostgreSQL text cannot hold this character.
const text = (value: string) => value.replaceAll("\u0000", "");

const listed = (files: readonly (MailDraftAttachment & { inline: boolean })[]) =>
  files.filter((file) => !file.inline).map(({ id, name, size }) => ({ id, name, size }));

/** Unsent messages. They are personal: for anyone but the author a draft does not exist. */
export class MailDraftStore {
  constructor(
    private readonly ctx: OrgContext,
    private readonly deps: DraftDeps,
  ) {}

  private async find(tx: Transaction, id: string, lock = false) {
    if (typeof id !== "string" || !UUID.test(id)) throw new NotFoundError();
    const result = await tx.execute(sql`
      select * from mail_drafts where organization_id = ${this.ctx.orgId} and id = ${id}
        and owner_user_id = ${this.ctx.userId} ${lock ? sql`for update` : sql``}`);
    const row = result.rows[0] as
      | {
          id: string;
          to_text: string;
          cc_text: string;
          bcc_text: string;
          subject: string;
          body_html: string;
          record_module: string | null;
          record_id: string | null;
          reply_to_message_id: string | null;
          request: string | null;
          updated_at: string;
        }
      | undefined;
    if (!row) throw new NotFoundError();
    return row;
  }

  private async attachments(tx: Transaction, id: string) {
    const result = await tx.execute(sql`
      select a.id, a.name, a.blob_id, a.inline, b.byte_size, b.media_type from mail_draft_attachments a
      join content_blobs b on b.organization_id = a.organization_id and b.id = a.blob_id
      where a.organization_id = ${this.ctx.orgId} and a.draft_id = ${id}
      order by a.created_at, a.id`);
    return (
      result.rows as {
        id: string;
        name: string;
        blob_id: string;
        inline: boolean;
        byte_size: string;
        media_type: string;
      }[]
    ).map((row) => ({
      id: row.id,
      name: row.name,
      size: Number(row.byte_size),
      blobId: row.blob_id,
      /** Shown in the text, so it is not in the list of files. */
      inline: row.inline,
      mediaType: row.media_type,
    }));
  }

  /** Newest first; `record` keeps only the drafts written for that record. */
  async list(record?: { module: string; id: string }): Promise<MailDraftSummary[]> {
    const result = await withOrg(this.ctx, (tx) =>
      tx.execute(sql`
        select d.*, (select count(*)::int from mail_draft_attachments a
          where a.organization_id = d.organization_id and a.draft_id = d.id
            and not a.inline) as attachment_count
        from mail_drafts d
        where d.organization_id = ${this.ctx.orgId} and d.owner_user_id = ${this.ctx.userId}
          ${record ? sql`and d.record_module = ${record.module} and d.record_id = ${record.id}` : sql``}
        order by d.updated_at desc, d.id limit 500`),
    );
    return result.rows.map((row) => ({
      id: row.id as string,
      to: row.to_text as string,
      subject: row.subject as string,
      bodyHtml: row.body_html as string,
      record:
        row.record_module === null
          ? null
          : { module: row.record_module as string, id: row.record_id as string },
      updatedAt: new Date(row.updated_at as string).toISOString(),
      attachmentCount: row.attachment_count as number,
    }));
  }

  async get(id: string): Promise<MailDraft> {
    return withOrg(this.ctx, async (tx) => {
      const row = await this.find(tx, id);
      return {
        id: row.id,
        to: row.to_text,
        cc: row.cc_text,
        ...(row.reply_to_message_id ? { replyToMessageId: row.reply_to_message_id } : {}),
        bcc: row.bcc_text,
        ...(row.request ? { request: row.request } : {}),
        subject: row.subject,
        bodyHtml: row.body_html,
        record:
          row.record_module === null || row.record_id === null
            ? null
            : { module: row.record_module, id: row.record_id },
        updatedAt: new Date(row.updated_at).toISOString(),
        attachments: listed(await this.attachments(tx, id)),
      };
    });
  }

  /** Creates or replaces the draft with this id. The record it was started from never changes. */
  async save(id: string, input: unknown): Promise<{ id: string; updatedAt: string }> {
    if (typeof id !== "string" || !UUID.test(id)) {
      throw new ValidationError({ id: ["Send a UUID."] });
    }
    const value = parseInput(draftSchema, input);
    const exists = await withOrg(this.ctx, async (tx) => {
      const result = await tx.execute(sql`select 1 from mail_drafts
        where organization_id = ${this.ctx.orgId} and id = ${id}`);
      return result.rows.length > 0;
    });
    if (!exists && value.record) {
      await this.deps.assertRecord(value.record.module, value.record.id);
    }
    const body = sanitizeEmailHtml(value.bodyHtml);
    const result = await withOrg(this.ctx, (tx) =>
      tx.execute(sql`
        insert into mail_drafts as d (organization_id, id, owner_user_id, to_text, cc_text,
          bcc_text, subject, body_html, record_module, record_id, reply_to_message_id, request)
        values (${this.ctx.orgId}, ${id}, ${this.ctx.userId}, ${text(value.to)}, ${text(value.cc)},
          ${text(value.bcc)}, ${text(value.subject)}, ${body}, ${value.record?.module ?? null},
          ${value.record?.id ?? null}, ${value.replyToMessageId ?? null},
          ${value.request ? text(value.request) : null})
        on conflict (organization_id, id) do update set to_text = excluded.to_text,
          cc_text = excluded.cc_text, bcc_text = excluded.bcc_text, subject = excluded.subject,
          body_html = excluded.body_html, request = excluded.request, updated_at = now()
        where d.owner_user_id = ${this.ctx.userId}
        returning updated_at`),
    );
    const row = result.rows[0] as { updated_at: string } | undefined;
    if (!row) throw new NotFoundError();
    return { id, updatedAt: new Date(row.updated_at).toISOString() };
  }

  /**
   * A message that was not sent becomes a draft again, with its text, files and record. The caller
   * has checked that it is the member's own. A new id: the old one has been used for sending.
   */
  async restore(message: MailMessage): Promise<string> {
    const id = randomUUID();
    const of = sql`organization_id = ${this.ctx.orgId}`;
    await withOrg(this.ctx, async (tx) => {
      await tx.execute(sql`
        insert into mail_drafts (organization_id, id, owner_user_id, to_text, cc_text, bcc_text,
          subject, body_html, record_module, record_id, reply_to_message_id)
        select ${this.ctx.orgId}, ${id}, ${this.ctx.userId}, ${formatRecipientList(message.to)},
          ${formatRecipientList(message.cc)}, ${formatRecipientList(message.bcc)},
          ${message.subject},
          coalesce((select coalesce(b.body_html, '<div>' || replace(replace(replace(replace(b.body,
              '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), chr(10), '<br>') || '</div>')
            from mail_bodies b where ${of} and mailbox_id = ${message.mailboxId}
              and ref = ${message.bodyRef}), ''), l.module, l.record_id,
          (select p.id from mail_messages p where p.organization_id = ${this.ctx.orgId}
            and p.mailbox_id = ${message.mailboxId} and p.message_id_header = ${message.inReplyTo}
            and p.folder <> 'draft' order by p.at desc limit 1)
        from (select 1) one left join lateral (select initcap(module) as module, record_id
          from mail_links where ${of} and message_id = ${message.id}
          order by module, record_id limit 1) l on true`);
      await tx.execute(sql`
        insert into mail_draft_attachments
          (organization_id, draft_id, blob_id, name, inline, created_at)
        select ${this.ctx.orgId}::uuid, ${id}::uuid, blob_id, name, false,
          now() + position * interval '1 microsecond'
        from mail_attachments
        where ${of} and message_id = ${message.id} and blob_id is not null
        union all
        select ${this.ctx.orgId}::uuid, ${id}::uuid, blob_id, name, true, now() from mail_body_images
        where ${of} and mailbox_id = ${message.mailboxId} and ref = ${message.bodyRef}`);
    });
    return id;
  }

  async discard(id: string): Promise<void> {
    const blobs = await withOrg(this.ctx, async (tx) => {
      await this.find(tx, id, true);
      const files = await this.attachments(tx, id);
      await tx.execute(
        sql`delete from mail_drafts where organization_id = ${this.ctx.orgId} and id = ${id}`,
      );
      return files.map((file) => file.blobId);
    });
    await releaseContentBlobs(this.ctx, this.deps.blobs, blobs);
  }

  async addAttachment(
    id: string,
    upload: {
      body: ReadableStream<Uint8Array>;
      fileName: string;
      mediaType?: string;
      size?: number;
    },
  ): Promise<MailDraftAttachment> {
    const name = upload.fileName.normalize("NFC").trim();
    if (!name || name.length > 255) throw new ValidationError({ file: ["Invalid file name."] });
    await withOrg(this.ctx, (tx) => this.find(tx, id));
    return storeContentBlob(
      this.ctx,
      this.deps.blobs,
      {
        body: upload.body,
        fileName: name,
        mediaType: upload.mediaType,
        maxBytes: DRAFT_ATTACHMENTS_MAX_BYTES,
        expectedBytes: upload.size,
      },
      async (tx, blob) => {
        const draft = await this.find(tx, id, true);
        this.assertRoom(await this.sentFiles(tx, id, draft.body_html), [blob]);
        const result = await tx.execute(sql`
          insert into mail_draft_attachments (organization_id, draft_id, blob_id, name)
          values (${this.ctx.orgId}, ${id}, ${blob.id}, ${name}) returning id`);
        await tx.execute(sql`update mail_drafts set updated_at = now()
          where organization_id = ${this.ctx.orgId} and id = ${id}`);
        return { id: (result.rows[0] as { id: string }).id, name, size: blob.size };
      },
    );
  }

  /** What would leave with the message: an image that was deleted from the text would not. */
  private async sentFiles(tx: Transaction, id: string, body: string) {
    const shown = new Set(emailImageIds(body));
    return (await this.attachments(tx, id)).filter(
      (file) => !file.inline || shown.has(file.blobId),
    );
  }

  private assertRoom(files: readonly { size: number }[], added: readonly { size: number }[]) {
    const all = [...files, ...added];
    const total = all.reduce((sum, file) => sum + file.size, 0);
    if (all.length > DRAFT_ATTACHMENTS_MAX || total > DRAFT_ATTACHMENTS_MAX_BYTES) {
      const message = "Attach at most 50 files, up to 20 MB in total.";
      throw new ValidationError({ file: [message] }, message, "limit");
    }
  }

  /**
   * Gives the draft the images and attachments of a template, so the message keeps them whatever
   * happens to the template. Files it already has are not added twice.
   */
  async addTemplateFiles(id: string, templateId: string): Promise<MailDraftAttachment[]> {
    return withOrg(this.ctx, async (tx) => {
      const draft = await this.find(tx, id, true);
      const store = new EmailTemplateStore(this.ctx);
      const has = await this.attachments(tx, id);
      const added = (await store.filesOf(tx, templateId, true)).filter(
        (file) => !has.some((own) => own.blobId === file.blob_id && own.inline === file.inline),
      );
      this.assertRoom(
        await this.sentFiles(tx, id, draft.body_html),
        added.map((file) => ({ size: Number(file.byte_size) })),
      );
      for (const file of added) {
        await tx.execute(sql`
          insert into mail_draft_attachments (organization_id, draft_id, blob_id, name, inline)
          values (${this.ctx.orgId}, ${id}, ${file.blob_id}, ${file.name}, ${file.inline})`);
      }
      return listed(await this.attachments(tx, id));
    });
  }

  /** An image shown in one of the author's drafts, or null. */
  async readImage(imageId: string) {
    if (!UUID.test(imageId)) return null;
    const file = await withOrg(this.ctx, async (tx) => {
      const result = await tx.execute(sql`
        select a.name, b.byte_size, b.media_type from mail_draft_attachments a
        join mail_drafts d on d.organization_id = a.organization_id and d.id = a.draft_id
        join content_blobs b on b.organization_id = a.organization_id and b.id = a.blob_id
        where a.organization_id = ${this.ctx.orgId} and d.owner_user_id = ${this.ctx.userId}
          and a.inline and a.blob_id = ${imageId} limit 1`);
      return result.rows[0] as { name: string; byte_size: string; media_type: string } | undefined;
    });
    return file
      ? {
          name: file.name,
          size: Number(file.byte_size),
          mediaType: file.media_type,
          body: await openContentBlob(this.ctx, this.deps.blobs, imageId),
        }
      : null;
  }

  private async attachment(tx: Transaction, id: string, attachmentId: string) {
    await this.find(tx, id);
    const file = (await this.attachments(tx, id)).find((entry) => entry.id === attachmentId);
    if (!file) throw new NotFoundError();
    return file;
  }

  async removeAttachment(id: string, attachmentId: string): Promise<void> {
    const file = await withOrg(this.ctx, async (tx) => {
      const found = await this.attachment(tx, id, attachmentId);
      await tx.execute(sql`delete from mail_draft_attachments
        where organization_id = ${this.ctx.orgId} and id = ${attachmentId}`);
      return found;
    });
    await releaseContentBlobs(this.ctx, this.deps.blobs, [file.blobId]);
  }

  async readAttachment(id: string, attachmentId: string) {
    const file = await withOrg(this.ctx, (tx) => this.attachment(tx, id, attachmentId));
    return {
      name: file.name,
      size: file.size,
      mediaType: file.mediaType,
      body: await openContentBlob(this.ctx, this.deps.blobs, file.blobId),
    };
  }
}
