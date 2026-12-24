import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { can, closedModules, getAccessSnapshot } from "../access";
import type { BlobStore } from "../attachments/blob-store";
import {
  openContentBlob,
  releaseContentBlobs,
  storeContentBlob,
} from "../attachments/content-blobs";
import { FilePolicyError } from "../attachments/file-policy";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  parseInput,
  ValidationError,
} from "../errors";
import { isMadeModule } from "../records/made-modules";
import { userNameMap, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  type DocumentModule,
  INVENTORY_TEMPLATE_MODULES,
  imagesOf,
  isDocumentModule,
  isMergeModule,
  keepImages,
  TEMPLATE_USES,
  type TemplateDefinition,
  type TemplateUse,
  templateDefinitionSchema,
} from "./model";
import { isPrintableImage } from "./pdf";
import { READY_NAMES, standardDefinition } from "./ready";

export const TEMPLATE_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
/** All images of one template together: the file has to fit into an e-mail. */
export const TEMPLATE_IMAGES_MAX_BYTES = 10 * 1024 * 1024;
const ABANDONED_AFTER_HOURS = 24;

export type TemplateVisibility = "private" | "shared" | "public";
export interface InventoryTemplate {
  id: string;
  use: TemplateUse;
  module: string;
  name: string;
  kind: TemplateDefinition["kind"];
  revision: number;
  /** Came with the product; its name is shown in the reader's language until somebody renames it. */
  isReady: boolean;
  visibility: TemplateVisibility;
  folderId: string | null;
  /** Empty for a ready template nobody has changed. */
  modifiedBy: string;
  modifiedAt: string;
  lastUsedAt: string | null;
  isFavorite: boolean;
  isMine: boolean;
  isDefault: boolean;
  canEdit: boolean;
}
export interface InventoryTemplateContent extends InventoryTemplate {
  definition: TemplateDefinition;
}
export interface InventoryTemplateFolder {
  id: string;
  name: string;
  isMine: boolean;
}
export type TemplateShareKind = "user" | "role" | "group";
export interface InventoryTemplateSharing {
  visibility: TemplateVisibility;
  publicEdit: boolean;
  shares: { type: TemplateShareKind; id: string; name: string; canEdit: boolean }[];
}
export interface ShareTargets {
  users: { id: string; name: string }[];
  roles: { id: string; name: string }[];
  groups: { id: string; name: string }[];
}

const nameSchema = (max: number) =>
  z
    .string()
    // biome-ignore lint/suspicious/noControlCharactersInRegex: a name is one line.
    .transform((value) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim())
    .pipe(z.string().min(1, "Enter a name.").max(max));
const createSchema = z
  .object({
    use: z.enum(TEMPLATE_USES).default("document"),
    module: z.string().max(100),
    name: nameSchema(200),
    definition: templateDefinitionSchema,
    folderId: z.uuid().nullable().default(null),
  })
  .refine(
    ({ use, module }) => (use === "merge" ? isMergeModule(module) : isDocumentModule(module)),
    {
      path: ["module"],
      message: "Choose a module.",
    },
  );
