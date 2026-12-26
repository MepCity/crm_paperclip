import { type SQL, sql } from "drizzle-orm";
import { closedModules } from "../access/team-setup";
import { iso, isUuid, pgCode, type Row, rowsOf } from "../approvals/shared";
import { ConflictError, errorText, NotFoundError, ValidationError } from "../errors";
import { runCode } from "../functions/sandbox";
import { parseInput, requireFunctionAdmin, stale } from "../functions/service";
import { type OrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { foldCase } from "../text";
import {
  CLIENT_CODE_LIMITS,
  type ClientScript,
  type CodeVersion,
  failureSchema,
  type PageScript,
  type ScriptInput,
  type ScriptPage,
  scriptInputSchema,
} from "./model";
import { clientCodeEnabled } from "./settings";
import { filledText } from "./texts";

const KEEP_VERSIONS = 100;

/** What the code of a script finds; a script cannot declare these names again. */
export const SCRIPT_NAMES = ["page", "crm", "event", "log"] as const;

export interface ClientScriptDependencies {
  /** The fields a script of a module can be about; throws for a module that does not exist. */
  fields(ctx: OrgContext, module: string): Promise<readonly string[]>;
  /** Replaced by tests. */
  runCode?: typeof runCode;
}

const missing = () =>
  new NotFoundError(errorText("clientScriptNotFound", "Client script not found."));

const project = (row: Row): ClientScript => ({
  id: String(row.id),
  name: String(row.name),
  description: String(row.description),
  module: String(row.module),
  page: row.page as ScriptPage,
  event: row.event as ClientScript["event"],
  field: row.field === null ? null : String(row.field),
  code: String(row.code),
  resourceIds: row.resource_ids as string[],
  active: row.active === true,
  version: Number(row.version),
  revision: Number(row.revision),
  lastFailure: (row.last_failure as ClientScript["lastFailure"]) ?? null,
  createdBy: String(row.created_by),
  createdAt: iso(row.created_at),
  updatedBy: String(row.updated_by),
  updatedAt: iso(row.updated_at),
});
export const versionRow = (row: Row): CodeVersion => ({
  version: Number(row.version),
  savedBy: String(row.saved_by),
  savedAt: iso(row.saved_at),
  restoredFrom: row.restored_from === null ? null : Number(row.restored_from),
});
const contentOf = (script: ScriptInput): ScriptInput => ({
  name: script.name,
  description: script.description,
  module: script.module,
  page: script.page,
  event: script.event,
  field: script.field,
  code: script.code,
  resourceIds: script.resourceIds,
});

/** Scripts administrators write for forms, record pages and lists (ADR 0034). */
export class ClientScripts {
  constructor(private readonly deps: ClientScriptDependencies) {}

  private async managed<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    await requireFunctionAdmin(ctx);
    try {
      return await withOrg(ctx, work);
    } catch (error) {
      if (pgCode(error) === "23505") throw new ValidationError({ name: ["taken"] });
      throw error;
    }
  }

  private async row(tx: Transaction, ctx: OrgContext, id: string, lock: SQL = sql``) {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(sql`SELECT * FROM client_scripts
            WHERE organization_id = ${ctx.orgId} AND id = ${id} ${lock}`),
        )
      : [];
    if (!row) throw missing();
    return project(row);
  }

  private async checked(ctx: OrgContext, raw: unknown): Promise<ScriptInput> {
    const input = parseInput(scriptInputSchema, raw);
    await requireFunctionAdmin(ctx);
    const fields = input.module ? await this.deps.fields(ctx, input.module) : [];
    if (input.field !== null && !fields.includes(input.field))
      throw new ValidationError({ field: ["invalid"] });
    const read = await (this.deps.runCode ?? runCode)({
      code: input.code,
      names: SCRIPT_NAMES,
      values: [],
      context: {},
      timeZone: "UTC",
      call: async () => "",
      checkOnly: true,
    });
    if (read.ok) return input;
    if (read.reason !== "syntax_error") throw new ValidationError({ code: ["invalid"] });
    throw new ValidationError(
      { code: ["syntax"] },
      errorText("functionSyntax", `Line ${read.line ?? 1}: ${read.message ?? ""}`, {
        line: read.line ?? 1,
        message: read.message ?? "",
      }),
    );
  }

  /** One worker per script: a page must not start any number of them. */
  private async room(
    tx: Transaction,
    ctx: OrgContext,
    { module, page, resourceIds }: Pick<ScriptInput, "module" | "page" | "resourceIds">,
    /** The script itself, which is not counted among the others. */
    id: string | null = null,
  ) {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`client_scripts:${ctx.orgId}`}, 0))`,
    );
    const [row] = rowsOf(
      await tx.execute(sql`SELECT count(*) FILTER (WHERE active AND module = ${module}
          AND page = ${page}) AS here, count(*) AS total
        FROM client_scripts WHERE organization_id = ${ctx.orgId}`),
    );
    const known = rowsOf(
      await tx.execute(sql`SELECT id FROM static_resources WHERE organization_id = ${ctx.orgId}
        AND id::text IN (SELECT jsonb_array_elements_text(${JSON.stringify(resourceIds)}::jsonb))`),
    );
    if (known.length !== resourceIds.length)
      throw new ValidationError({ resourceIds: ["invalid"] });
    const others = rowsOf(
      await tx.execute(sql`SELECT DISTINCT jsonb_array_elements_text(resource_ids) AS id
        FROM client_scripts WHERE organization_id = ${ctx.orgId} AND active
          AND module = ${module} AND page = ${page} AND id::text <> ${id ?? ""}`),
    ).map((other) => String(other.id));
    return {
      here: Number(row?.here),
      total: Number(row?.total),
      files: new Set([...others, ...resourceIds]).size,
    };
  }
  private checkFiles({ page }: Pick<ScriptInput, "page">, files: number) {
    // Commands run alone; each may have as many files as its input allows.
    if (page !== "command" && files > CLIENT_CODE_LIMITS.resourcesPerPage)
      throw new ConflictError(
        filledText("clientScriptFiles", "The scripts of one page can load at most {max} files.", {
          max: CLIENT_CODE_LIMITS.resourcesPerPage,
        }),
      );
  }
  private checkPlaces({ page }: Pick<ScriptInput, "page">, here: number) {
    if (page === "command") {
      if (here >= CLIENT_CODE_LIMITS.commands)
        throw new ConflictError(
          filledText("commandLimit", "At most {max} commands can be on.", {
            max: CLIENT_CODE_LIMITS.commands,
          }),
        );
    } else if (here >= CLIENT_CODE_LIMITS.scriptsPerPage)
      throw new ConflictError(
        filledText("clientScriptsPerPage", "At most {max} scripts can be on for one page.", {
          max: CLIENT_CODE_LIMITS.scriptsPerPage,
        }),
      );
  }
  /** Nobody keeps keys for a command that does not run any more. */
  private forgetKeys(tx: Transaction, ctx: OrgContext, id: string) {
    return tx.execute(sql`DELETE FROM command_shortcuts
      WHERE organization_id = ${ctx.orgId} AND script_id = ${id}`);
  }

  private async storeVersion(
    tx: Transaction,
    ctx: OrgContext,
    script: ClientScript,
    restoredFrom: number | null,
  ) {
    await tx.execute(sql`INSERT INTO client_script_versions
        (organization_id, script_id, version, content, restored_from, saved_by)
      VALUES (${ctx.orgId}, ${script.id}, ${script.version},
        ${JSON.stringify(contentOf(script))}::jsonb, ${restoredFrom}, ${ctx.userId})`);
    await tx.execute(sql`DELETE FROM client_script_versions WHERE organization_id = ${ctx.orgId}
      AND script_id = ${script.id} AND version <= ${script.version - KEEP_VERSIONS}`);
  }

  list(ctx: OrgContext): Promise<ClientScript[]> {
    return this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM client_scripts WHERE organization_id = ${ctx.orgId}
          ORDER BY name_key`),
      ).map(project),
    );
  }

  get(ctx: OrgContext, id: string): Promise<ClientScript> {
    return this.managed(ctx, (tx) => this.row(tx, ctx, id));
  }

  async create(ctx: OrgContext, raw: unknown): Promise<ClientScript> {
    const input = await this.checked(ctx, raw);
    return this.managed(ctx, async (tx) => {
      const { here, total, files } = await this.room(tx, ctx, input);
      if (total >= CLIENT_CODE_LIMITS.scripts)
        throw new ConflictError(
          filledText("clientScriptLimit", "You can have at most {max} client scripts.", {
            max: CLIENT_CODE_LIMITS.scripts,
          }),
        );
      this.checkPlaces(input, here);
      this.checkFiles(input, files);
      const [row] = rowsOf(
        await tx.execute(sql`INSERT INTO client_scripts (organization_id, name, name_key,
            description, module, page, event, field, code, resource_ids, created_by, updated_by)
          VALUES (${ctx.orgId}, ${input.name}, ${foldCase(input.name)}, ${input.description},
            ${input.module}, ${input.page}, ${input.event}, ${input.field}, ${input.code},
            ${JSON.stringify(input.resourceIds)}::jsonb, ${ctx.userId}, ${ctx.userId}) RETURNING *`),
      );
      const created = project(row as Row);
      await this.storeVersion(tx, ctx, created, null);
      return created;
    });
  }

  /** `revision` is the one the person saw. Any change makes a new version. */
  async save(
    ctx: OrgContext,
    id: string,
    raw: unknown,
    revision: number,
    restoredFrom: number | null = null,
  ): Promise<ClientScript> {
    const input = await this.checked(ctx, raw);
    return this.managed(ctx, async (tx) => {
      const { here, files } = await this.room(tx, ctx, input, id);
      const current = await this.row(tx, ctx, id, sql`FOR UPDATE`);
      if (current.revision !== revision) throw stale();
      if (JSON.stringify(contentOf(current)) === JSON.stringify(contentOf(input))) return current;
      const moves = current.module !== input.module || current.page !== input.page;
      if (current.active && moves) this.checkPlaces(input, here);
      if (current.active) this.checkFiles(input, files);
      if (moves) await this.forgetKeys(tx, ctx, id);
      const [row] = rowsOf(
        await tx.execute(sql`UPDATE client_scripts SET name = ${input.name},
            name_key = ${foldCase(input.name)}, description = ${input.description},
            module = ${input.module}, page = ${input.page}, event = ${input.event},
            field = ${input.field}, code = ${input.code},
            resource_ids = ${JSON.stringify(input.resourceIds)}::jsonb, version = version + 1,
            revision = revision + 1, last_failure = NULL, updated_by = ${ctx.userId},
            updated_at = now()
          WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING *`),
      );
      const saved = project(row as Row);
      await this.storeVersion(tx, ctx, saved, restoredFrom);
      return saved;
    });
  }

  setActive(ctx: OrgContext, id: string, active: boolean): Promise<ClientScript> {
    return this.managed(ctx, async (tx) => {
      const current = await this.row(tx, ctx, id);
      const { here, files } = await this.room(tx, ctx, current, id);
      if (active && !current.active) this.checkPlaces(current, here);
      if (active) this.checkFiles(current, files);
      else await this.forgetKeys(tx, ctx, id);
      const [row] = rowsOf(
        await tx.execute(sql`UPDATE client_scripts SET active = ${active},
            revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
          WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING *`),
      );
      if (!row) throw missing();
      return project(row);
    });
  }

  remove(ctx: OrgContext, id: string): Promise<ClientScript> {
    return this.managed(ctx, async (tx) => {
      const gone = await this.row(tx, ctx, id, sql`FOR UPDATE`);
      await tx.execute(
        sql`DELETE FROM client_scripts WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
      );
      return gone;
    });
  }

  versions(ctx: OrgContext, id: string): Promise<CodeVersion[]> {
    return this.managed(ctx, async (tx) => {
      await this.row(tx, ctx, id);
      return rowsOf(
        await tx.execute(sql`SELECT version, saved_by, saved_at, restored_from
          FROM client_script_versions
          WHERE organization_id = ${ctx.orgId} AND script_id = ${id} ORDER BY version DESC`),
      ).map(versionRow);
    });
  }

  version(ctx: OrgContext, id: string, version: number): Promise<ScriptInput> {
    return this.managed(ctx, async (tx) => {
      await this.row(tx, ctx, id);
      const [row] = Number.isSafeInteger(version)
        ? rowsOf(
            await tx.execute(sql`SELECT content FROM client_script_versions
              WHERE organization_id = ${ctx.orgId} AND script_id = ${id} AND version = ${version}`),
          )
        : [];
      if (!row) throw missing();
      // Versions from before there were files have no list of them.
      return {
        ...(row.content as ScriptInput),
        resourceIds: (row.content as ScriptInput).resourceIds ?? [],
      };
    });
  }

  async restore(ctx: OrgContext, id: string, version: number, revision: number) {
    return this.save(ctx, id, await this.version(ctx, id, version), revision, version);
  }

  /** What runs on one page for anybody who opens it; nothing while the switch is off. */
  async forPage(ctx: OrgContext, module: string, page: ScriptPage): Promise<PageScript[]> {
    if ((await closedModules(ctx)).has(module)) return [];
    return this.ready(
      ctx,
      sql`module = ${module} AND page = ${page} AND page <> 'command'
        ORDER BY created_at, id LIMIT ${CLIENT_CODE_LIMITS.scriptsPerPage}`,
    );
  }

  /** The commands anybody can start in the command window; nothing while the switch is off. */
  async commands(ctx: OrgContext): Promise<Pick<ClientScript, "id" | "name" | "description">[]> {
    if (!(await clientCodeEnabled(ctx))) return [];
    return withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT id, name, description FROM client_scripts
          WHERE organization_id = ${ctx.orgId} AND page = 'command' AND active
          ORDER BY name_key LIMIT ${CLIENT_CODE_LIMITS.commands}`),
      ).map(({ id, name, description }) => ({
        id: String(id),
        name: String(name),
        description: String(description),
      })),
    );
  }

  /** One command with its code, for the page that runs it. */
  async command(ctx: OrgContext, id: string): Promise<PageScript> {
    const [found] = isUuid(id) ? await this.ready(ctx, sql`id = ${id} AND page = 'command'`) : [];
    if (!found) throw missing();
    return found;
  }

  private async ready(ctx: OrgContext, which: SQL): Promise<PageScript[]> {
    if (!(await clientCodeEnabled(ctx))) return [];
    return withOrg(ctx, async (tx) => {
      const scripts = rowsOf(
        await tx.execute(sql`SELECT * FROM client_scripts
          WHERE organization_id = ${ctx.orgId} AND active AND ${which}`),
      ).map(project);
      const files = new Map(
        scripts.some(({ resourceIds }) => resourceIds.length)
          ? rowsOf(
              await tx.execute(sql`SELECT id, name, version FROM static_resources
                WHERE organization_id = ${ctx.orgId}`),
            ).map((row) => [
              String(row.id),
              { id: String(row.id), name: String(row.name), version: Number(row.version) },
            ])
          : [],
      );
      return scripts.map(({ id, name, event, field, code, version, resourceIds }) => ({
        ...{ id, name, event, field, code, version },
        resources: resourceIds.flatMap((file) => files.get(file) ?? []),
      }));
    });
  }

  /** The script as somebody's page runs it; null when it is off or gone. */
  async running(
    ctx: OrgContext,
    id: string,
  ): Promise<Pick<ClientScript, "id" | "module" | "name"> | null> {
    if (!isUuid(id) || !(await clientCodeEnabled(ctx))) return null;
    const [row] = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT id, module, name FROM client_scripts
          WHERE organization_id = ${ctx.orgId} AND id = ${id} AND active`),
      ),
    );
    return row && !(await closedModules(ctx)).has(String(row.module))
      ? { id: String(row.id), module: String(row.module), name: String(row.name) }
      : null;
  }

  /** Keeps the last failure for the administrators; anybody's browser can send one. */
  async noteFailure(ctx: OrgContext, id: string, raw: unknown): Promise<void> {
    const failure = parseInput(failureSchema, raw);
    if (!(await this.running(ctx, id))) throw missing();
    const stored = {
      ...failure,
      message: failure.message.replaceAll("\0", ""),
      at: new Date().toISOString(),
      userId: ctx.userId,
    };
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE client_scripts SET last_failure = ${JSON.stringify(stored)}::jsonb
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`),
    );
  }
}
