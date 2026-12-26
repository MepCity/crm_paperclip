import { createHmac, timingSafeEqual } from "node:crypto";
import { type SQL, sql } from "drizzle-orm";
import { iso, isUuid, pgCode, type Row, rowsOf } from "../approvals/shared";
import {
  ConflictError,
  errorText,
  isEntryRefusal,
  NotFoundError,
  ValidationError,
} from "../errors";
import { parseInput, requireFunctionAdmin, stale } from "../functions/service";
import { type OrgContext, sessionContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { foldCase } from "../text";
import { derivePurposeKey } from "../webforms/tokens";
import { readWidgetArchive, type WidgetFile, widgetFileType, widgetPath } from "./archive";
import {
  CLIENT_CODE_LIMITS,
  type CodeVersion,
  type OfferedWidget,
  type Widget,
  type WidgetInput,
  type WidgetType,
  widgetInputSchema,
} from "./model";
import { versionRow } from "./scripts";
import { clientCodeEnabled } from "./settings";
import { filledText } from "./texts";
import { lockWidgetPlaces } from "./widget-places";

export interface WidgetDependencies {
  /** Throws for a module that does not exist. */
  module(ctx: OrgContext, module: string): Promise<unknown>;
  /** Our own address, which a widget may not show or reach. */
  origin(): string;
}

const missing = () => new NotFoundError(errorText("widgetNotFound", "Widget not found."));

const project = (row: Row): Widget => ({
  id: String(row.id),
  name: String(row.name),
  description: String(row.description),
  type: row.type as WidgetType,
  module: row.module === null ? null : String(row.module),
  hosting: row.hosting as Widget["hosting"],
  page: String(row.page),
  hosts: row.hosts as string[],
  active: row.active === true,
  version: Number(row.version),
  revision: Number(row.revision),
  usedBy: (row.used_by as string[]) ?? [],
  updatedBy: String(row.updated_by),
  updatedAt: iso(row.updated_at),
});
type Shown = Pick<Widget, "hosting" | "page" | "hosts">;

/** Names whose session a file of a widget is for. It is a key to these files and nothing else. */
interface FileKey {
  session: string;
  org: string;
  widget: string;
  version: number;
  until: number;
}
const KEY_MS = 60 * 60 * 1000;
const sign = (body: string) =>
  createHmac("sha256", derivePurposeKey("widget-files")).update(body).digest("base64url");
export function widgetKey(key: Omit<FileKey, "until">, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...key, until: now + KEY_MS })).toString("base64url");
  return `${body}.${sign(body)}`;
}
export function readWidgetKey(text: string, now = Date.now()): FileKey | null {
  const [body = "", signature = "", ...rest] = text.split(".");
  const [given, wanted] = [Buffer.from(signature), Buffer.from(sign(body))];
  if (rest.length || given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
  const key = JSON.parse(Buffer.from(body, "base64url").toString()) as FileKey;
  return key.until > now ? key : null;
}

/** Widgets of an organization (ADR 0034). */
export class Widgets {
  constructor(private readonly deps: WidgetDependencies) {}

  private async managed<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    await requireFunctionAdmin(ctx);
    try {
      return await withOrg(ctx, async (tx) => {
        await lockWidgetPlaces(tx, ctx);
        return work(tx);
      });
    } catch (error) {
      if (pgCode(error) === "23505") throw new ValidationError({ name: ["taken"] });
      throw error;
    }
  }
  private async rows(tx: Transaction, ctx: OrgContext, where: SQL = sql``) {
    return rowsOf(
      await tx.execute(sql`SELECT w.*, v.hosting, v.page, v.hosts,
          (SELECT jsonb_agg(uses.name ORDER BY uses.name) FROM (
            SELECT t.name FROM web_tabs t
              WHERE t.organization_id = w.organization_id AND t.widget_id = w.id
            UNION
            SELECT h.name FROM home_pages h WHERE h.organization_id = w.organization_id
              AND h.components @> jsonb_build_array(jsonb_build_object('kind', 'widget', 'widgetId', w.id::text))
            UNION
            SELECT d.name FROM canvas_designs d WHERE d.organization_id = w.organization_id
              AND d.kind = 'home'
              AND jsonb_path_exists(d.definition, '$.nodes.*.component ? (@.kind == "widget" && @.widgetId == $id)',
                jsonb_build_object('id', w.id::text))
            UNION
            SELECT z.name FROM wizards z WHERE z.organization_id = w.organization_id
              AND jsonb_path_exists(z.definition, '$.screens[*].sections[*].items[*] ? (@.kind == "widget" && @.widgetId == $id)',
                jsonb_build_object('id', w.id::text))
            UNION
            SELECT (b.data->>'name') || ' · ' || (step.item->>'name')
              FROM record_store_entries b
              CROSS JOIN LATERAL jsonb_array_elements(
                coalesce(nullif(b.data->'draft'->'transitions', 'null'::jsonb), '[]'::jsonb) ||
                coalesce(nullif(b.data->'published'->'transitions', 'null'::jsonb), '[]'::jsonb)
              ) AS step(item)
              WHERE b.organization_id = w.organization_id AND b.kind = 'blueprint'
                AND b.data->>'removed' IS DISTINCT FROM 'true'
                AND jsonb_path_exists(step.item, '$.during[*] ? (@.kind == "widget" && @.widget == $id)',
                  jsonb_build_object('id', w.id::text))
          ) uses) AS used_by
        FROM widgets w
        JOIN widget_versions v ON v.organization_id = w.organization_id
          AND v.widget_id = w.id AND v.version = w.version
        WHERE w.organization_id = ${ctx.orgId} ${where} ORDER BY w.name_key`),
    ).map(project);
  }
  private async one(tx: Transaction, ctx: OrgContext, id: string) {
    const [found] = isUuid(id) ? await this.rows(tx, ctx, sql`AND w.id = ${id}`) : [];
    if (!found) throw missing();
    return found;
  }

  private async checked(ctx: OrgContext, raw: unknown): Promise<WidgetInput> {
    await requireFunctionAdmin(ctx);
    const input = parseInput(widgetInputSchema, raw);
    if (input.module) await this.deps.module(ctx, input.module);
    const own = new URL(this.deps.origin());
    const outside = [...(input.hosting === "external" ? [input.page] : []), ...input.hosts];
    if (outside.some((address) => new URL(address).host === own.host)) {
      const message = errorText("widgetOwnAddress", "A widget cannot use an address of this CRM.");
      throw new ValidationError({ page: [message] }, message);
    }
    return input.hosting === "external" ? { ...input, hosts: [] } : input;
  }
  /** The first page has to be a page of the package. */
  private checkPage(page: string, paths: readonly string[]): string {
    const path = widgetPath(page.replace(/^\//, ""));
    if (path && paths.includes(path) && /\.html?$/i.test(path)) return path;
    const message = filledText("widgetPage", "The package has no such page. Pages in it: {names}", {
      names:
        paths
          .filter((name) => /\.html?$/i.test(name))
          .slice(0, 5)
          .join(", ") || "—",
    });
    throw new ValidationError({ page: [message] }, message);
  }

  private async store(
    tx: Transaction,
    ctx: OrgContext,
    id: string,
    version: number,
    shown: Shown,
    files: readonly WidgetFile[],
    restoredFrom: number | null,
  ) {
    await tx.execute(sql`INSERT INTO widget_versions
        (organization_id, widget_id, version, hosting, page, hosts, restored_from, saved_by)
      VALUES (${ctx.orgId}, ${id}, ${version}, ${shown.hosting}, ${shown.page},
        ${JSON.stringify(shown.hosts)}::jsonb, ${restoredFrom}, ${ctx.userId})`);
    for (const { path, bytes } of files)
      await tx.execute(sql`INSERT INTO widget_files
          (organization_id, widget_id, version, path, content)
        VALUES (${ctx.orgId}, ${id}, ${version}, ${path}, ${Buffer.from(bytes)})`);
    await tx.execute(sql`DELETE FROM widget_versions WHERE organization_id = ${ctx.orgId}
      AND widget_id = ${id} AND version <= ${version - CLIENT_CODE_LIMITS.widgetVersions}`);
  }
  private async files(tx: Transaction, ctx: OrgContext, id: string, version: number) {
    return rowsOf(
      await tx.execute(sql`SELECT path, content FROM widget_files
        WHERE organization_id = ${ctx.orgId} AND widget_id = ${id} AND version = ${version}`),
    ).map((row): WidgetFile => ({ path: String(row.path), bytes: row.content as Buffer }));
  }

  list(ctx: OrgContext): Promise<Widget[]> {
    return this.managed(ctx, (tx) => this.rows(tx, ctx));
  }

  async create(ctx: OrgContext, raw: unknown, archive?: Uint8Array): Promise<Widget> {
    const input = await this.checked(ctx, raw);
    if (input.hosting === "internal" && !archive) throw new ValidationError({ file: ["required"] });
    const files = input.hosting === "internal" && archive ? readWidgetArchive(archive) : [];
    const page =
      input.hosting === "internal"
        ? this.checkPage(
            input.page,
            files.map(({ path }) => path),
          )
        : input.page;
    return this.managed(ctx, async (tx) => {
      const [count] = rowsOf(
        await tx.execute(
          sql`SELECT count(*) AS total FROM widgets WHERE organization_id = ${ctx.orgId}`,
        ),
      );
      if (Number(count?.total) >= CLIENT_CODE_LIMITS.widgets)
        throw new ConflictError(
          filledText("widgetLimit", "You can have at most {max} widgets.", {
            max: CLIENT_CODE_LIMITS.widgets,
          }),
        );
      const [row] = rowsOf(
        await tx.execute(sql`INSERT INTO widgets (organization_id, name, name_key, description,
            type, module, created_by, updated_by)
          VALUES (${ctx.orgId}, ${input.name}, ${foldCase(input.name)}, ${input.description},
            ${input.type}, ${input.module}, ${ctx.userId}, ${ctx.userId}) RETURNING id`),
      );
      const id = String(row?.id);
      await this.store(tx, ctx, id, 1, { ...input, page }, files, null);
      return this.one(tx, ctx, id);
    });
  }

  /** Without an archive the files stay. A change of what is shown makes a new version. */
  async save(
    ctx: OrgContext,
    id: string,
    raw: unknown,
    revision: number,
    archive?: Uint8Array,
  ): Promise<Widget> {
    const input = await this.checked(ctx, raw);
    const unpacked = input.hosting === "internal" && archive ? readWidgetArchive(archive) : null;
    return this.managed(ctx, async (tx) => {
      const current = await this.one(tx, ctx, id);
      if (current.revision !== revision) throw stale();
      if (current.usedBy.length && input.type !== current.type) throw this.used(current);
      let files = unpacked ?? [];
      let { page } = input;
      if (input.hosting === "internal") {
        if (!unpacked && current.hosting !== "internal")
          throw new ValidationError({ file: ["required"] });
        files = unpacked ?? (await this.files(tx, ctx, id, current.version));
        page = this.checkPage(
          page,
          files.map(({ path }) => path),
        );
      }
      const shown: Shown = { hosting: input.hosting, page, hosts: input.hosts };
      const before: Shown = { hosting: current.hosting, page: current.page, hosts: current.hosts };
      const changes = unpacked !== null || JSON.stringify(shown) !== JSON.stringify(before);
      const version = current.version + (changes ? 1 : 0);
      if (changes) await this.store(tx, ctx, id, version, shown, files, null);
      await tx.execute(sql`UPDATE widgets SET name = ${input.name},
          name_key = ${foldCase(input.name)}, description = ${input.description},
          type = ${input.type}, module = ${input.module}, version = ${version},
          revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return this.one(tx, ctx, id);
    });
  }

  setActive(ctx: OrgContext, id: string, active: boolean): Promise<Widget> {
    return this.managed(ctx, async (tx) => {
      await this.one(tx, ctx, id);
      await tx.execute(sql`UPDATE widgets SET active = ${active}, revision = revision + 1,
          updated_by = ${ctx.userId}, updated_at = now()
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return this.one(tx, ctx, id);
    });
  }

  private used(widget: Widget) {
    return new ConflictError(
      filledText("widgetUsed", "This widget is in use: {names}.", {
        names: widget.usedBy.join(", "),
      }),
    );
  }
  remove(ctx: OrgContext, id: string): Promise<Widget> {
    return this.managed(ctx, async (tx) => {
      const gone = await this.one(tx, ctx, id);
      if (gone.usedBy.length) throw this.used(gone);
      await tx.execute(
        sql`DELETE FROM widgets WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
      );
      return gone;
    });
  }

  versions(ctx: OrgContext, id: string): Promise<CodeVersion[]> {
    return this.managed(ctx, async (tx) => {
      await this.one(tx, ctx, id);
      return rowsOf(
        await tx.execute(sql`SELECT version, saved_by, saved_at, restored_from FROM widget_versions
          WHERE organization_id = ${ctx.orgId} AND widget_id = ${id} ORDER BY version DESC`),
      ).map(versionRow);
    });
  }

  restore(ctx: OrgContext, id: string, from: number, revision: number): Promise<Widget> {
    return this.managed(ctx, async (tx) => {
      const current = await this.one(tx, ctx, id);
      if (current.revision !== revision) throw stale();
      const [old] = Number.isSafeInteger(from)
        ? rowsOf(
            await tx.execute(sql`SELECT hosting, page, hosts FROM widget_versions
              WHERE organization_id = ${ctx.orgId} AND widget_id = ${id} AND version = ${from}`),
          )
        : [];
      if (!old) throw missing();
      const files = await this.files(tx, ctx, id, from);
      await this.store(tx, ctx, id, current.version + 1, old as unknown as Shown, files, from);
      await tx.execute(sql`UPDATE widgets SET version = version + 1, revision = revision + 1,
          updated_by = ${ctx.userId}, updated_at = now()
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return this.one(tx, ctx, id);
    });
  }

  /** The widgets of the home page, or of the records of a module, for whoever opens them. */
  async offered(ctx: OrgContext, module: string | null): Promise<OfferedWidget[]> {
    if (!(await clientCodeEnabled(ctx))) return [];
    return withOrg(ctx, async (tx) =>
      (
        await this.rows(
          tx,
          ctx,
          module === null
            ? sql`AND w.active AND w.type = 'home'`
            : sql`AND w.active AND w.module = ${module}`,
        )
      ).map(({ id, name, description, type }) => ({ id, name, description, type })),
    );
  }

  /** Whether a web tab may be made with this widget. */
  async forWebTab(ctx: OrgContext, id: string): Promise<void> {
    const widget = isUuid(id) && (await this.list(ctx)).find((one) => one.id === id);
    if (!widget) throw missing();
    if (widget.type !== "web_tab") throw missing();
  }

  /** The widget as somebody opens it; not found when it or everything is switched off. */
  async open(ctx: OrgContext, id: string): Promise<Widget> {
    if (!(await clientCodeEnabled(ctx))) throw missing();
    const widget = await withOrg(ctx, (tx) => this.one(tx, ctx, id));
    if (!widget.active) throw missing();
    return widget;
  }

  /**
   * One file for the browser. It sends no cookie from a frame without an origin, so the signed key
   * says who asks; whether they still may is looked up every time. Null whatever the reason.
   */
  async file(
    headers: Headers,
    text: string,
    path: string,
  ): Promise<{ bytes: Uint8Array; type: string; hosts: readonly string[] } | null> {
    const key = readWidgetKey(text);
    const type = widgetFileType(path);
    if (!key || !type) return null;
    const ctx = await sessionContext(headers, key.session, key.org).catch((error) => {
      if (isEntryRefusal(error)) return null;
      throw error;
    });
    if (!ctx || !(await clientCodeEnabled(ctx))) return null;
    return withOrg(ctx, async (tx) => {
      const [row] = rowsOf(
        await tx.execute(sql`SELECT f.content, v.hosts FROM widgets w
          JOIN widget_versions v ON v.organization_id = w.organization_id AND v.widget_id = w.id
            AND v.version = ${key.version}
          JOIN widget_files f ON f.organization_id = v.organization_id
            AND f.widget_id = v.widget_id AND f.version = v.version AND f.path = ${path}
          WHERE w.organization_id = ${ctx.orgId} AND w.id = ${key.widget} AND w.active`),
      );
      return row
        ? { bytes: row.content as Buffer, type, hosts: row.hosts as readonly string[] }
        : null;
    });
  }
}
