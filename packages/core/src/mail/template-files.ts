import { type SQL, sql } from "drizzle-orm";
import { ValidationError } from "../errors";
import type { OrgContext, Transaction } from "../tenancy/types";
import { emailImageIds, keepEmailImages } from "./email-html";

const MB = 1024 * 1024;
export const TEMPLATE_ATTACHMENTS_MAX = 10;
export const TEMPLATE_ATTACHMENTS_MAX_BYTES = 3 * MB;
export const TEMPLATE_IMAGE_MAX_BYTES = 3 * MB;
/** All images of one template together. */
export const TEMPLATE_IMAGES_MAX_BYTES = 10 * MB;
const ABANDONED_AFTER_HOURS = 24;

export interface TemplateFile {
  id: string;
  name: string;
  size: number;
}

export interface TemplateFileRow {
  id: string;
  template_id: string | null;
  blob_id: string;
  name: string;
  inline: boolean;
  byte_size: string;
  media_type: string;
}

const list = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

/**
 * The files the reader may use: those of templates they can see (`visible`, about `t`) and their
 * own uploads that no saved template holds yet.
 */
export async function readableFiles(
  tx: Transaction,
  { orgId, userId }: OrgContext,
  visible: SQL,
  where: SQL,
  lock = false,
): Promise<TemplateFileRow[]> {
  const result = await tx.execute(sql`
    select f.id, f.template_id, f.blob_id, f.name, f.inline, b.byte_size, b.media_type
    from email_template_files f
    join content_blobs b on b.organization_id = f.organization_id and b.id = f.blob_id
    left join email_templates t on t.organization_id = f.organization_id and t.id = f.template_id
    where f.organization_id = ${orgId} and (${where})
      and ((f.template_id is null and f.created_by = ${userId})
        or (t.id is not null and ${visible}))
    order by f.created_at, f.id ${lock ? sql`for update of f` : sql``}`);
  return result.rows as unknown as TemplateFileRow[];
}

const sizeOf = (files: readonly TemplateFileRow[]) =>
  files.reduce((sum, file) => sum + Number(file.byte_size), 0);

/**
 * Makes the template hold exactly the images its body shows and the given attachments. A new
 * upload is taken over, a file of another template is copied. Images that do not exist for this
 * person are taken out of the body. Without `attachmentIds` the attachments stay as they are.
 */
export async function linkFiles(
  tx: Transaction,
  ctx: OrgContext,
  visible: SQL,
  templateId: string,
  body: string,
  attachmentIds: readonly string[] | undefined,
): Promise<{ body: string; released: string[] }> {
  const { orgId, userId } = ctx;
  const images = emailImageIds(body);
  const parts = [
    ...(images.length ? [sql`(f.inline and f.blob_id in (${list(images)}))`] : []),
    ...(attachmentIds?.length ? [sql`(not f.inline and f.id in (${list(attachmentIds)}))`] : []),
  ];
  const found = parts.length
    ? await readableFiles(tx, ctx, visible, sql.join(parts, sql` or `), true)
    : [];
  // The template's own file first, then a new upload, then one of another template.
  const rank = (file: TemplateFileRow) =>
    file.template_id === templateId ? 0 : file.template_id === null ? 1 : 2;
  found.sort((a, b) => rank(a) - rank(b));
  const shown = images.flatMap((id) => found.find((f) => f.inline && f.blob_id === id) ?? []);
  const attached = [...new Set(attachmentIds)].map((id) => {
    const file = found.find((f) => !f.inline && f.id === id);
    if (!file) throw new ValidationError({ attachmentIds: ["This file no longer exists."] });
    return file;
  });
  const limit = (message: string) => new ValidationError({ file: [message] }, message, "limit");
  if (
    attached.length > TEMPLATE_ATTACHMENTS_MAX ||
    sizeOf(attached) > TEMPLATE_ATTACHMENTS_MAX_BYTES
  ) {
    throw limit("Attach at most 10 files, up to 3 MB in total.");
  }
  if (sizeOf(shown) > TEMPLATE_IMAGES_MAX_BYTES) {
    throw limit("The images of a template can be up to 10 MB in total.");
  }
  const kept: string[] = [];
  for (const file of [...shown, ...attached]) {
    if (rank(file) === 2) {
      const copy = await tx.execute(sql`
        insert into email_template_files
          (organization_id, template_id, blob_id, name, inline, created_by)
        values (${orgId}, ${templateId}, ${file.blob_id}, ${file.name}, ${file.inline}, ${userId})
        returning id`);
      kept.push((copy.rows[0] as { id: string }).id);
      continue;
    }
    if (rank(file) === 1) {
      await tx.execute(sql`update email_template_files set template_id = ${templateId}
        where organization_id = ${orgId} and id = ${file.id}`);
    }
    kept.push(file.id);
  }
  const removed = await tx.execute(sql`delete from email_template_files
    where organization_id = ${orgId} and template_id = ${templateId}
      ${attachmentIds ? sql`` : sql`and inline`}
      ${kept.length ? sql`and id not in (${list(kept)})` : sql``}
    returning blob_id`);
  const readable = new Set(shown.map((file) => file.blob_id));
  return {
    body: keepEmailImages(body, (id) => readable.has(id)),
    released: removed.rows.map((row) => row.blob_id as string),
  };
}

/** Forgets uploads of editors that were closed without saving; returns their blobs. */
export async function dropAbandonedFiles(tx: Transaction, orgId: string): Promise<string[]> {
  const result = await tx.execute(sql`delete from email_template_files
    where organization_id = ${orgId} and template_id is null
      and created_at < now() - make_interval(hours => ${ABANDONED_AFTER_HOURS}::int)
    returning blob_id`);
  return result.rows.map((row) => row.blob_id as string);
}