const updateSchema = z.object({
  name: nameSchema(200).optional(),
  definition: templateDefinitionSchema.optional(),
  folderId: z.uuid().nullable().optional(),
  /** The revision the change was made from; without it the change is not about the content. */
  revision: z.number().int().optional(),
});
const sharingSchema = z.object({
  visibility: z.enum(["private", "shared", "public"]),
  publicEdit: z.boolean().default(false),
  shares: z
    .array(
      z.object({
        type: z.enum(["user", "role", "group"]),
        id: z.uuid(),
        canEdit: z.boolean().default(false),
      }),
    )
    .max(200)
    .default([]),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const list = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

interface Row {
  id: string;
  use: TemplateUse;
  module: string;
  name: string;
  kind: TemplateDefinition["kind"];
  revision: number;
  ready: boolean;
  visibility: TemplateVisibility;
  public_edit: boolean;
  folder_id: string | null;
  created_by: string | null;
  modified_by: string | null;
  modified_at: string;
  last_used_at: string | null;
  favorite: boolean;
  is_default: boolean;
  shared_edit: boolean;
}
interface FileRow {
  id: string;
  template_id: string | null;
  blob_id: string;
  name: string;
  byte_size: string;
  media_type: string;
}
type Reader = {
  groups: readonly string[];
  /** Team modules this person does not open: their templates are not there (ADR 0046). */
  closed: readonly string[];
  admin: boolean;
  manages: boolean;
};

const folderTaken = () =>
  new ConflictError(errorText("folderExists", "You already have a folder with this name."));

/**
 * Templates of printed documents (ADR 0048) and of mail merge (ADR 0052). Everyone sees their own, public ones and those shared
 * with them, their role or their group; any other template gives the same not-found answer as a
 * missing one. Changing one needs the profile's `manageTemplates` and, for a template of somebody
 * else, that it is shared for editing; administrators may change every template they see.
 */
export class InventoryTemplateStore {
  constructor(
    private readonly ctx: OrgContext,
    private readonly blobs: BlobStore,
  ) {}

  private known: Promise<Reader> | undefined;
  private reader(): Promise<Reader> {
    this.known ??= getAccessSnapshot(this.ctx).then(async (access) => {
      const admin = access.profileKind === "administrator";
      return {
        groups: [...(access.groupIds ?? [])],
        closed: [...(await closedModules(this.ctx))],
        admin,
        manages: admin || access.permissions.admin.manageTemplates,
      };
    });
    return this.known;
  }
  private async manager(): Promise<Reader> {
    const reader = await this.reader();
    if (!reader.manages) throw new ForbiddenError(undefined, "permission_denied");
    return reader;
  }

  /** A share of template `t` that reaches the reader. */
  private share({ groups }: Reader, extra: SQL = sql``): SQL {
    const { orgId, userId } = this.ctx;
    return sql`exists (select 1 from inventory_template_shares s
      where s.organization_id = ${orgId} and s.template_id = t.id
        and (s.user_id = ${userId} or s.role_id = (
          select m.role_id from member_access m
          where m.organization_id = ${orgId} and m.user_id = ${userId})
          ${groups.length ? sql`or s.group_id in (${list(groups)})` : sql``}) ${extra})`;
  }
  private visible(reader: Reader): SQL {
    return sql`(t.created_by = ${this.ctx.userId} or t.visibility = 'public'
      or (t.visibility = 'shared' and ${this.share(reader)}))`;
  }

  private async rows(tx: Transaction, reader: Reader, where: SQL): Promise<Row[]> {
    const { orgId, userId } = this.ctx;
    const result = await tx.execute(sql`
      select t.id, t.use, t.module, t.name, t.definition->>'kind' as kind, t.revision, t.ready,
        t.visibility, t.public_edit, t.folder_id, t.created_by, t.modified_by, t.modified_at,
        t.last_used_at,
        exists (select 1 from inventory_template_favorites f where f.organization_id = ${orgId}
          and f.template_id = t.id and f.user_id = ${userId}) as favorite,
        exists (select 1 from inventory_template_defaults d where d.organization_id = ${orgId}
          and d.template_id = t.id) as is_default,
        ${this.share(reader, sql`and s.can_edit`)} as shared_edit
      from inventory_templates t
      where t.organization_id = ${orgId} and ${this.visible(reader)} and ${where}
        ${reader.closed.length ? sql`and t.module not in (select jsonb_array_elements_text(${JSON.stringify(reader.closed)}::jsonb))` : sql``}
      order by t.modified_at desc, t.id`);
    return result.rows as unknown as Row[];
  }

  private canEdit(row: Row, reader: Reader): boolean {
    if (!reader.manages) return false;
    if (reader.admin || row.ready || row.created_by === this.ctx.userId) return true;
    return row.visibility === "public"
      ? row.public_edit
      : row.visibility === "shared" && row.shared_edit;
  }
  private async find(tx: Transaction, reader: Reader, id: unknown): Promise<Row> {
    if (typeof id !== "string" || !UUID.test(id)) throw new NotFoundError();
    const row = (await this.rows(tx, reader, sql`t.id = ${id}`))[0];
    if (!row) throw new NotFoundError();
    return row;
  }
  private async editable(tx: Transaction, reader: Reader, id: string): Promise<Row> {
    const row = await this.find(tx, reader, id);
    if (!this.canEdit(row, reader)) throw new ForbiddenError(undefined, "permission_denied");
    return row;
  }

  private present(row: Row, reader: Reader, names: ReadonlyMap<string, string>): InventoryTemplate {
    return {
      id: row.id,
      use: row.use,
      module: row.module,
      name: row.name,
      kind: row.kind,
      revision: row.revision,
      isReady: row.ready,
      visibility: row.visibility,
      folderId: row.folder_id,
      modifiedBy: row.modified_by ? (names.get(row.modified_by) ?? "") : "",
      modifiedAt: new Date(row.modified_at).toISOString(),
      lastUsedAt: row.last_used_at === null ? null : new Date(row.last_used_at).toISOString(),
      isFavorite: row.favorite,
      isMine: row.created_by === this.ctx.userId,
      isDefault: row.is_default,
      canEdit: this.canEdit(row, reader),
    };
  }

  /** Adds the ready templates once per organization. */
  private async addReady(tx: Transaction): Promise<void> {
    const { orgId } = this.ctx;
    const known = await tx.execute(
      sql`select 1 from inventory_template_ready where organization_id = ${orgId}`,
    );
    if (known.rows.length) return;
    const first = await tx.execute(sql`insert into inventory_template_ready (organization_id)
      values (${orgId}) on conflict do nothing returning organization_id`);
    if (!first.rows.length) return;
    for (const module of INVENTORY_TEMPLATE_MODULES)
      await tx.execute(sql`insert into inventory_templates
        (organization_id, module, name, definition, ready, visibility)
        values (${orgId}, ${module}, ${READY_NAMES[module]},
          ${JSON.stringify(standardDefinition(module))}::jsonb, true, 'public')`);
  }

  async list(module?: string, use: TemplateUse = "document"): Promise<InventoryTemplate[]> {
    const reader = await this.reader();
    const rows = await withOrg(this.ctx, async (tx) => {
      if (use === "document") await this.addReady(tx);
      return this.rows(
        tx,
        reader,
        module ? sql`t.use = ${use} and t.module = ${module}` : sql`t.use = ${use}`,
      );
    });
    const names = await userNameMap(this.ctx);
    const templates = rows.map((row) => this.present(row, reader, names));
    // Everybody sees a default. Without one the ready template prints.
    return templates.map((template) =>
      template.isReady &&
      !templates.some((other) => other.module === template.module && other.isDefault)
        ? { ...template, isDefault: true }
        : template,
    );
  }

  async get(id: string): Promise<InventoryTemplateContent> {
    const reader = await this.reader();
    const { row, definition } = await withOrg(this.ctx, async (tx) => ({
      row: await this.find(tx, reader, id),
      definition: await this.definitionOf(tx, id),
    }));
    return { ...this.present(row, reader, await userNameMap(this.ctx)), definition };
  }
  private async definitionOf(tx: Transaction, id: string): Promise<TemplateDefinition> {
    const result = await tx.execute(sql`select definition from inventory_templates
      where organization_id = ${this.ctx.orgId} and id = ${id}`);
    return (result.rows[0] as { definition: TemplateDefinition }).definition;
  }

  /**
   * What a document is printed with: the template asked for, the default of its layout, the ready
   * one, or, when all of them are gone, the document as it always was.
   */
  async forPrinting(
    module: DocumentModule,
    layoutId: string,
    templateId: string | null,
  ): Promise<{ id: string | null; name: string; definition: TemplateDefinition }> {
    const reader = await this.reader();
    return withOrg(this.ctx, async (tx) => {
      await this.addReady(tx);
      let row: Row | undefined;
      if (templateId) {
        row = await this.find(tx, reader, templateId);
        if (row.use !== "document" || row.module !== module) throw new NotFoundError();
      } else {
        const wanted = await tx.execute(sql`select template_id from inventory_template_defaults
          where organization_id = ${this.ctx.orgId} and module = ${module}
            and layout_id = ${layoutId}`);
        const chosen = (wanted.rows[0] as { template_id: string } | undefined)?.template_id;
        if (chosen) row = (await this.rows(tx, reader, sql`t.id = ${chosen}`))[0];
        row ??= (await this.rows(tx, reader, sql`t.ready and t.module = ${module}`))[0];
      }
      if (!row)
        return { id: null, name: READY_NAMES[module], definition: standardDefinition(module) };
      return { id: row.id, name: row.name, definition: await this.definitionOf(tx, row.id) };
    });
  }

  /** A template to fill with records of its module; one of another module is not found. */
  async forMerging(module: string, templateId: string): Promise<InventoryTemplateContent> {
    const template = await this.get(templateId);
    if (template.use !== "merge" || template.module !== module) throw new NotFoundError();
    return template;
  }

  async create(input: unknown): Promise<InventoryTemplateContent> {
    const reader = await this.manager();
    const value = parseInput(createSchema, input);
    const { orgId, userId } = this.ctx;
    if (
      !reader.admin &&
      isMadeModule(value.module) &&
      !can(await getAccessSnapshot(this.ctx), value.module, "view")
    )
      throw new NotFoundError();
    const id = await withOrg(this.ctx, async (tx) => {
      await this.assertFolder(tx, reader, value.folderId, value.use);
      const result = await tx.execute(sql`
        insert into inventory_templates (organization_id, use, module, name, definition, visibility,
          folder_id, created_by, modified_by)
        values (${orgId}, ${value.use}, ${value.module}, ${value.name}, ${JSON.stringify(value.definition)}::jsonb,
          'private', ${value.folderId}, ${userId}, ${userId}) returning id`);
      const { id } = result.rows[0] as { id: string };
      const linked = await this.linkImages(tx, reader, id, value.definition);
      await tx.execute(sql`update inventory_templates
        set definition = ${JSON.stringify(linked.definition)}::jsonb
        where organization_id = ${orgId} and id = ${id}`);
      return id;
    });
    return this.get(id);
  }

  /** Changes the given parts. The module stays: the fields belong to it. */
  async update(id: string, input: unknown): Promise<InventoryTemplateContent> {
    const reader = await this.manager();
    const value = parseInput(updateSchema, input);
    const released = await withOrg(this.ctx, async (tx) => {
      const row = await this.editable(tx, reader, id);
      await tx.execute(sql`select 1 from inventory_templates
        where organization_id = ${this.ctx.orgId} and id = ${id} for update`);
      const [now] = await this.rows(tx, reader, sql`t.id = ${id}`);
      if (value.definition && value.revision !== now?.revision)
        throw new ConflictError(
          errorText("templateChanged", "Somebody else has changed this template."),
        );
      const folder = value.folderId === undefined ? row.folder_id : value.folderId;
      if (folder !== row.folder_id) await this.assertFolder(tx, reader, folder, row.use);
      const linked = value.definition
        ? await this.linkImages(tx, reader, id, value.definition)
        : null;
      // Moving a template changes nothing about it.
      const touched = value.name !== undefined || linked !== null;
      await tx.execute(sql`update inventory_templates set
          name = ${value.name ?? row.name}, folder_id = ${folder}
          ${linked ? sql`, definition = ${JSON.stringify(linked.definition)}::jsonb, revision = revision + 1` : sql``}
          ${touched ? sql`, modified_by = ${this.ctx.userId}, modified_at = now()` : sql``}
        where organization_id = ${this.ctx.orgId} and id = ${id}`);
      return linked?.released ?? [];
    });
    await releaseContentBlobs(this.ctx, this.blobs, released);
    return this.get(id);
  }

  /** A private copy; sharing, favourites and the place as a default are not copied. */
  async clone(id: string, name: unknown): Promise<InventoryTemplateContent> {
    const { use, module, definition, folderId } = await this.get(id);
    const mine = (await this.listFolders(use)).some(
      (entry) => entry.isMine && entry.id === folderId,
    );
    return this.create({ use, module, name, definition, folderId: mine ? folderId : null });
  }

  async delete(id: string): Promise<void> {
    const reader = await this.manager();
    const blobs = await withOrg(this.ctx, async (tx) => {
      await this.editable(tx, reader, id);
      const held = await tx.execute(sql`select blob_id from inventory_template_files
        where organization_id = ${this.ctx.orgId} and template_id = ${id}`);
      await tx.execute(sql`delete from inventory_templates
        where organization_id = ${this.ctx.orgId} and id = ${id}`);
      return held.rows.map((row) => row.blob_id as string);
    });
    await releaseContentBlobs(this.ctx, this.blobs, blobs);
  }

  async setFavorite(id: string, favorite: boolean): Promise<void> {
    const { orgId, userId } = this.ctx;
    const reader = await this.reader();
    await withOrg(this.ctx, async (tx) => {
      await this.find(tx, reader, id);
      await tx.execute(
        favorite
          ? sql`insert into inventory_template_favorites (organization_id, template_id, user_id)
              values (${orgId}, ${id}, ${userId}) on conflict do nothing`
          : sql`delete from inventory_template_favorites where organization_id = ${orgId}
              and template_id = ${id} and user_id = ${userId}`,
      );
    });
  }

  async markUsed(id: string): Promise<void> {
    await withOrg(this.ctx, (tx) =>
      tx.execute(sql`update inventory_templates set last_used_at = now()
        where organization_id = ${this.ctx.orgId} and id = ${id}`),
    );
  }

  /**
   * Makes the template the default of a layout, or the ready one again (`isDefault` false). A
   * default prints for everybody, so everybody has to be able to use it.
   */
  async setDefault(id: string, layoutId: string, isDefault: boolean): Promise<void> {
    const { orgId } = this.ctx;
    const reader = await this.manager();
    await withOrg(this.ctx, async (tx) => {
      const row = await this.find(tx, reader, id);
      if (!isDefault) {
        await tx.execute(sql`delete from inventory_template_defaults
          where organization_id = ${orgId} and template_id = ${id}`);
        return;
      }
      await tx.execute(sql`select 1 from inventory_templates
        where organization_id = ${orgId} and id = ${id} for update`);
      if (row.use !== "document") throw new NotFoundError();
      if (row.visibility !== "public")
        throw new ValidationError({
          visibility: [errorText("templateNotPublic", "Share the template with everyone first.")],
        });
      await tx.execute(sql`insert into inventory_template_defaults
        (organization_id, module, layout_id, template_id)
        values (${orgId}, ${row.module}, ${layoutId}, ${id})
        on conflict (organization_id, module, layout_id)
        do update set template_id = excluded.template_id`);
    });
  }

  // ----- images ------------------------------------------------------------

  private async files(tx: Transaction, reader: Reader, where: SQL, lock = false) {
    const { orgId, userId } = this.ctx;
    const result = await tx.execute(sql`
      select f.id, f.template_id, f.blob_id, f.name, b.byte_size, b.media_type
      from inventory_template_files f
      join content_blobs b on b.organization_id = f.organization_id and b.id = f.blob_id
      left join inventory_templates t
        on t.organization_id = f.organization_id and t.id = f.template_id
      where f.organization_id = ${orgId} and (${where})
        and (f.logo or (f.template_id is null and f.created_by = ${userId})
          or (t.id is not null and ${this.visible(reader)}))
      order by f.created_at, f.id ${lock ? sql`for update of f` : sql``}`);
    return result.rows as unknown as FileRow[];
  }

  /**
   * Makes the template hold exactly the images it shows. A new upload is taken over, a file of
   * another template is copied; an image that does not exist for this person is taken out.
   */
  private async linkImages(
    tx: Transaction,
    reader: Reader,
    id: string,
    definition: TemplateDefinition,
  ): Promise<{ definition: TemplateDefinition; released: string[] }> {
    const { orgId, userId } = this.ctx;
    const wanted = imagesOf(definition);
    const found = wanted.length
      ? await this.files(tx, reader, sql`not f.logo and f.blob_id in (${list(wanted)})`, true)
      : [];
    const rank = (file: FileRow) =>
      file.template_id === id ? 0 : file.template_id === null ? 1 : 2;
    found.sort((a, b) => rank(a) - rank(b));
    const shown = wanted.flatMap((blob) => found.find((file) => file.blob_id === blob) ?? []);
    if (shown.reduce((sum, file) => sum + Number(file.byte_size), 0) > TEMPLATE_IMAGES_MAX_BYTES) {
      const message = "The images of a template can be up to 10 MB in total.";
      throw new ValidationError({ file: [message] }, message, "limit");
    }
    for (const file of shown) {
      if (rank(file) === 1)
        await tx.execute(sql`update inventory_template_files set template_id = ${id}
          where organization_id = ${orgId} and id = ${file.id}`);
      if (rank(file) === 2)
        await tx.execute(sql`insert into inventory_template_files
          (organization_id, template_id, blob_id, name, created_by)
          values (${orgId}, ${id}, ${file.blob_id}, ${file.name}, ${userId})`);
    }
    const kept = shown.map((file) => file.blob_id);
    const removed = await tx.execute(sql`delete from inventory_template_files
      where organization_id = ${orgId} and template_id = ${id}
        ${kept.length ? sql`and blob_id not in (${list(kept)})` : sql``} returning blob_id`);
    return {
      definition: keepImages(definition, (blob) => kept.includes(blob)),
      released: removed.rows.map((row) => row.blob_id as string),
    };
  }

  /** Stores an image for a template that is saved later, or the logo of the organization. */
  async upload(
    file: {
      body: ReadableStream<Uint8Array>;
      fileName: string;
      mediaType?: string | undefined;
      size?: number | undefined;
    },
    use: "image" | "logo",
  ): Promise<{ imageId: string }> {
    await this.manager();
    const { orgId, userId } = this.ctx;
    const name = file.fileName.normalize("NFC").trim();
    if (!name || name.length > 255) throw new ValidationError({ file: ["Invalid file name."] });
    if (!/\.(?:png|jpe?g)$/i.test(name))
      throw new FilePolicyError("type_not_allowed", "Only PNG and JPG images can be printed");
    const abandoned = await withOrg(this.ctx, (tx) =>
      tx.execute(sql`delete from inventory_template_files
        where organization_id = ${orgId} and template_id is null and not logo
          and created_at < now() - make_interval(hours => ${ABANDONED_AFTER_HOURS}::int)
        returning blob_id`),
    );
    await releaseContentBlobs(
      this.ctx,
      this.blobs,
      abandoned.rows.map((row) => row.blob_id as string),
    );
    const stored = await storeContentBlob(
      this.ctx,
      this.blobs,
      {
        body: file.body,
        fileName: name,
        mediaType: file.mediaType,
        maxBytes: TEMPLATE_IMAGE_MAX_BYTES,
        expectedBytes: file.size,
      },
      async (tx, blob) => {
        await tx.execute(sql`insert into inventory_template_files
          (organization_id, blob_id, name, created_by)
          values (${orgId}, ${blob.id}, ${name}, ${userId})`);
        return { blobId: blob.id, mediaType: blob.mediaType };
      },
    );
    // Damaged or oversized pictures are refused here and not when somebody prints.
    const bytes = await this.bytes(stored.blobId);
    const good = await isPrintableImage(bytes, stored.mediaType);
    const released = await withOrg(this.ctx, async (tx) => {
      if (!good) {
        await tx.execute(sql`delete from inventory_template_files
          where organization_id = ${orgId} and blob_id = ${stored.blobId}`);
        return [stored.blobId];
      }
      if (use !== "logo") return [];
      const before = await tx.execute(sql`delete from inventory_template_files
        where organization_id = ${orgId} and logo returning blob_id`);
      await tx.execute(sql`update inventory_template_files set logo = true
        where organization_id = ${orgId} and blob_id = ${stored.blobId}`);
      return before.rows.map((row) => row.blob_id as string);
    });
    await releaseContentBlobs(this.ctx, this.blobs, released);
    if (!good) throw new FilePolicyError("malformed", "The image cannot be printed");
    return { imageId: stored.blobId };
  }

  async hasLogo(): Promise<boolean> {
    const found = await withOrg(this.ctx, (tx) =>
      tx.execute(sql`select 1 from inventory_template_files
        where organization_id = ${this.ctx.orgId} and logo`),
    );
    return found.rows.length > 0;
  }

  async removeLogo(): Promise<void> {
    await this.manager();
    const removed = await withOrg(this.ctx, (tx) =>
      tx.execute(sql`delete from inventory_template_files
        where organization_id = ${this.ctx.orgId} and logo returning blob_id`),
    );
    await releaseContentBlobs(
      this.ctx,
      this.blobs,
      removed.rows.map((row) => row.blob_id as string),
    );
  }

  private async bytes(blobId: string): Promise<Uint8Array> {
    const body = await openContentBlob(this.ctx, this.blobs, blobId);
    return new Uint8Array(await new Response(body).arrayBuffer());
  }

  /** An image of a template the reader can see (its id), or the logo (`logo`); null without one. */
  async readImage(source: string): Promise<{
    name: string;
    mediaType: string;
    bytes: Uint8Array;
  } | null> {
    if (source !== "logo" && !UUID.test(source)) return null;
    const reader = await this.reader();
    const [file] = await withOrg(this.ctx, (tx) =>
      this.files(tx, reader, source === "logo" ? sql`f.logo` : sql`f.blob_id = ${source}`),
    );
    if (!file) return null;
    return { name: file.name, mediaType: file.media_type, bytes: await this.bytes(file.blob_id) };
  }

  // ----- sharing -----------------------------------------------------------

  async getSharing(id: string): Promise<InventoryTemplateSharing> {
    const reader = await this.manager();
    return withOrg(this.ctx, async (tx) => {
      const row = await this.editable(tx, reader, id);
      const result = await tx.execute(sql`
        select case when s.user_id is not null then 'user' when s.role_id is not null then 'role'
            else 'group' end as type,
          coalesce(s.user_id, s.role_id, s.group_id) as id,
          coalesce(u.name, r.name, g.name) as name, s.can_edit
        from inventory_template_shares s
        left join users u on u.id = s.user_id
        left join access_roles r on r.organization_id = s.organization_id and r.id = s.role_id
        left join access_groups g on g.organization_id = s.organization_id and g.id = s.group_id
        where s.organization_id = ${this.ctx.orgId} and s.template_id = ${id}
        order by type desc, lower(coalesce(u.name, r.name, g.name))`);
      return {
        visibility: row.visibility,
        publicEdit: row.public_edit,
        shares: result.rows.map((share) => ({
          type: share.type as TemplateShareKind,
          id: share.id as string,
          name: share.name as string,
          canEdit: share.can_edit as boolean,
        })),
      };
    });
  }

  async setSharing(id: string, input: unknown): Promise<InventoryTemplateSharing> {
    const { visibility, publicEdit, shares } = parseInput(sharingSchema, input);
    if (visibility === "shared" && shares.length === 0)
      throw new ValidationError({ shares: ["Choose at least one person, role or group."] });
    const { orgId } = this.ctx;
    const reader = await this.manager();
    await withOrg(this.ctx, async (tx) => {
      await this.editable(tx, reader, id);
      await tx.execute(sql`select 1 from inventory_templates
        where organization_id = ${orgId} and id = ${id} for update`);
      const row = await this.find(tx, reader, id);
      if (visibility === "private" && row.created_by !== this.ctx.userId)
        throw new ValidationError({ visibility: ["Only its creator can make this private."] });
      if (visibility !== "public" && row.is_default)
        throw new ValidationError({
          visibility: [
            errorText(
              "templateIsDefault",
              "This is the default template of its module. Choose another default first.",
            ),
          ],
        });
      await tx.execute(sql`update inventory_templates set visibility = ${visibility},
          public_edit = ${visibility === "public" && publicEdit}
        where organization_id = ${orgId} and id = ${id}`);
      await tx.execute(sql`delete from inventory_template_shares
        where organization_id = ${orgId} and template_id = ${id}`);
      if (visibility !== "shared") return;
      const seen = new Set<string>();
      for (const { type, id: target, canEdit } of shares) {
        if (seen.has(target)) continue;
        seen.add(target);
        const from = {
          user: sql`select ${orgId}, ${id}, user_id, ${canEdit} from memberships
            where organization_id = ${orgId} and user_id = ${target}`,
          role: sql`select ${orgId}, ${id}, id, ${canEdit} from access_roles
            where organization_id = ${orgId} and id = ${target}`,
          group: sql`select ${orgId}, ${id}, id, ${canEdit} from access_groups
            where organization_id = ${orgId} and id = ${target}`,
        }[type];
        const added = await tx.execute(sql`insert into inventory_template_shares
          (organization_id, template_id, ${sql.identifier(`${type}_id`)}, can_edit)
          ${from} returning id`);
        if (added.rows.length === 0)
          throw new ValidationError({
            shares: ["This person, role or group no longer exists."],
          });
      }
    });
    // Somebody who gave the template away may no longer see it.
    return { visibility, publicEdit, shares: await this.sharesAfter(id) };
  }
  private async sharesAfter(id: string): Promise<InventoryTemplateSharing["shares"]> {
    try {
      return (await this.getSharing(id)).shares;
    } catch (error) {
      if (error instanceof NotFoundError || error instanceof ForbiddenError) return [];
      throw error;
    }
  }

  async shareTargets(): Promise<ShareTargets> {
    await this.manager();
    const { orgId } = this.ctx;
    return withOrg(this.ctx, async (tx) => {
      const read = async (query: SQL) =>
        (await tx.execute(query)).rows as { id: string; name: string }[];
      return {
        users:
          await read(sql`select u.id, u.name from memberships m join users u on u.id = m.user_id
          where m.organization_id = ${orgId} order by lower(u.name), u.id`),
        roles: await read(sql`select id, name from access_roles
          where organization_id = ${orgId} order by lower(name), id`),
        groups: await read(sql`select id, name from access_groups
          where organization_id = ${orgId} order by lower(name), id`),
      };
    });
  }

  // ----- folders -----------------------------------------------------------

  private async folders(
    tx: Transaction,
    reader: Reader,
    use?: TemplateUse,
  ): Promise<InventoryTemplateFolder[]> {
    const { orgId, userId } = this.ctx;
    const result = await tx.execute(sql`
      select f.id, f.name, f.created_by = ${userId} as mine from inventory_template_folders f
      where f.organization_id = ${orgId} ${use ? sql`and f.use = ${use}` : sql``}
        and (f.created_by = ${userId} or exists (
        select 1 from inventory_templates t where t.organization_id = ${orgId}
          and t.folder_id = f.id and ${this.visible(reader)}))
      order by lower(f.name), f.id`);
    return (result.rows as { id: string; name: string; mine: boolean }[]).map((row) => ({
      id: row.id,
      name: row.name,
      isMine: row.mine,
    }));
  }
  private async assertFolder(
    tx: Transaction,
    reader: Reader,
    id: string | null,
    use: TemplateUse,
  ): Promise<void> {
    if (id !== null && !(await this.folders(tx, reader, use)).some((folder) => folder.id === id))
      throw new ValidationError({ folderId: ["This folder no longer exists."] });
  }
  private async ownFolder(tx: Transaction, reader: Reader, id: string): Promise<void> {
    if (!(await this.folders(tx, reader)).some((entry) => entry.id === id && entry.isMine))
      throw new NotFoundError();
  }

  /** The reader's own folders, and others' folders that hold a template the reader can see. */
  async listFolders(use: TemplateUse = "document"): Promise<InventoryTemplateFolder[]> {
    const reader = await this.reader();
    return withOrg(this.ctx, (tx) => this.folders(tx, reader, use));
  }

  async createFolder(
    input: unknown,
    use: TemplateUse = "document",
  ): Promise<InventoryTemplateFolder> {
    await this.manager();
    const { name } = parseInput(z.object({ name: nameSchema(100) }), { name: input });
    return withOrg(this.ctx, async (tx) => {
      const result = await tx.execute(sql`
        insert into inventory_template_folders (organization_id, use, name, created_by)
        values (${this.ctx.orgId}, ${use}, ${name}, ${this.ctx.userId})
        on conflict do nothing returning id`);
      const id = (result.rows[0] as { id: string } | undefined)?.id;
      if (!id) throw folderTaken();
      return { id, name, isMine: true };
    });
  }

  async renameFolder(id: string, input: unknown): Promise<InventoryTemplateFolder> {
    const reader = await this.manager();
    const { name } = parseInput(z.object({ name: nameSchema(100) }), { name: input });
    return withOrg(this.ctx, async (tx) => {
      await this.ownFolder(tx, reader, id);
      const renamed = await tx.execute(sql`update inventory_template_folders set name = ${name}
        where organization_id = ${this.ctx.orgId} and id = ${id} and not exists (
          select 1 from inventory_template_folders o where o.organization_id = ${this.ctx.orgId}
            and o.created_by = ${this.ctx.userId}
            and o.use = inventory_template_folders.use and lower(o.name) = lower(${name})
            and o.id <> ${id}) returning id`);
      if (!renamed.rows.length) throw folderTaken();
      return { id, name, isMine: true };
    });
  }

  /** The templates stay; they are only taken out of the folder. */
  async deleteFolder(id: string): Promise<void> {
    const reader = await this.manager();
    await withOrg(this.ctx, async (tx) => {
      await this.ownFolder(tx, reader, id);
      await tx.execute(sql`update inventory_templates set folder_id = null
        where organization_id = ${this.ctx.orgId} and folder_id = ${id}`);
      await tx.execute(sql`delete from inventory_template_folders
        where organization_id = ${this.ctx.orgId} and id = ${id}`);
    });
  }
}
