import { Script } from "node:vm";
import { type SQL, sql } from "drizzle-orm";
import { iso, isUuid, pgCode, type Row, rowsOf } from "../approvals/shared";
import { ConflictError, errorText, NotFoundError, ValidationError } from "../errors";
import { parseInput, requireFunctionAdmin, stale } from "../functions/service";
import { type OrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { foldCase } from "../text";
import {
  CLIENT_CODE_LIMITS,
  type CodeVersion,
  type ResourceInput,
  resourceInputSchema,
  type StaticResource,
} from "./model";
import { versionRow } from "./scripts";
import { clientCodeEnabled } from "./settings";
import { filledText } from "./texts";

export interface UploadedFile {
  name: string;
  bytes: Uint8Array;
}

const missing = () =>
  new NotFoundError(errorText("staticResourceNotFound", "Static resource not found."));
const refused = (key: string, text: string, values?: Record<string, string | number>) => {
  const message = filledText(key, text, values);
  return new ValidationError({ file: [message] }, message);
};

/** The file as text the worker can run, or an error the administrator can act on. */
export function checkedScriptFile({ name, bytes }: UploadedFile): UploadedFile {
  const file = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they have no place in a file name
  if (!/^[^\0-\x1f\x7f]{1,240}\.js$/i.test(file))
    throw refused("staticResourceType", "Choose a file whose name ends with .js.");
  if (bytes.length > CLIENT_CODE_LIMITS.resourceBytes)
    throw refused("staticResourceSize", "The file may have at most {max} MB.", {
      max: CLIENT_CODE_LIMITS.resourceBytes / 1024 ** 2,
    });
  let code: string;
  try {
    code = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw refused("staticResourceText", "The file is not a UTF-8 text.");
  }
  if (!code.trim()) throw refused("staticResourceEmpty", "The file is empty.");
  try {
    // Reads the code and runs none of it. Modules with import or export are refused here too.
    new Script(code, { filename: "resource.js" });
  } catch (error) {
    const line = /^resource\.js:(\d+)/.exec(String((error as Error).stack))?.[1] ?? "1";
    throw refused("functionSyntax", `Line ${line}: ${(error as Error).message}`, {
      line,
      message: String((error as Error).message).slice(0, 300),
    });
  }
  return { name: file, bytes };
}

const project = (row: Row): StaticResource => ({
  id: String(row.id),
  name: String(row.name),
  description: String(row.description),
  fileName: String(row.file_name),
  size: Number(row.size),
  version: Number(row.version),
  revision: Number(row.revision),
  usedBy: (row.used_by as string[]) ?? [],
  updatedBy: String(row.updated_by),
  updatedAt: iso(row.updated_at),
});

/** Script files client scripts share (ADR 0034). */
export class StaticResources {
  private async managed<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    await requireFunctionAdmin(ctx);
    try {
      return await withOrg(ctx, work);
    } catch (error) {
      if (pgCode(error) === "23505") throw new ValidationError({ name: ["taken"] });
      throw error;
    }
  }

  private async rows(tx: Transaction, ctx: OrgContext, where: SQL = sql``) {
    return rowsOf(
      await tx.execute(sql`SELECT r.*, v.file_name, octet_length(v.content) AS size,
          (SELECT jsonb_agg(s.name ORDER BY s.name_key) FROM client_scripts s
            WHERE s.organization_id = r.organization_id
              AND s.resource_ids ? r.id::text) AS used_by
        FROM static_resources r
        JOIN static_resource_versions v ON v.organization_id = r.organization_id
          AND v.resource_id = r.id AND v.version = r.version
        WHERE r.organization_id = ${ctx.orgId} ${where} ORDER BY r.name_key`),
    ).map(project);
  }
  private async one(tx: Transaction, ctx: OrgContext, id: string) {
    const [found] = isUuid(id) ? await this.rows(tx, ctx, sql`AND r.id = ${id}`) : [];
    if (!found) throw missing();
    return found;
  }
  /** Changes, and new uses by a script, wait for each other. */
  private async lock(tx: Transaction, ctx: OrgContext) {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`client_scripts:${ctx.orgId}`}, 0))`,
    );
  }
  private async store(
    tx: Transaction,
    ctx: OrgContext,
    id: string,
    version: number,
    file: UploadedFile,
    restoredFrom: number | null,
  ) {
    await tx.execute(sql`INSERT INTO static_resource_versions
        (organization_id, resource_id, version, file_name, content, restored_from, saved_by)
      VALUES (${ctx.orgId}, ${id}, ${version}, ${file.name}, ${Buffer.from(file.bytes)},
        ${restoredFrom}, ${ctx.userId})`);
    await tx.execute(sql`DELETE FROM static_resource_versions WHERE organization_id = ${ctx.orgId}
      AND resource_id = ${id} AND version <= ${version - CLIENT_CODE_LIMITS.resourceVersions}`);
  }

  list(ctx: OrgContext): Promise<StaticResource[]> {
    return this.managed(ctx, (tx) => this.rows(tx, ctx));
  }

  async create(ctx: OrgContext, raw: unknown, upload: UploadedFile): Promise<StaticResource> {
    await requireFunctionAdmin(ctx);
    const input: ResourceInput = parseInput(resourceInputSchema, raw);
    const file = checkedScriptFile(upload);
    return this.managed(ctx, async (tx) => {
      await this.lock(tx, ctx);
      const [count] = rowsOf(
        await tx.execute(sql`SELECT count(*) AS total FROM static_resources
          WHERE organization_id = ${ctx.orgId}`),
      );
      if (Number(count?.total) >= CLIENT_CODE_LIMITS.resources)
        throw new ConflictError(
          filledText("staticResourceLimit", "You can have at most {max} static resources.", {
            max: CLIENT_CODE_LIMITS.resources,
          }),
        );
      const [row] = rowsOf(
        await tx.execute(sql`INSERT INTO static_resources
            (organization_id, name, name_key, description, created_by, updated_by)
          VALUES (${ctx.orgId}, ${input.name}, ${foldCase(input.name)}, ${input.description},
            ${ctx.userId}, ${ctx.userId}) RETURNING id`),
      );
      const id = String(row?.id);
      await this.store(tx, ctx, id, 1, file, null);
      return this.one(tx, ctx, id);
    });
  }

  /** Without a file only the name and description change, and no version is made. */
  async save(
    ctx: OrgContext,
    id: string,
    raw: unknown,
    revision: number,
    upload?: UploadedFile,
  ): Promise<StaticResource> {
    await requireFunctionAdmin(ctx);
    const input: ResourceInput = parseInput(resourceInputSchema, raw);
    const file = upload && checkedScriptFile(upload);
    return this.managed(ctx, async (tx) => {
      await this.lock(tx, ctx);
      const current = await this.one(tx, ctx, id);
      if (current.revision !== revision) throw stale();
      const version = current.version + (file ? 1 : 0);
      if (file) await this.store(tx, ctx, id, version, file, null);
      await tx.execute(sql`UPDATE static_resources SET name = ${input.name},
          name_key = ${foldCase(input.name)}, description = ${input.description},
          version = ${version}, revision = revision + 1, updated_by = ${ctx.userId},
          updated_at = now()
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return this.one(tx, ctx, id);
    });
  }

  versions(ctx: OrgContext, id: string): Promise<CodeVersion[]> {
    return this.managed(ctx, async (tx) => {
      await this.one(tx, ctx, id);
      return rowsOf(
        await tx.execute(sql`SELECT version, saved_by, saved_at, restored_from
          FROM static_resource_versions
          WHERE organization_id = ${ctx.orgId} AND resource_id = ${id} ORDER BY version DESC`),
      ).map(versionRow);
    });
  }

  restore(ctx: OrgContext, id: string, from: number, revision: number): Promise<StaticResource> {
    return this.managed(ctx, async (tx) => {
      await this.lock(tx, ctx);
      const current = await this.one(tx, ctx, id);
      if (current.revision !== revision) throw stale();
      const file = await this.file(tx, ctx, id, from);
      await this.store(tx, ctx, id, current.version + 1, file, from);
      await tx.execute(sql`UPDATE static_resources SET version = version + 1,
          revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return this.one(tx, ctx, id);
    });
  }

  remove(ctx: OrgContext, id: string): Promise<StaticResource> {
    return this.managed(ctx, async (tx) => {
      await this.lock(tx, ctx);
      const gone = await this.one(tx, ctx, id);
      if (gone.usedBy.length)
        throw new ConflictError(
          filledText("staticResourceUsed", "These scripts use the file: {names}.", {
            names: gone.usedBy.join(", "),
          }),
        );
      await tx.execute(
        sql`DELETE FROM static_resources WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
      );
      return gone;
    });
  }

  private async file(tx: Transaction, ctx: OrgContext, id: string, version: number | null) {
    const [row] =
      isUuid(id) && (version === null || Number.isSafeInteger(version))
        ? rowsOf(
            await tx.execute(sql`SELECT v.file_name, v.content FROM static_resources r
              JOIN static_resource_versions v ON v.organization_id = r.organization_id
                AND v.resource_id = r.id AND v.version = ${version ?? sql`r.version`}
              WHERE r.organization_id = ${ctx.orgId} AND r.id = ${id}`),
          )
        : [];
    if (!row) throw missing();
    return { name: String(row.file_name), bytes: row.content as Buffer };
  }

  /** Any version, for the administrators' download. */
  download(ctx: OrgContext, id: string, version: number | null): Promise<UploadedFile> {
    return this.managed(ctx, (tx) => this.file(tx, ctx, id, version));
  }

  /** The current file for whoever a script runs for; not found unless a script that is on uses it. */
  async running(ctx: OrgContext, id: string): Promise<UploadedFile> {
    if (!isUuid(id) || !(await clientCodeEnabled(ctx))) throw missing();
    return withOrg(ctx, async (tx) => {
      const [used] = rowsOf(
        await tx.execute(sql`SELECT 1 FROM client_scripts
          WHERE organization_id = ${ctx.orgId} AND active AND resource_ids ? ${id} LIMIT 1`),
      );
      if (!used) throw missing();
      return this.file(tx, ctx, id, null);
    });
  }
}
