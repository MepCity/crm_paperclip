import { type SQL, sql } from "drizzle-orm";
import type { BlobStore } from "../attachments/blob-store";
import {
  openContentBlob,
  releaseContentBlobs,
  storeContentBlob,
} from "../attachments/content-blobs";
import { extensionOf, resolveAllowedType } from "../attachments/file-policy";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { userNameMap, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { cleanDocumentName, freeDocumentName, renamedFile } from "./names";
import type {
  DocumentContent,
  DocumentDetails,
  DocumentFolder,
  DocumentItem,
  DocumentLevel,
  DocumentNameConflict,
  DocumentShareList,
  DocumentShareTargets,
  DocumentSort,
  DocumentVersion,
} from "./types";

export const DOCUMENT_MAX_BYTES = 100_000_000;
const SHARES_MAX = 200;
const SEARCH_LIMIT = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the actor's profile allows (ADR 0017); folder access is decided here, per item. */
export interface DocumentCapabilities {
  view: boolean;
  createTeamFolder: boolean;
  editTeamFolder: boolean;
}

export interface DocumentDeps {
  blobs: BlobStore;
  capabilities: (ctx: OrgContext) => Promise<DocumentCapabilities>;
}

export interface DocumentUpload {
  body: ReadableStream<Uint8Array>;
  fileName: string;
  mediaType?: string;
  /** Declared length of the body. */
  size?: number;
}

const LEVELS = ["view", "edit", "admin"] as const;
const rank = (level: DocumentLevel) => LEVELS.indexOf(level) + 1;
const levelOf = (value: number): DocumentLevel => LEVELS[value - 1] ?? "view";

interface NodeRow {
  id: string;
  parent_id: string | null;
  kind: "folder" | "file";
  name: string;
  created_by: string;
  created_at: string;
  modified_by: string;
  modified_at: string;
  trashed_at: string | null;
  level: number;
  size: string | null;
  media_type: string | null;
  sequence: number | null;
  blob_id: string | null;
}

/**
 * Team folders, their files, versions, shares and trash (ADR 0008, Addendum B).
 *
 * A reader's level on an item is the highest one granted on the item or any folder above it. An
 * item that is missing, foreign, in Trash or not shared gives the same not-found answer.
 */
export class DocumentStore {
  constructor(
    private readonly ctx: OrgContext,
    private readonly deps: DocumentDeps,
  ) {}

  // ----- access ------------------------------------------------------------

  private async capabilities(): Promise<DocumentCapabilities> {
    const can = await this.deps.capabilities(this.ctx);
    if (!can.view) throw new NotFoundError();
    return can;
  }

  /** Same answer as a missing item when the profile has no Documents. */
  async assertEnabled(): Promise<void> {
    await this.capabilities();
  }

  /** Level granted on this very node: 0 none, 1 view, 2 edit, 3 admin. */
  private own(n: SQL): SQL {
    const { orgId, userId, role } = this.ctx;
    // A folder whose owner left the organization falls to the organization administrators.
    const orphan =
      role === "admin"
        ? sql`when ${n}.parent_id is null and not exists (select 1 from memberships m
            where m.organization_id = ${orgId} and m.user_id = ${n}.created_by) then 3`
        : sql``;
    return sql`case
      when ${n}.parent_id is null and ${n}.created_by = ${userId} then 3
      ${orphan}
      else coalesce((
        select max(case s.level when 'admin' then 3 when 'edit' then 2 else 1 end)
        from document_shares s
        where s.organization_id = ${orgId} and s.node_id = ${n}.id
          and (s.user_id = ${userId} or s.role_id = (
            select m.role_id from member_access m
            where m.organization_id = ${orgId} and m.user_id = ${userId}))
      ), 0) end`;
  }

  /** Every node of the organization with the reader's level; `hidden` = a folder above is in Trash. */
  private tree(): SQL {
    const org = this.ctx.orgId;
    return sql`tree as (
      select n.id, n.parent_id, 0 as parent_level, ${this.own(sql`n`)} as level,
        false as hidden, n.trashed_at is not null as trashed
      from document_nodes n where n.organization_id = ${org} and n.parent_id is null
      union all
      select n.id, n.parent_id, t.level, greatest(t.level, ${this.own(sql`n`)}),
        t.hidden or t.trashed, n.trashed_at is not null
      from document_nodes n join tree t on n.parent_id = t.id
      where n.organization_id = ${org}
    )`;
  }

  private columns(level: SQL): SQL {
    return sql`n.id, n.parent_id, n.kind, n.name, n.created_by, n.modified_by, n.created_at,
      n.modified_at, n.trashed_at, ${level} as level,
      v.sequence, v.blob_id, b.byte_size as size, b.media_type`;
  }

  /** Current version of each file. */
  private current(): SQL {
    return sql`left join lateral (
        select sequence, blob_id from document_versions v
        where v.organization_id = n.organization_id and v.node_id = n.id
        order by sequence desc limit 1
      ) v on true
      left join content_blobs b on b.organization_id = n.organization_id and b.id = v.blob_id`;
  }

  /** One item with the reader's level on it. `trashed` asks for an item in Trash instead. */
  private async find(
    tx: Transaction,
    id: string,
    options: { level?: DocumentLevel; kind?: "folder" | "file"; trashed?: boolean } = {},
  ): Promise<NodeRow> {
    if (typeof id !== "string" || !UUID.test(id)) throw new NotFoundError();
    const org = this.ctx.orgId;
    const result = await tx.execute(sql`
      with recursive chain as (
        select n.id, n.parent_id, n.created_by, n.trashed_at, 0 as depth
        from document_nodes n where n.organization_id = ${org} and n.id = ${id}
        union all
        select p.id, p.parent_id, p.created_by, p.trashed_at, c.depth + 1
        from document_nodes p join chain c on p.id = c.parent_id
        where p.organization_id = ${org}
      ), access as (
        select max(${this.own(sql`c`)}) as level,
          coalesce(bool_or(c.trashed_at is not null) filter (where c.depth > 0), false) as hidden
        from chain c
      )
      select ${this.columns(sql`a.level`)}, a.hidden
      from access a join document_nodes n on n.organization_id = ${org} and n.id = ${id}
      ${this.current()}`);
    const row = result.rows[0] as unknown as (NodeRow & { hidden: boolean }) | undefined;
    if (
      !row ||
      row.level === 0 ||
      row.hidden ||
      (row.trashed_at !== null) !== (options.trashed ?? false) ||
      (options.kind && row.kind !== options.kind)
    ) {
      throw new NotFoundError();
    }
    // The reader already sees the item, so saying "not allowed" reveals nothing.
    if (options.level && row.level < rank(options.level)) throw new ForbiddenError();
    return row;
  }

  /** Changes to the tree of one organization run one at a time, so moves cannot form a loop. */
  private write<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return withOrg(this.ctx, async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`documents:${this.ctx.orgId}`}, 0))`,
      );
      return work(tx);
    });
  }

  private async items(rows: readonly NodeRow[], parentId?: string): Promise<DocumentItem[]> {
    if (rows.length === 0) return [];
    const names = await userNameMap(this.ctx);
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      uploadedBy: names.get(row.created_by) ?? "",
      modifiedBy: names.get(row.modified_by) ?? "",
      modifiedAt: new Date(row.modified_at).toISOString(),
      createdAt: new Date(row.created_at).toISOString(),
      parentId: parentId ?? row.parent_id ?? "",
      level: levelOf(row.level),
      size: row.size === null ? null : Number(row.size),
      mediaType: row.media_type,
      version: row.sequence,
    }));
  }

  private async one(row: NodeRow): Promise<DocumentItem> {
    return (await this.items([row]))[0] as DocumentItem;
  }

  private async reread(id: string): Promise<DocumentItem> {
    return this.one(await withOrg(this.ctx, (tx) => this.find(tx, id)));
  }

  // ----- reads -------------------------------------------------------------

  /** Team folders the reader can open. */
  async listFolders(): Promise<DocumentFolder[]> {
    await this.capabilities();
    const result = await withOrg(this.ctx, (tx) =>
      tx.execute(sql`
        select * from (
          select n.id, n.name, ${this.own(sql`n`)} as level from document_nodes n
          where n.organization_id = ${this.ctx.orgId} and n.parent_id is null and n.trashed_at is null
        ) f where level > 0 order by lower(name), id`),
    );
    return (result.rows as { id: string; name: string; level: number }[]).map((row) => ({
      id: row.id,
      name: row.name,
      section: "team" as const,
      locked: row.level < rank("edit"),
      level: levelOf(row.level),
    }));
  }

  async listItems(folderId: string, sort: DocumentSort): Promise<DocumentItem[]> {
    await this.capabilities();
    const column = {
      name: sql`lower(n.name)`,
      modifiedAt: sql`n.modified_at`,
      createdAt: sql`n.created_at`,
      size: sql`coalesce(b.byte_size, 0)`,
    }[sort.field];
    if (!column || (sort.direction !== "asc" && sort.direction !== "desc")) {
      throw new ValidationError({ sort: ["Invalid sort."] });
    }
    const rows = await withOrg(this.ctx, async (tx) => {
      const folder = await this.find(tx, folderId, { kind: "folder" });
      const result = await tx.execute(sql`
        select ${this.columns(sql`greatest(${folder.level}::int, ${this.own(sql`n`)})`)}
        from document_nodes n ${this.current()}
        where n.organization_id = ${this.ctx.orgId} and n.parent_id = ${folder.id}
          and n.trashed_at is null
        order by ${column} ${sort.direction === "asc" ? sql`asc` : sql`desc`}, n.id`);
      return result.rows as unknown as NodeRow[];
    });
    return this.items(rows);
  }

  private async fromTree(where: SQL, order: SQL): Promise<NodeRow[]> {
    const result = await withOrg(this.ctx, (tx) =>
      tx.execute(sql`with recursive ${this.tree()}
        select ${this.columns(sql`t.level`)}
        from tree t join document_nodes n on n.organization_id = ${this.ctx.orgId} and n.id = t.id
        ${this.current()}
        where not t.hidden and ${where} order by ${order}, n.id limit ${SEARCH_LIMIT}`),
    );
    return result.rows as unknown as NodeRow[];
  }

  /** Items shared one by one, from folders the reader cannot open. */
  async listShared(parentId: string): Promise<DocumentItem[]> {
    await this.capabilities();
    return this.items(
      await this.fromTree(
        sql`t.level > 0 and t.parent_level = 0 and not t.trashed and n.parent_id is not null`,
        sql`lower(n.name)`,
      ),
      parentId,
    );
  }

  async search(query: string): Promise<DocumentItem[]> {
    await this.capabilities();
    const text = query.normalize("NFC").trim().slice(0, 255);
    if (!text) return [];
    const pattern = `%${text.replace(/[\\%_]/g, "\\$&")}%`;
    return this.items(
      await this.fromTree(
        sql`t.level > 0 and not t.trashed and n.name ilike ${pattern}`,
        sql`lower(n.name)`,
      ),
    );
  }

  /** Items the reader may restore: the ones they administer. */
  async listTrash(): Promise<DocumentItem[]> {
    await this.capabilities();
    return this.items(await this.fromTree(sql`t.level = 3 and t.trashed`, sql`n.trashed_at desc`));
  }

  async getItem(id: string): Promise<DocumentItem> {
    await this.capabilities();
    return this.reread(id);
  }

  async getDetails(id: string): Promise<DocumentDetails> {
    await this.capabilities();
    const { row, path, totals } = await withOrg(this.ctx, async (tx) => {
      const row = await this.find(tx, id);
      const path: { id: string; name: string }[] = [];
      let parent = row.parent_id;
      while (parent) {
        const step = await this.find(tx, parent).catch((error: unknown) => {
          if (error instanceof NotFoundError) return null;
          throw error;
        });
        if (!step) break;
        path.unshift({ id: step.id, name: step.name });
        parent = step.parent_id;
      }
      const result = await tx.execute(sql`
        select count(*)::int as count, coalesce(sum(b.byte_size), 0) as total
        from document_versions v
        join content_blobs b on b.organization_id = v.organization_id and b.id = v.blob_id
        where v.organization_id = ${this.ctx.orgId} and v.node_id = ${id}`);
      return { row, path, totals: result.rows[0] as { count: number; total: string } };
    });
    return {
      ...(await this.one(row)),
      path,
      versionCount: totals.count,
      totalSize: Number(totals.total),
    };
  }

  async listVersions(id: string): Promise<DocumentVersion[]> {
    await this.capabilities();
    const rows = await withOrg(this.ctx, async (tx) => {
      await this.find(tx, id, { kind: "file" });
      const result = await tx.execute(sql`
        select v.id, v.sequence, v.created_by, v.created_at, v.restored_from, b.byte_size, b.media_type
        from document_versions v
        join content_blobs b on b.organization_id = v.organization_id and b.id = v.blob_id
        where v.organization_id = ${this.ctx.orgId} and v.node_id = ${id}
        order by v.sequence desc`);
      return result.rows as {
        id: string;
        sequence: number;
        created_by: string;
        created_at: string;
        restored_from: number | null;
        byte_size: string;
        media_type: string;
      }[];
    });
    const names = await userNameMap(this.ctx);
    return rows.map((row, index) => ({
      id: row.id,
      sequence: row.sequence,
      size: Number(row.byte_size),
      mediaType: row.media_type,
      createdBy: names.get(row.created_by) ?? "",
      createdAt: new Date(row.created_at).toISOString(),
      current: index === 0,
      restoredFrom: row.restored_from,
    }));
  }

  /** Bytes of the current version, or of an older one. */
  async readContent(id: string, versionId?: string): Promise<DocumentContent> {
    await this.capabilities();
    if (versionId !== undefined && !UUID.test(versionId)) throw new NotFoundError();
    const found = await withOrg(this.ctx, async (tx) => {
      const node = await this.find(tx, id, { kind: "file" });
      const result = await tx.execute(sql`
        select b.id, b.byte_size, b.media_type from document_versions v
        join content_blobs b on b.organization_id = v.organization_id and b.id = v.blob_id
        where v.organization_id = ${this.ctx.orgId} and v.node_id = ${node.id}
          ${versionId === undefined ? sql`` : sql`and v.id = ${versionId}`}
        order by v.sequence desc limit 1`);
      const blob = result.rows[0] as
        | { id: string; byte_size: string; media_type: string }
        | undefined;
      if (!blob) throw new NotFoundError();
      return { name: node.name, blob };
    });
    return {
      name: found.name,
      mediaType: found.blob.media_type,
      size: Number(found.blob.byte_size),
      body: await openContentBlob(this.ctx, this.deps.blobs, found.blob.id),
    };
  }

  // ----- folders and files -------------------------------------------------

  private async takenNames(tx: Transaction, parentId: string): Promise<Map<string, string>> {
    const result = await tx.execute(sql`select id, lower(name) as name from document_nodes
      where organization_id = ${this.ctx.orgId} and parent_id = ${parentId} and trashed_at is null`);
    return new Map((result.rows as { id: string; name: string }[]).map((r) => [r.name, r.id]));
  }

  private async insertNode(
    tx: Transaction,
    parentId: string | null,
    kind: "folder" | "file",
    name: string,
  ): Promise<string> {
    const result = await tx.execute(sql`
      insert into document_nodes (organization_id, parent_id, kind, name, created_by, modified_by)
      values (${this.ctx.orgId}, ${parentId}, ${kind}, ${name}, ${this.ctx.userId}, ${this.ctx.userId})
      returning id`);
    return (result.rows[0] as { id: string }).id;
  }

  private touch(tx: Transaction, id: string) {
    return tx.execute(sql`update document_nodes
      set modified_by = ${this.ctx.userId}, modified_at = now()
      where organization_id = ${this.ctx.orgId} and id = ${id}`);
  }

  /** Without a parent this makes a team folder, administered by its creator. */
  async createFolder(input: { name: string; parentId?: string | null }): Promise<DocumentItem> {
    const can = await this.capabilities();
    const name = cleanDocumentName(input.name);
    const parentId = input.parentId ?? null;
    if (parentId === null && !can.createTeamFolder) {
      throw new ForbiddenError(undefined, "permission_denied");
    }
    const id = await this.write(async (tx) => {
      if (parentId !== null) {
        await this.find(tx, parentId, { kind: "folder", level: "edit" });
        const taken = await this.takenNames(tx, parentId);
        if (taken.has(name.toLowerCase())) throw nameTaken();
      }
      return this.insertNode(tx, parentId, "folder", name);
    });
    return this.reread(id);
  }

  private async addVersion(
    tx: Transaction,
    nodeId: string,
    blobId: string,
    restoredFrom: number | null = null,
  ) {
    await tx.execute(sql`
      insert into document_versions
        (organization_id, node_id, sequence, blob_id, restored_from, created_by)
      select ${this.ctx.orgId}, ${nodeId}, coalesce(max(sequence), 0) + 1, ${blobId},
        ${restoredFrom}, ${this.ctx.userId}
      from document_versions where organization_id = ${this.ctx.orgId} and node_id = ${nodeId}`);
  }

  private store<T>(
    upload: DocumentUpload,
    fileName: string,
    commit: (tx: Transaction, blobId: string) => Promise<T>,
  ) {
    return storeContentBlob(
      this.ctx,
      this.deps.blobs,
      {
        body: upload.body,
        fileName,
        mediaType: upload.mediaType,
        maxBytes: DOCUMENT_MAX_BYTES,
        expectedBytes: upload.size,
      },
      (_tx, blob) => this.write((tx) => commit(tx, blob.id)),
    );
  }

  /** Checks run before the bytes are read and again when the file is published. */
  async uploadFile(
    folderId: string,
    upload: DocumentUpload,
    onConflict: DocumentNameConflict = "fail",
  ): Promise<DocumentItem> {
    await this.capabilities();
    const fileName = cleanDocumentName(upload.fileName);
    resolveAllowedType({ fileName, mediaType: upload.mediaType });
    const target = async (tx: Transaction) => {
      await this.find(tx, folderId, { kind: "folder", level: "edit" });
      const taken = await this.takenNames(tx, folderId);
      const existing = taken.get(fileName.toLowerCase());
      if (existing && onConflict === "fail") throw nameTaken();
      if (existing && onConflict === "version") {
        return (await this.find(tx, existing, { kind: "file", level: "edit" })).id;
      }
      return { name: freeDocumentName(fileName, new Set(taken.keys())) };
    };
    await withOrg(this.ctx, target);
    const id = await this.store(upload, fileName, async (tx, blobId) => {
      const found = await target(tx);
      const nodeId =
        typeof found === "string" ? found : await this.insertNode(tx, folderId, "file", found.name);
      await this.addVersion(tx, nodeId, blobId);
      await this.touch(tx, nodeId);
      return nodeId;
    });
    return this.reread(id);
  }

  async uploadVersion(id: string, upload: DocumentUpload): Promise<DocumentItem> {
    await this.capabilities();
    const check = async (tx: Transaction) => {
      const node = await this.find(tx, id, { kind: "file", level: "edit" });
      if (extensionOf(upload.fileName) !== extensionOf(node.name)) {
        throw new ValidationError({
          file: [`A new version must have the same file type (.${extensionOf(node.name)}).`],
        });
      }
      return node;
    };
    const node = await withOrg(this.ctx, check);
    await this.store(upload, node.name, async (tx, blobId) => {
      await check(tx);
      await this.addVersion(tx, id, blobId);
      await this.touch(tx, id);
    });
    return this.reread(id);
  }

  /** Makes an older version current again, as a new version; history is never rewritten. */
  async restoreVersion(id: string, versionId: string): Promise<DocumentItem> {
    await this.capabilities();
    await this.write(async (tx) => {
      const node = await this.find(tx, id, { kind: "file", level: "admin" });
      if (!UUID.test(versionId)) throw new NotFoundError();
      const result = await tx.execute(sql`select sequence, blob_id from document_versions
        where organization_id = ${this.ctx.orgId} and node_id = ${id} and id = ${versionId}`);
      const version = result.rows[0] as { sequence: number; blob_id: string } | undefined;
      if (!version) throw new NotFoundError();
      if (version.sequence === node.sequence) {
        throw new ConflictError("This is already the current version.");
      }
      await this.addVersion(tx, id, version.blob_id, version.sequence);
      await this.touch(tx, id);
    });
    return this.reread(id);
  }

  /** The top level is a team folder, which the profile must allow to change. */
  private async requireRootEdit(row: NodeRow) {
    if (row.parent_id === null && !(await this.capabilities()).editTeamFolder) {
      throw new ForbiddenError(undefined, "permission_denied");
    }
  }

  async rename(id: string, rawName: string): Promise<DocumentItem> {
    await this.capabilities();
    await this.write(async (tx) => {
      const node = await this.find(tx, id, { level: "edit" });
      if (node.parent_id === null && node.level < rank("admin")) throw new ForbiddenError();
      await this.requireRootEdit(node);
      const name =
        node.kind === "file" ? renamedFile(node.name, rawName) : cleanDocumentName(rawName);
      if (node.parent_id) {
        const taken = (await this.takenNames(tx, node.parent_id)).get(name.toLowerCase());
        if (taken && taken !== node.id) throw nameTaken();
      }
      await tx.execute(sql`update document_nodes
        set name = ${name}, modified_by = ${this.ctx.userId}, modified_at = now()
        where organization_id = ${this.ctx.orgId} and id = ${id}`);
    });
    return this.reread(id);
  }

  async move(id: string, targetId: string): Promise<DocumentItem> {
    await this.capabilities();
    await this.write(async (tx) => {
      const node = await this.find(tx, id, { level: "admin" });
      if (node.parent_id === null) {
        throw new ValidationError({ parentId: ["A team folder cannot be moved."] });
      }
      const target = await this.find(tx, targetId, { kind: "folder", level: "edit" });
      if (target.id === node.parent_id) return;
      const inside = await tx.execute(sql`
        with recursive chain as (
          select id, parent_id from document_nodes
          where organization_id = ${this.ctx.orgId} and id = ${targetId}
          union all
          select p.id, p.parent_id from document_nodes p join chain c on p.id = c.parent_id
          where p.organization_id = ${this.ctx.orgId}
        ) select 1 from chain where id = ${id}`);
      if (inside.rows.length > 0) {
        throw new ValidationError({ parentId: ["A folder cannot be moved into itself."] });
      }
      if ((await this.takenNames(tx, targetId)).has(node.name.toLowerCase())) throw nameTaken();
      await tx.execute(sql`update document_nodes
        set parent_id = ${targetId}, modified_by = ${this.ctx.userId}, modified_at = now()
        where organization_id = ${this.ctx.orgId} and id = ${id}`);
    });
    return this.reread(id);
  }

  // ----- trash -------------------------------------------------------------

  async trash(id: string): Promise<void> {
    await this.capabilities();
    await this.write(async (tx) => {
      await this.requireRootEdit(await this.find(tx, id, { level: "admin" }));
      await tx.execute(sql`update document_nodes
        set trashed_at = now(), trashed_by = ${this.ctx.userId}
        where organization_id = ${this.ctx.orgId} and id = ${id}`);
    });
  }

  /** Back to where it was; a name that is taken by now gets a number. */
  async restore(id: string): Promise<DocumentItem> {
    await this.capabilities();
    await this.write(async (tx) => {
      const node = await this.find(tx, id, { level: "admin", trashed: true });
      const taken = node.parent_id ? await this.takenNames(tx, node.parent_id) : new Map();
      await tx.execute(sql`update document_nodes
        set trashed_at = null, trashed_by = null,
          name = ${freeDocumentName(node.name, new Set(taken.keys()))}
        where organization_id = ${this.ctx.orgId} and id = ${id}`);
    });
    return this.reread(id);
  }

  /** Only from Trash, with everything inside; cannot be undone. */
  async deleteForever(id: string): Promise<void> {
    await this.capabilities();
    const blobIds = await this.write(async (tx) => {
      await this.find(tx, id, { level: "admin", trashed: true });
      const subtree = sql`with recursive sub as (
          select id from document_nodes where organization_id = ${this.ctx.orgId} and id = ${id}
          union all
          select n.id from document_nodes n join sub on n.parent_id = sub.id
          where n.organization_id = ${this.ctx.orgId}
        )`;
      const versions = await tx.execute(sql`${subtree}
        delete from document_versions
        where organization_id = ${this.ctx.orgId} and node_id in (select id from sub)
        returning blob_id`);
      await tx.execute(sql`${subtree}
        delete from document_nodes
        where organization_id = ${this.ctx.orgId} and id in (select id from sub)`);
      return (versions.rows as { blob_id: string }[]).map((row) => row.blob_id);
    });
    await releaseContentBlobs(this.ctx, this.deps.blobs, [...new Set(blobIds)]);
  }

  // ----- sharing -----------------------------------------------------------

  async listShares(id: string): Promise<DocumentShareList> {
    await this.capabilities();
    const { shares, owner } = await withOrg(this.ctx, async (tx) => {
      await this.find(tx, id, { level: "admin" });
      const rows = await tx.execute(sql`
        select s.user_id, s.role_id, s.level, r.name as role_name from document_shares s
        left join access_roles r on r.organization_id = s.organization_id and r.id = s.role_id
        where s.organization_id = ${this.ctx.orgId} and s.node_id = ${id}
        order by s.created_at, s.id`);
      const root = await tx.execute(sql`
        with recursive chain as (
          select id, parent_id, created_by from document_nodes
          where organization_id = ${this.ctx.orgId} and id = ${id}
          union all
          select p.id, p.parent_id, p.created_by
          from document_nodes p join chain c on p.id = c.parent_id
          where p.organization_id = ${this.ctx.orgId}
        ) select created_by from chain where parent_id is null`);
      return {
        shares: rows.rows as {
          user_id: string | null;
          role_id: string | null;
          level: DocumentLevel;
          role_name: string | null;
        }[],
        owner: (root.rows[0] as { created_by: string }).created_by,
      };
    });
    const names = await userNameMap(this.ctx);
    return {
      owner: names.get(owner) ?? "",
      shares: shares.map((row) => ({
        subject: row.user_id
          ? { type: "user" as const, id: row.user_id }
          : { type: "role" as const, id: row.role_id as string },
        name: row.user_id ? (names.get(row.user_id) ?? "") : (row.role_name ?? ""),
        level: row.level,
      })),
    };
  }

  /** Replaces who the item is shared with. */
  async setShares(
    id: string,
    shares: readonly { type: "user" | "role"; id: string; level: DocumentLevel }[],
  ): Promise<DocumentShareList> {
    await this.capabilities();
    const invalid = (message: string) => new ValidationError({ shares: [message] });
    if (shares.length > SHARES_MAX)
      throw invalid(`Share with at most ${SHARES_MAX} people or roles.`);
    const unique = new Set(shares.map((share) => `${share.type}:${share.id.toLowerCase()}`));
    if (unique.size !== shares.length) throw invalid("Choose each person or role once.");
    await this.write(async (tx) => {
      await this.requireRootEdit(await this.find(tx, id, { level: "admin" }));
      await tx.execute(sql`delete from document_shares
        where organization_id = ${this.ctx.orgId} and node_id = ${id}`);
      for (const share of shares) {
        if (!UUID.test(share.id) || !LEVELS.includes(share.level)) {
          throw invalid("Choose a person or role.");
        }
        const user = share.type === "user";
        const inserted = await tx.execute(sql`
          insert into document_shares
            (organization_id, node_id, user_id, role_id, level, created_by)
          select ${this.ctx.orgId}, ${id}, ${user ? share.id : null}::uuid,
            ${user ? null : share.id}::uuid, ${share.level}, ${this.ctx.userId}
          where ${
            user
              ? sql`exists (select 1 from memberships
                  where organization_id = ${this.ctx.orgId} and user_id = ${share.id})`
              : sql`exists (select 1 from access_roles
                  where organization_id = ${this.ctx.orgId} and id = ${share.id} for key share)`
          } returning id`);
        if (inserted.rows.length !== 1) throw invalid("This person or role no longer exists.");
      }
    });
    return this.listShares(id);
  }
}

const nameTaken = () => new ConflictError("This folder already has an item with this name.");

/** People and roles something can be shared with. */
export async function listShareTargets(ctx: OrgContext): Promise<DocumentShareTargets> {
  return withOrg(ctx, async (tx) => {
    const users = await tx.execute(sql`select u.id, u.name from memberships m
      join users u on u.id = m.user_id where m.organization_id = ${ctx.orgId}
      order by lower(u.name), u.id`);
    const roles = await tx.execute(sql`select id, name from access_roles
      where organization_id = ${ctx.orgId} order by lower(name), id`);
    return {
      users: users.rows as { id: string; name: string }[],
      roles: roles.rows as { id: string; name: string }[],
    };
  });
}
