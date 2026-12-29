import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { closedModules } from "../access";
import type { BlobStore } from "../attachments/blob-store";
import {
  openContentBlob,
  releaseContentBlobs,
  storeContentBlob,
} from "../attachments/content-blobs";
import { FilePolicyError, resolveAllowedType } from "../attachments/file-policy";
import { ConflictError, errorText, NotFoundError, parseInput, ValidationError } from "../errors";
import { isMadeModule } from "../records/made-modules";
import { userNameMap, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { sanitizeEmailHtml } from "./email-html";
import {
  dropAbandonedFiles,
  linkFiles,
  readableFiles,
  TEMPLATE_ATTACHMENTS_MAX_BYTES,
  TEMPLATE_IMAGE_MAX_BYTES,
  type TemplateFile,
  type TemplateFileRow,
} from "./template-files";

/** Modules whose records can be the source of merge fields. */
export const EMAIL_TEMPLATE_MODULES = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Tasks",
  "Events",
  "Calls",
  "Products",
  "Quotes",
  "Sales_Orders",
  "Purchase_Orders",
  "Invoices",
  "Campaigns",
  "Vendors",
  "Price_Books",
  "Cases",
  "Solutions",
  "Services__s",
  "Appointments__s",
] as const;
/** Also the modules an organization made itself; the record service says whether one exists. */
export const isEmailTemplateModule = (module: string): boolean =>
  (EMAIL_TEMPLATE_MODULES as readonly string[]).includes(module) || isMadeModule(module);
export const emailTemplateModuleSchema = z.string().refine(isEmailTemplateModule);
export const EMAIL_BODY_MAX_BYTES = 1024 * 1024;

export type TemplateVisibility = "private" | "shared" | "public";

export interface EmailTemplate {
  id: string;
  module: string;
  name: string;
  subject: string;
  status: "draft" | "active";
  visibility: TemplateVisibility;
  folderId: string | null;
  createdBy: string;
  modifiedBy: string;
  modifiedAt: string;
  lastUsedAt: string | null;
  isFavorite: boolean;
  isMine: boolean;
  /** An email of a cadence, a workflow rule or a macro uses it. */
  isAssociated: boolean;
}

export interface EmailTemplateContent extends EmailTemplate {
  bodyHtml: string;
  attachments: TemplateFile[];
}

export interface EmailTemplateFolder {
  id: string;
  name: string;
  isMine: boolean;
}

export type TemplateSharee = { type: "user" | "role"; id: string };
export interface TemplateSharing {
  visibility: TemplateVisibility;
  shares: (TemplateSharee & { name: string })[];
}

export const emailBodySchema = z
  .string()
  .refine((html) => Buffer.byteLength(html, "utf8") <= EMAIL_BODY_MAX_BYTES, {
    message: "The message is longer than 1 MB.",
  })
  // PostgreSQL text cannot hold this character.
  .transform((html) => html.replaceAll("\u0000", ""));

const oneLine = (max: number) =>
  z
    .string()
    // biome-ignore lint/suspicious/noControlCharactersInRegex: names and subjects are one line.
    .transform((value) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim())
    .pipe(z.string().max(max));
const nameSchema = (max: number) => oneLine(max).pipe(z.string().min(1, "Enter a name."));

const templateSchema = z.object({
  module: emailTemplateModuleSchema,
  name: nameSchema(200),
  subject: oneLine(998).default(""),
  bodyHtml: emailBodySchema.default(""),
  status: z.enum(["draft", "active"]).default("active"),
  folderId: z.uuid().nullable().default(null),
  /** Files of this template, new uploads, or files of another template (they are copied). */
  attachmentIds: z.array(z.uuid()).max(100).default([]),
});
const sharingSchema = z.object({
  visibility: z.enum(["private", "shared", "public"]),
  shares: z
    .array(z.object({ type: z.enum(["user", "role"]), id: z.uuid() }))
    .max(200)
    .default([]),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Row {
  id: string;
  module: string;
  name: string;
  subject: string;
  body_html: string;
  status: "draft" | "active";
  visibility: TemplateVisibility;
  folder_id: string | null;
  created_by: string;
  modified_by: string;
  modified_at: string;
  last_used_at: string | null;
  favorite: boolean;
  associated: boolean;
}

/**
 * Email templates. Everyone sees their own, public ones and those shared with them; a draft is its
 * creator's alone. Any other template gives the same not-found answer as a missing one. Whether a
 * person may change templates at all is the caller's check (`manageTemplates` of the profile).
 */
export class EmailTemplateStore {
  /** `blobs` is needed to upload and read files; without it unused bytes wait for the sweep. */
  constructor(
    private readonly ctx: OrgContext,
    private readonly blobs?: BlobStore,
  ) {}

  private visible(): SQL {
    const { orgId, userId } = this.ctx;
    return sql`(t.created_by = ${userId} or (t.status = 'active' and (
      t.visibility = 'public' or (t.visibility = 'shared' and exists (
        select 1 from email_template_shares s
        where s.organization_id = ${orgId} and s.template_id = t.id
          and (s.user_id = ${userId} or s.role_id = (
            select m.role_id from member_access m
            where m.organization_id = ${orgId} and m.user_id = ${userId}))
      )))))`;
  }

  private async rows(tx: Transaction, where: SQL): Promise<Row[]> {
    const { orgId, userId } = this.ctx;
    // Templates of a team module are not there for others (ADR 0046).
    const closed = JSON.stringify([...(await closedModules(this.ctx))]);
    const result = await tx.execute(sql`
      select t.*, exists (select 1 from email_template_favorites f
        where f.organization_id = ${orgId} and f.template_id = t.id and f.user_id = ${userId}
      ) as favorite,
      exists (select 1 from cadences c join cadence_versions v
        on v.organization_id = c.organization_id and v.id in (c.draft_version_id, c.published_version_id)
        where c.organization_id = ${orgId} and v.steps @> jsonb_build_array(
          jsonb_build_object('kind', 'email', 'templateId', t.id::text))
      ) or exists (select 1 from workflow_rules w
        where w.organization_id = ${orgId} and jsonb_path_exists(w.branches,
          '$.**.templateId ? (@ == $id)', jsonb_build_object('id', t.id::text))
      ) or exists (select 1 from automation_actions a
        where a.organization_id = ${orgId} and a.config->>'templateId' = t.id::text
      ) or exists (select 1 from connected_workflows n
        where n.organization_id = ${orgId} and jsonb_path_exists(
          jsonb_build_array(n.published, n.draft), '$.**.templateId ? (@ == $id)',
          jsonb_build_object('id', t.id::text))
      ) or exists (select 1 from macros o
        where o.organization_id = ${orgId}
          and o.actions @> jsonb_build_array(jsonb_build_object('templateId', t.id::text))
      ) as associated
      from email_templates t
      where t.organization_id = ${orgId} and ${this.visible()} and ${where}
        and t.module not in (select jsonb_array_elements_text(${closed}::jsonb))
      order by t.modified_at desc, t.id`);
    return result.rows as unknown as Row[];
  }

  private async find(tx: Transaction, id: string): Promise<Row> {
    if (typeof id !== "string" || !UUID.test(id)) throw new NotFoundError();
    const row = (await this.rows(tx, sql`t.id = ${id}`))[0];
    if (!row) throw new NotFoundError();
    return row;
  }

  private present(row: Row, names: ReadonlyMap<string, string>): EmailTemplate {
    return {
      id: row.id,
      module: row.module,
      name: row.name,
      subject: row.subject,
      status: row.status,
      visibility: row.visibility,
      folderId: row.folder_id,
      createdBy: names.get(row.created_by) ?? "",
      modifiedBy: names.get(row.modified_by) ?? "",
      modifiedAt: new Date(row.modified_at).toISOString(),
      lastUsedAt: row.last_used_at === null ? null : new Date(row.last_used_at).toISOString(),
      isFavorite: row.favorite,
      isAssociated: row.associated,
      isMine: row.created_by === this.ctx.userId,
    };
  }

  async list(): Promise<EmailTemplate[]> {
    const rows = await withOrg(this.ctx, (tx) => this.rows(tx, sql`true`));
    const names = await userNameMap(this.ctx);
    return rows.map((row) => this.present(row, names));
  }

  async get(id: string): Promise<EmailTemplateContent> {
    const { row, files } = await withOrg(this.ctx, async (tx) => ({
      row: await this.find(tx, id),
      files: await this.filesOf(tx, id),
    }));
    return {
      ...this.present(row, await userNameMap(this.ctx)),
      bodyHtml: row.body_html,
      attachments: files
        .filter((file) => !file.inline)
        .map((file) => ({ id: file.id, name: file.name, size: Number(file.byte_size) })),
    };
  }

  async create(input: unknown): Promise<EmailTemplateContent> {
    const value = parseInput(templateSchema, input);
    const { orgId, userId } = this.ctx;
    const body = sanitizeEmailHtml(value.bodyHtml);
    const id = await withOrg(this.ctx, async (tx) => {
      await this.assertFolder(tx, value.folderId);
      const result = await tx.execute(sql`
        insert into email_templates (organization_id, module, name, subject, body_html, status,
          visibility, folder_id, created_by, modified_by)
        values (${orgId}, ${value.module}, ${value.name}, ${value.subject},
          ${body}, ${value.status}, 'private', ${value.folderId},
          ${userId}, ${userId})
        returning id`);
      const { id } = result.rows[0] as { id: string };
      const linked = await linkFiles(tx, this.ctx, this.visible(), id, body, value.attachmentIds);
      if (linked.body !== body) {
        await tx.execute(sql`update email_templates set body_html = ${linked.body}
          where organization_id = ${orgId} and id = ${id}`);
      }
      return id;
    });
    return this.get(id);
  }

  /** Changes the given parts. The module stays: the merge fields belong to it. */
  async update(id: string, input: unknown): Promise<EmailTemplateContent> {
    const given = parseInput(templateSchema.omit({ module: true }).partial(), input);
    const has = (key: string) => typeof input === "object" && input !== null && key in input;
    const released = await withOrg(this.ctx, async (tx) => {
      const row = await this.find(tx, id);
      const next = {
        name: given.name ?? row.name,
        subject: has("subject") ? (given.subject ?? "") : row.subject,
        body: has("bodyHtml") ? sanitizeEmailHtml(given.bodyHtml ?? "") : row.body_html,
        status: has("status") ? (given.status ?? row.status) : row.status,
        folder: has("folderId") ? (given.folderId ?? null) : row.folder_id,
      };
      if (next.status === "draft" && row.created_by !== this.ctx.userId) {
        throw new ValidationError({ status: ["Only its creator can turn this into a draft."] });
      }
      if (next.folder !== row.folder_id) await this.assertFolder(tx, next.folder);
      const files =
        has("bodyHtml") || has("attachmentIds")
          ? await linkFiles(
              tx,
              this.ctx,
              this.visible(),
              id,
              next.body,
              has("attachmentIds") ? (given.attachmentIds ?? []) : undefined,
            )
          : { body: next.body, released: [] };
      await tx.execute(sql`
        update email_templates set name = ${next.name}, subject = ${next.subject},
          body_html = ${files.body}, status = ${next.status}, folder_id = ${next.folder},
          modified_by = ${this.ctx.userId}, modified_at = now()
        where organization_id = ${this.ctx.orgId} and id = ${id}`);
      return files.released;
    });
    await this.release(released);
    return this.get(id);
  }

  /** A private copy; sharing and favorites are not copied. */
  async clone(id: string, name: unknown): Promise<EmailTemplateContent> {
    const source = await this.get(id);
    const mine = (await this.listFolders()).some((folder) => folder.id === source.folderId);
    return this.create({
      module: source.module,
      name,
      subject: source.subject,
      bodyHtml: source.bodyHtml,
      status: source.status,
      folderId: mine ? source.folderId : null,
      attachmentIds: source.attachments.map((file) => file.id),
    });
  }

  async delete(id: string): Promise<void> {
    const files = await withOrg(this.ctx, async (tx) => {
      await this.find(tx, id);
      const held = await this.filesOf(tx, id);
      await tx.execute(
        sql`delete from email_templates where organization_id = ${this.ctx.orgId} and id = ${id}`,
      );
      return held.map((file) => file.blob_id);
    });
    await this.release(files);
  }

  // ----- files -------------------------------------------------------------

  /** Images and attachments of a template the reader can see. `lock` holds them for a copy. */
  async filesOf(tx: Transaction, id: string, lock = false): Promise<TemplateFileRow[]> {
    await this.find(tx, id);
    return readableFiles(tx, this.ctx, this.visible(), sql`f.template_id = ${id}`, lock);
  }

  private async release(blobIds: readonly string[]): Promise<void> {
    if (this.blobs) await releaseContentBlobs(this.ctx, this.blobs, blobIds);
  }

  private storage(): BlobStore {
    if (!this.blobs) throw new Error("This template store was opened without file storage");
    return this.blobs;
  }

  /** Stores a file for a template that is saved later. An image is named by `imageId` in the body. */
  async upload(
    upload: {
      body: ReadableStream<Uint8Array>;
      fileName: string;
      mediaType?: string;
      size?: number;
    },
    use: "image" | "attachment",
  ): Promise<TemplateFile & { imageId: string }> {
    const name = upload.fileName.normalize("NFC").trim();
    if (!name || name.length > 255) throw new ValidationError({ file: ["Invalid file name."] });
    const inline = use === "image";
    if (inline && !resolveAllowedType({ fileName: name }).mediaType.startsWith("image/")) {
      throw new FilePolicyError("type_not_allowed", "Only images can be shown in a message");
    }
    const blobs = this.storage();
    const { orgId, userId } = this.ctx;
    await this.release(await withOrg(this.ctx, (tx) => dropAbandonedFiles(tx, orgId)));
    return storeContentBlob(
      this.ctx,
      blobs,
      {
        body: upload.body,
        fileName: name,
        mediaType: upload.mediaType,
        maxBytes: inline ? TEMPLATE_IMAGE_MAX_BYTES : TEMPLATE_ATTACHMENTS_MAX_BYTES,
        expectedBytes: upload.size,
      },
      async (tx, blob) => {
        const result = await tx.execute(sql`
          insert into email_template_files (organization_id, blob_id, name, inline, created_by)
          values (${orgId}, ${blob.id}, ${name}, ${inline}, ${userId}) returning id`);
        const { id } = result.rows[0] as { id: string };
        return { id, name, size: blob.size, imageId: blob.id };
      },
    );
  }

  private async open(where: SQL) {
    const blobs = this.storage();
    const file = (
      await withOrg(this.ctx, (tx) => readableFiles(tx, this.ctx, this.visible(), where))
    )[0];
    if (!file) return null;
    return {
      name: file.name,
      size: Number(file.byte_size),
      mediaType: file.media_type,
      body: await openContentBlob(this.ctx, blobs, file.blob_id),
    };
  }

  async readFile(id: string) {
    const file = UUID.test(id) ? await this.open(sql`not f.inline and f.id = ${id}`) : null;
    if (!file) throw new NotFoundError();
    return file;
  }

  /** The image a body shows, or null when no template the reader can see has it. */
  async readImage(imageId: string) {
    return UUID.test(imageId) ? this.open(sql`f.inline and f.blob_id = ${imageId}`) : null;
  }

  async setFavorite(id: string, favorite: boolean): Promise<void> {
    const { orgId, userId } = this.ctx;
    await withOrg(this.ctx, async (tx) => {
      await this.find(tx, id);
      await tx.execute(
        favorite
          ? sql`insert into email_template_favorites (organization_id, template_id, user_id)
              values (${orgId}, ${id}, ${userId}) on conflict do nothing`
          : sql`delete from email_template_favorites where organization_id = ${orgId}
              and template_id = ${id} and user_id = ${userId}`,
      );
    });
  }

  async markUsed(id: string): Promise<void> {
    await withOrg(this.ctx, (tx) =>
      tx.execute(sql`update email_templates set last_used_at = now()
        where organization_id = ${this.ctx.orgId} and id = ${id}`),
    );
  }

  // ----- sharing -----------------------------------------------------------

  async getSharing(id: string): Promise<TemplateSharing> {
    return withOrg(this.ctx, async (tx) => {
      const row = await this.find(tx, id);
      const result = await tx.execute(sql`
        select case when s.user_id is null then 'role' else 'user' end as type,
          coalesce(s.user_id, s.role_id) as id, coalesce(u.name, r.name) as name
        from email_template_shares s
        left join users u on u.id = s.user_id
        left join access_roles r on r.organization_id = s.organization_id and r.id = s.role_id
        where s.organization_id = ${this.ctx.orgId} and s.template_id = ${id}
        order by type desc, lower(coalesce(u.name, r.name))`);
      return {
        visibility: row.visibility,
        shares: result.rows as unknown as TemplateSharing["shares"],
      };
    });
  }

  async setSharing(id: string, input: unknown): Promise<TemplateSharing> {
    const { visibility, shares } = parseInput(sharingSchema, input);
    if (visibility === "shared" && shares.length === 0) {
      throw new ValidationError({ shares: ["Choose at least one person or role."] });
    }
    const { orgId } = this.ctx;
    await withOrg(this.ctx, async (tx) => {
      const row = await this.find(tx, id);
      if (visibility === "private" && row.created_by !== this.ctx.userId) {
        throw new ValidationError({ visibility: ["Only its creator can make this private."] });
      }
      await tx.execute(sql`update email_templates set visibility = ${visibility}
        where organization_id = ${orgId} and id = ${id}`);
      await tx.execute(sql`delete from email_template_shares
        where organization_id = ${orgId} and template_id = ${id}`);
      if (visibility !== "shared") return;
      const seen = new Set<string>();
      for (const share of shares) {
        if (seen.has(`${share.type}:${share.id}`)) continue;
        seen.add(`${share.type}:${share.id}`);
        const added = await tx.execute(
          share.type === "user"
            ? sql`insert into email_template_shares (organization_id, template_id, user_id)
                select ${orgId}, ${id}, m.user_id from memberships m
                where m.organization_id = ${orgId} and m.user_id = ${share.id} returning id`
            : sql`insert into email_template_shares (organization_id, template_id, role_id)
                select ${orgId}, ${id}, r.id from access_roles r
                where r.organization_id = ${orgId} and r.id = ${share.id} for key share returning id`,
        );
        if (added.rows.length === 0) {
          throw new ValidationError({ shares: ["This person or role no longer exists."] });
        }
      }
    });
    return this.getSharing(id);
  }

  // ----- folders -----------------------------------------------------------

  private async folders(tx: Transaction): Promise<EmailTemplateFolder[]> {
    const { orgId, userId } = this.ctx;
    const result = await tx.execute(sql`
      select f.id, f.name, f.created_by = ${userId} as mine from email_template_folders f
      where f.organization_id = ${orgId} and (f.created_by = ${userId} or exists (
        select 1 from email_templates t
        where t.organization_id = ${orgId} and t.folder_id = f.id and ${this.visible()}))
      order by lower(f.name), f.id`);
    return (result.rows as { id: string; name: string; mine: boolean }[]).map((row) => ({
      id: row.id,
      name: row.name,
      isMine: row.mine,
    }));
  }

  private async assertFolder(tx: Transaction, id: string | null): Promise<void> {
    if (id === null) return;
    if (!(await this.folders(tx)).some((folder) => folder.id === id)) {
      throw new ValidationError({ folderId: ["This folder no longer exists."] });
    }
  }

  /** The reader's own folders, and others' folders that hold a template the reader can see. */
  listFolders(): Promise<EmailTemplateFolder[]> {
    return withOrg(this.ctx, (tx) => this.folders(tx));
  }

  async createFolder(name: unknown): Promise<EmailTemplateFolder> {
    const value = parseInput(z.object({ name: nameSchema(100) }), { name }).name;
    return withOrg(this.ctx, async (tx) => {
      const result = await tx.execute(sql`
        insert into email_template_folders (organization_id, name, created_by)
        values (${this.ctx.orgId}, ${value}, ${this.ctx.userId})
        on conflict do nothing returning id`);
      const id = (result.rows[0] as { id: string } | undefined)?.id;
      if (!id)
        throw new ConflictError(
          errorText("folderExists", "You already have a folder with this name."),
        );
      return { id, name: value, isMine: true };
    });
  }

  private async ownFolder(tx: Transaction, id: string): Promise<EmailTemplateFolder> {
    const folder = (await this.folders(tx)).find((entry) => entry.id === id && entry.isMine);
    if (!folder) throw new NotFoundError();
    return folder;
  }

  async renameFolder(id: string, name: unknown): Promise<EmailTemplateFolder> {
    const value = parseInput(z.object({ name: nameSchema(100) }), { name }).name;
    return withOrg(this.ctx, async (tx) => {
      await this.ownFolder(tx, id);
      const taken = await tx.execute(sql`select 1 from email_template_folders
        where organization_id = ${this.ctx.orgId} and created_by = ${this.ctx.userId}
          and lower(name) = lower(${value}) and id <> ${id}`);
      if (taken.rows.length > 0) {
        throw new ConflictError(
          errorText("folderExists", "You already have a folder with this name."),
        );
      }
      await tx.execute(sql`update email_template_folders set name = ${value}
        where organization_id = ${this.ctx.orgId} and id = ${id}`);
      return { id, name: value, isMine: true };
    });
  }

  /** The templates stay; they are only taken out of the folder. */
  async deleteFolder(id: string): Promise<void> {
    await withOrg(this.ctx, async (tx) => {
      await this.ownFolder(tx, id);
      await tx.execute(sql`update email_templates set folder_id = null
        where organization_id = ${this.ctx.orgId} and folder_id = ${id}`);
      await tx.execute(sql`delete from email_template_folders
        where organization_id = ${this.ctx.orgId} and id = ${id}`);
    });
  }
}
