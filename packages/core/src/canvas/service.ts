import { isDeepStrictEqual } from "node:util";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getAccessSnapshot } from "../access";
import { assertSetupOpen, closedSetups, openSetups } from "../access/team-setup";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  parseInput,
  ValidationError,
} from "../errors";
import { homeAudienceChoices, homeAudienceSchema, knownHomeSubjects } from "../home-pages/audience";
import { HOME_LIMITS } from "../home-pages/model";
import type { FieldDefinition } from "../records/contract";
import { sanitizeNoteHtml } from "../records/note-html";
import { criteriaFields } from "../records/validation-rules";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { type CanvasReader, definitionForEditor, definitionForViewer, unseal } from "./access";
import { assertReferences, assertRequiredFormFields, parseEditorDefinition } from "./check";
import {
  CANVAS_HOME_MODULE,
  CANVAS_KINDS,
  CANVAS_LIMITS,
  type CanvasAssignments,
  type CanvasDefinition,
  type CanvasForEditor,
  type CanvasPlace,
  type CanvasSummary,
  type CanvasVersion,
  type CanvasView,
  type EditorDefinition,
  hasCanvasLayout,
  isSealedRule,
  LIST_STYLES,
  type ListStyle,
} from "./model";
import { legacyReadyList, READY_LIST_MODULES, readyKey, readyList } from "./ready-lists";
import {
  lockCanvasOrganization,
  templateOperations,
  templateViewSummary,
} from "./template-service";

/** What designs need to know of a module, for the person who asks. */
export interface CanvasModule extends CanvasReader {
  /** Fields the person may see. */
  fields: readonly FieldDefinition[];
  label?: string;
  layoutIds: readonly string[];
  formFields?: readonly FieldDefinition[];
}
export interface CanvasDependencies {
  /** Throws unless the caller may manage designs. */
  assertManager(ctx: OrgContext): Promise<void>;
  assertHomeManager?(ctx: OrgContext): Promise<void>;
  /** Null when the module does not exist, or not for this person. */
  module(ctx: OrgContext, module: string): Promise<CanvasModule | null>;
  /** Every field of a module whatever the caller may see; used for ready-made designs. */
  fieldNames(ctx: OrgContext, module: string): Promise<readonly string[]>;
}

const uuid = z.uuid();
const nameSchema = z
  .string()
  .trim()
  .min(1, { error: "Enter a name." })
  .max(CANVAS_LIMITS.name, { error: "The name is too long." });
const placeSchema = z
  .object({
    kind: z.enum(CANVAS_KINDS),
    module: z.string().min(1).max(100),
    layoutId: z.string().min(1).max(200).nullable(),
    listStyle: z.enum(LIST_STYLES).nullable(),
  })
  .strict()
  .refine((place) => (place.kind === "home") === (place.module === CANVAS_HOME_MODULE))
  .refine((place) => hasCanvasLayout(place.kind) === (place.layoutId !== null))
  .refine((place) => (place.kind === "list") === (place.listStyle !== null));
const revisionSchema = z.number().int().min(1);
export type AssignedCanvasKind = "detail" | "form";
const assignedKind = z.enum(["detail", "form"]);
const assignmentSchema = z.record(uuid, uuid);

type Row = Record<string, unknown>;
const missing = () =>
  new NotFoundError(errorText("canvasNotFound", "This design does not exist any more."));
const iso = (value: unknown) => new Date(String(value)).toISOString();
const isUnique = (error: unknown): boolean => {
  const found = error as { code?: string; cause?: unknown } | null;
  return Boolean(found) && (found?.code === "23505" || isUnique(found?.cause ?? null));
};

/** A newer version is stored than the one the editor opened. */
export class CanvasStaleError extends ConflictError {
  constructor(
    readonly revision: number,
    readonly savedBy: string | null,
    readonly savedAt: string,
  ) {
    super(errorText("canvasStale", "Somebody else saved this design in the meantime."));
  }
}

export function createCanvasService(deps: CanvasDependencies) {
  const manageKind = (ctx: OrgContext, kind: unknown) => {
    if (kind !== "home") return deps.assertManager(ctx);
    if (!deps.assertHomeManager) throw new ForbiddenError(undefined, "permission_denied");
    return deps.assertHomeManager(ctx);
  };
  const stale = (row: Row) =>
    new CanvasStaleError(
      Number(row.revision),
      (row.updated_by as string | null) ?? null,
      iso(row.updated_at),
    );
  const editable = (row: Row) => {
    if (row.template_id)
      throw new ForbiddenError(
        errorText("canvasLinkedForm", "Open this form through its template."),
      );
    return row;
  };
  const moduleOf = (ctx: OrgContext, module: string) =>
    module === CANVAS_HOME_MODULE ? Promise.resolve(null) : deps.module(ctx, module);
  const summary = (row: Row, modules: ReadonlyMap<string, CanvasModule | null>): CanvasSummary => {
    const module = modules.get(String(row.module));
    const layoutId = (row.layout_id as string | null) ?? null;
    return {
      id: String(row.id),
      kind: row.kind as CanvasSummary["kind"],
      module: String(row.module),
      layoutId,
      listStyle: (row.list_style as ListStyle | null) ?? null,
      name: String(row.name),
      readyKey: (row.ready_key as string | null) ?? null,
      enabled: row.enabled === true && row.template_enabled !== false,
      revision: Number(row.revision),
      parts: Number(row.parts ?? 0),
      rules: Number(row.rule_count ?? 0),
      createdBy: (row.created_by as string | null) ?? null,
      createdAt: iso(row.created_at),
      updatedBy: (row.updated_by as string | null) ?? null,
      updatedAt: iso(row.updated_at),
      profileIds: (row.profile_ids as string[] | null) ?? [],
      orphaned:
        row.kind !== "home" &&
        (!module || (layoutId !== null && !module.layoutIds.includes(layoutId))),
      templateId: (row.template_id as string | null) ?? null,
      ...(row.kind === "templates"
        ? {
            templateViews: ((row.template_views ?? []) as Row[])
              .filter(
                (view) =>
                  modules.has(String(view.module)) && modules.get(String(view.module)) !== null,
              )
              .map(templateViewSummary),
          }
        : {}),
    };
  };
  const COLUMNS = sql`d.id, d.kind, d.module, d.layout_id, d.list_style, d.name, d.ready_key,
    d.enabled, d.template_id, d.revision, d.home_subjects, d.home_description,
    (SELECT parent.enabled FROM canvas_designs parent WHERE parent.organization_id = d.organization_id
      AND parent.id = d.template_id) AS template_enabled,
    CASE WHEN d.kind = 'templates' THEN (SELECT coalesce(json_agg(v ORDER BY v.module, v.layout_id), '[]')
      FROM (SELECT tv.id, tv.module, tv.layout_id, tv.saved, form.name AS published_name
        FROM canvas_template_views tv LEFT JOIN canvas_designs form ON form.organization_id = tv.organization_id
          AND form.id = tv.id AND form.template_id = tv.template_id
        WHERE tv.organization_id = d.organization_id AND tv.template_id = d.id) v) END AS template_views, d.created_by, d.created_at, d.updated_by, d.updated_at,
    jsonb_array_length(d.definition->'rules') AS rule_count,
    (SELECT count(*) FROM jsonb_object_keys(d.definition->'nodes'))::int AS parts,
    (SELECT coalesce(json_agg(a.profile_id), '[]') FROM canvas_assignments a
      WHERE a.organization_id = d.organization_id AND a.design_id = d.id) AS profile_ids`;

  const read = async (tx: Transaction, ctx: OrgContext, id: string): Promise<Row> => {
    if (!uuid.safeParse(id).success) throw missing();
    const { rows } = await tx.execute(sql`
      SELECT ${COLUMNS}, d.definition FROM canvas_designs d
      WHERE d.organization_id = ${ctx.orgId} AND d.id = ${id}`);
    if (!rows[0]) throw missing();
    await manageKind(ctx, rows[0].kind);
    if (rows[0].kind !== "home") await assertSetupOpen(ctx, [String(rows[0].module)], missing);
    return rows[0];
  };
  const forEditor = async (ctx: OrgContext, row: Row): Promise<CanvasForEditor> => {
    const name = String(row.module);
    const module = await moduleOf(ctx, name);
    return {
      ...summary(row, new Map([[name, module]])),
      definition: definitionForEditor(listDefinition(row, module).definition, module ?? NOTHING),
    };
  };
  const store = async (tx: Transaction, ctx: OrgContext, id: string) => {
    await tx.execute(sql`
      INSERT INTO canvas_versions (organization_id, design_id, revision, name, definition, saved_by)
      SELECT organization_id, id, revision, name, definition, updated_by FROM canvas_designs
      WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
    await tx.execute(sql`
      DELETE FROM canvas_versions WHERE organization_id = ${ctx.orgId} AND design_id = ${id}
        AND revision <= (SELECT revision FROM canvas_designs
          WHERE organization_id = ${ctx.orgId} AND id = ${id}) - ${CANVAS_LIMITS.versions}`);
  };
  const insert = async (
    tx: Transaction,
    ctx: OrgContext,
    place: CanvasPlace,
    name: string,
    definition: CanvasDefinition,
    ready: string | null = null,
    link?: { id: string; templateId: string },
  ): Promise<string> => {
    const by = ready ? null : ctx.userId;
    const { rows } = await tx.execute(sql`
      INSERT INTO canvas_designs
        (organization_id, id, kind, module, layout_id, list_style, name, ready_key, definition,
         created_by, updated_by, enabled, template_id)
      VALUES (${ctx.orgId}, coalesce(${link?.id ?? null}::uuid, uuidv7()), ${place.kind}, ${place.module}, ${place.layoutId}, ${place.listStyle},
        ${name}, ${ready}, ${JSON.stringify(definition)}::jsonb, ${by}, ${by}, ${Boolean(link) || (place.kind !== "form" && place.kind !== "home")}, ${link?.templateId ?? null})
      RETURNING id`);
    const id = String((rows[0] as Row).id);
    await store(tx, ctx, id);
    return id;
  };
  const named = async <T>(work: Promise<T>): Promise<T> => {
    try {
      return await work;
    } catch (error) {
      if (!isUnique(error)) throw error;
      const text = errorText("canvasName", "This module already has a design with this name.");
      throw new ValidationError({ name: [text] }, text);
    }
  };

  async function assertRoom(tx: Transaction, ctx: OrgContext, kind: CanvasPlace["kind"]) {
    await lockCanvasOrganization(tx, ctx);
    const cap =
      kind === "templates" || kind === "home" ? CANVAS_LIMITS[kind] : CANVAS_LIMITS.designs;
    const { rows } = await tx.execute(sql`
      SELECT count(*)::int AS count FROM canvas_designs WHERE organization_id = ${ctx.orgId}
        AND (${cap === CANVAS_LIMITS.designs} OR kind = ${kind})`);
    if (Number(rows[0]?.count) >= cap)
      throw new ConflictError(
        errorText("canvasCount", `There can be at most ${cap} designs.`, { max: cap }),
      );
  }

  /** The five modules of the reference start with one design of every list style. */
  const ensureReady = async (ctx: OrgContext): Promise<void> => {
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT 1 FROM canvas_ready WHERE organization_id = ${ctx.orgId}`),
    );
    if (rows.length) return;
    const fields = await Promise.all(
      READY_LIST_MODULES.map(
        async (module) => [module, await deps.fieldNames(ctx, module)] as const,
      ),
    );
    await withOrg(ctx, async (tx) => {
      const marked = await tx.execute(sql`
        INSERT INTO canvas_ready (organization_id) VALUES (${ctx.orgId})
        ON CONFLICT DO NOTHING RETURNING organization_id`);
      if (!marked.rows.length) return;
      for (const [module, names] of fields)
        for (const listStyle of LIST_STYLES) {
          const key = readyKey(module, listStyle);
          await insert(
            tx,
            ctx,
            { kind: "list", module, layoutId: null, listStyle },
            key,
            readyList(module, listStyle, names),
            key,
          );
        }
    });
  };

  /**
   * The stored design with the sealed parts of older versions that somebody brought back, so that
   * they are kept although the person who saves cannot see them.
   */
  const withOlder = async (
    ctx: OrgContext,
    id: string,
    sent: EditorDefinition,
    current: CanvasDefinition,
    reader: CanvasReader,
  ): Promise<CanvasDefinition> => {
    // An older version may use the same id for something else, so only sealed ones count.
    const sealedIn = (definition: EditorDefinition) => ({
      parts: Object.values(definition.nodes)
        .filter((part) => part.type === "sealed")
        .map((part) => part.id),
      rules: definition.rules.filter(isSealedRule).map((rule) => rule.id),
    });
    const wanted = sealedIn(sent);
    const nodes = { ...current.nodes };
    const rules = new Map(current.rules.map((rule) => [rule.id, rule]));
    /** Takes what `version` knows and answers whether anything is still missing. */
    const take = (version: CanvasDefinition): boolean => {
      const sealed = sealedIn(definitionForEditor(version, reader));
      wanted.parts = wanted.parts.filter((part) => {
        const found = sealed.parts.includes(part) ? version.nodes[part] : undefined;
        if (found) nodes[part] = found;
        return !found;
      });
      wanted.rules = wanted.rules.filter((rule) => {
        const found = sealed.rules.includes(rule)
          ? version.rules.find((known) => known.id === rule)
          : undefined;
        if (found) rules.set(rule, found);
        return !found;
      });
      return wanted.parts.length + wanted.rules.length > 0;
    };
    if (!take(current)) return current;
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`
        SELECT definition FROM canvas_versions
        WHERE organization_id = ${ctx.orgId} AND design_id = ${id} ORDER BY revision DESC`),
    );
    for (const row of rows) if (!take(row.definition as CanvasDefinition)) break;
    return { ...current, nodes, rules: [...rules.values()] };
  };

  /** Checks a design that somebody sent against its schema, its place and the module. */
  const checked = async (
    ctx: OrgContext,
    place: CanvasPlace,
    input: unknown,
    current: CanvasDefinition | null,
    id: string | null = null,
  ): Promise<CanvasDefinition> => {
    const module = await moduleOf(ctx, place.module);
    const sent = parseEditorDefinition(input, place);
    const stored =
      current && id ? await withOlder(ctx, id, sent, current, module ?? NOTHING) : current;
    const definition = unseal(sent, stored);
    assertReferences(
      definition,
      stored,
      new Map((module?.fields ?? []).map((field) => [field.apiName, field])),
    );
    if (place.kind === "home") {
      const cards = Object.values(definition.nodes).filter((part) => part.type === "homeComponent");
      if (cards.length > HOME_LIMITS.components)
        throw new ValidationError({
          definition: [
            errorText("canvasHomeCards", "This home design has too many components.", {
              max: HOME_LIMITS.components,
            }),
          ],
        });
      return {
        ...definition,
        nodes: Object.fromEntries(
          Object.entries(definition.nodes).map(([id, part]) => [
            id,
            part.type === "homeComponent"
              ? {
                  ...part,
                  component: {
                    ...part.component,
                    id,
                    ...(part.component.kind === "text"
                      ? { html: sanitizeNoteHtml(part.component.html) }
                      : {}),
                  },
                }
              : part,
          ]),
        ),
      };
    }
    return definition;
  };

  /** Writes a new version when the design still is the one that was opened. */
  const change = (
    ctx: OrgContext,
    id: string,
    revision: number,
    next: {
      name?: string;
      definition?: CanvasDefinition;
      enabled?: boolean;
      share?: { subjects: unknown; description: string };
    },
  ) =>
    named(
      withOrg(ctx, async (tx) => {
        const current = editable(await read(tx, ctx, id));
        const renamedDefault =
          next.name && current.ready_key && !next.definition
            ? listDefinition(current, await moduleOf(ctx, String(current.module)))
            : null;
        const definition =
          next.definition ?? (renamedDefault?.prepared ? renamedDefault.definition : undefined);
        const { rows } = await tx.execute(sql`
          UPDATE canvas_designs SET
            name = coalesce(${next.name ?? null}, name),
            ready_key = CASE WHEN ${next.name ?? null}::text IS NULL THEN ready_key END,
            definition = coalesce(${definition ? JSON.stringify(definition) : null}::jsonb, definition),
            home_subjects = coalesce(${next.share ? JSON.stringify(next.share.subjects) : null}::jsonb, home_subjects),
            home_description = coalesce(${next.share?.description ?? null}, home_description),
            revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
          WHERE organization_id = ${ctx.orgId} AND id = ${id} AND revision = ${revision}
            AND template_id IS NULL AND (${next.enabled ?? null}::boolean IS NULL OR enabled = ${next.enabled ?? null})
          RETURNING id`);
        if (!rows.length) {
          const now = await read(tx, ctx, id);
          throw new CanvasStaleError(
            Number(now.revision),
            (now.updated_by as string | null) ?? null,
            iso(now.updated_at),
          );
        }
        if (current.kind === "templates" && (next.definition || next.name))
          await tx.execute(sql`UPDATE canvas_template_views SET saved = false
            WHERE organization_id = ${ctx.orgId} AND template_id = ${id}`);
        await store(tx, ctx, id);
        // Refuses, and takes back, a change to a design of a closed team module.
        return read(tx, ctx, id);
      }),
    );

  const manage = async (ctx: OrgContext, module?: string) => {
    await deps.assertManager(ctx);
    await assertSetupOpen(ctx, [module], missing);
  };
  const assertTemplateTargetsOpen = async (ctx: OrgContext, row: Row) => {
    const views = (row.template_views ?? []) as Row[];
    await assertSetupOpen(
      ctx,
      views.map((view) => String(view.module)),
      missing,
    );
  };
  const checkPublish = async (ctx: OrgContext, row: Row, definition: CanvasDefinition) => {
    if (row.kind !== "form") return;
    const module = await deps.module(ctx, String(row.module));
    if (!module?.layoutIds.includes(String(row.layout_id))) throw missing();
    assertRequiredFormFields(definition, module.formFields ?? module.fields, module.readable);
  };
  const loadVersion = async (tx: Transaction, ctx: OrgContext, id: string, revision: number) => {
    const { rows } = await tx.execute(sql`
      SELECT name, definition FROM canvas_versions
      WHERE organization_id = ${ctx.orgId} AND design_id = ${id} AND revision = ${revision}`);
    if (!rows[0]) throw missing();
    return rows[0] as Row & { definition: CanvasDefinition };
  };

  return {
    ...templateOperations(deps, { read, stale, store, insert, named }),
    async list(ctx: OrgContext, scope: "module" | "home" = "module"): Promise<CanvasSummary[]> {
      await manageKind(ctx, scope);
      if (scope === "module") await ensureReady(ctx);
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(sql`
          SELECT ${COLUMNS} FROM canvas_designs d WHERE d.organization_id = ${ctx.orgId}
            AND (d.kind = 'home') = ${scope === "home"}
          ORDER BY d.module, d.kind, lower(d.name)`),
      );
      if (scope === "home") return rows.map((row) => summary(row, new Map()));
      const names = [
        ...new Set(
          rows.flatMap((row) => [
            String(row.module),
            ...((row.template_views ?? []) as Row[]).map((view) => String(view.module)),
          ]),
        ),
      ];
      const closed = await closedSetups(ctx);
      const modules = new Map(
        await Promise.all(
          names.map(
            async (name) => [name, closed.has(name) ? null : await moduleOf(ctx, name)] as const,
          ),
        ),
      );
      return openSetups(
        ctx,
        rows.map((row) => summary(row, modules)),
      );
    },

    async get(ctx: OrgContext, id: string): Promise<CanvasForEditor> {
      return forEditor(ctx, await withOrg(ctx, (tx) => read(tx, ctx, id)));
    },

    /** `from` names the design whose sealed parts the new one takes over. */
    async create(
      ctx: OrgContext,
      input: { place: CanvasPlace; name: string; definition: unknown; from?: string },
    ): Promise<string> {
      const parsed = placeSchema.safeParse(input.place);
      if (!parsed.success) throw new ValidationError({ module: ["Choose a module."] });
      const place = parsed.data;
      await manageKind(ctx, place.kind);
      if (place.kind !== "home") await assertSetupOpen(ctx, [place.module], missing);
      const { name } = parseInput(z.object({ name: nameSchema }), { name: input.name });
      const module = await moduleOf(ctx, place.module);
      if (
        place.kind !== "home" &&
        (!module || (place.layoutId && !module.layoutIds.includes(place.layoutId)))
      )
        throw new NotFoundError(errorText("canvasModule", "This module or layout does not exist."));
      const source = input.from
        ? await withOrg(ctx, (tx) => read(tx, ctx, String(input.from)))
        : null;
      const stored =
        source && source.module === place.module && source.kind === place.kind
          ? (source.definition as CanvasDefinition)
          : null;
      const definition = await checked(ctx, place, input.definition, stored, input.from ?? null);
      return named(
        withOrg(ctx, async (tx) => {
          await assertRoom(tx, ctx, place.kind);
          return insert(tx, ctx, place, name, definition);
        }),
      );
    },

    /** Without a name the design keeps the one it has. */
    async save(
      ctx: OrgContext,
      id: string,
      revision: number,
      input: { name?: string; definition: unknown },
    ): Promise<CanvasForEditor> {
      const row = editable(await withOrg(ctx, (tx) => read(tx, ctx, id)));
      const place = summary(row, new Map());
      const name =
        input.name === undefined
          ? undefined
          : parseInput(z.object({ name: nameSchema }), { name: input.name }).name;
      const module = place.readyKey ? await moduleOf(ctx, place.module) : null;
      const definition = await checked(
        ctx,
        place,
        input.definition,
        listDefinition(row, module).definition,
        id,
      );
      if (row.enabled === true) await checkPublish(ctx, row, definition);
      return forEditor(
        ctx,
        await change(ctx, id, parseInput(revisionSchema, revision), {
          definition,
          ...(row.kind === "form" ? { enabled: row.enabled === true } : {}),
          ...(name === undefined ? {} : { name }),
        }),
      );
    },

    async rename(ctx: OrgContext, id: string, revision: number, name: string) {
      const parsed = parseInput(z.object({ name: nameSchema }), { name });
      const row = await change(ctx, id, parseInput(revisionSchema, revision), parsed);
      return summary(row, new Map());
    },

    async copy(ctx: OrgContext, id: string, name: string): Promise<string> {
      const parsed = parseInput(z.object({ name: nameSchema }), { name });
      return named(
        withOrg(ctx, async (tx) => {
          const row = editable(await read(tx, ctx, id));
          const place = summary(row, new Map());
          await assertRoom(tx, ctx, place.kind);
          const module = place.readyKey ? await moduleOf(ctx, place.module) : null;
          return insert(tx, ctx, place, parsed.name, listDefinition(row, module).definition);
        }),
      );
    },

    async setEnabled(
      ctx: OrgContext,
      id: string,
      enabled: boolean,
      revision?: number,
    ): Promise<CanvasSummary> {
      return withOrg(ctx, async (tx) => {
        const row = editable(await read(tx, ctx, id));
        await assertTemplateTargetsOpen(ctx, row);
        if (revision !== undefined && Number(row.revision) !== revision) throw stale(row);
        if (row.kind === "home" && enabled && !(row.home_subjects as unknown[]).length)
          throw new ValidationError({
            subjects: [
              errorText("homePageShare", "Choose at least one person or group of people."),
            ],
          });
        if (enabled === true) await checkPublish(ctx, row, row.definition as CanvasDefinition);
        const updated = await tx.execute(sql`
          UPDATE canvas_designs SET enabled = ${enabled === true},
            revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
          WHERE organization_id = ${ctx.orgId} AND id = ${id} AND revision = ${Number(row.revision)}
          RETURNING id`);
        if (!updated.rows.length) {
          const now = await read(tx, ctx, id);
          throw new CanvasStaleError(
            Number(now.revision),
            now.updated_by as string | null,
            iso(now.updated_at),
          );
        }
        await store(tx, ctx, id);
        return summary(
          { ...row, enabled: enabled === true, revision: Number(row.revision) + 1 },
          new Map(),
        );
      });
    },

    async remove(ctx: OrgContext, id: string, revision?: number): Promise<CanvasSummary> {
      return withOrg(ctx, async (tx) => {
        const row = editable(await read(tx, ctx, id));
        await assertTemplateTargetsOpen(ctx, row);
        if (revision !== undefined && Number(row.revision) !== revision) throw stale(row);
        const removed = await tx.execute(sql`
          DELETE FROM canvas_designs WHERE organization_id = ${ctx.orgId} AND id = ${id}
            AND revision = ${Number(row.revision)} AND template_id IS NULL RETURNING id`);
        if (!removed.rows.length) throw stale(await read(tx, ctx, id));
        return summary(row, new Map());
      });
    },

    async versions(ctx: OrgContext, id: string): Promise<CanvasVersion[]> {
      return withOrg(ctx, async (tx) => {
        editable(await read(tx, ctx, id));
        const { rows } = await tx.execute(sql`
          SELECT revision, name, saved_by, saved_at FROM canvas_versions
          WHERE organization_id = ${ctx.orgId} AND design_id = ${id} ORDER BY revision DESC`);
        return rows.map((row) => ({
          revision: Number(row.revision),
          name: String(row.name),
          savedBy: (row.saved_by as string | null) ?? null,
          savedAt: iso(row.saved_at),
        }));
      });
    },

    async version(ctx: OrgContext, id: string, revision: number): Promise<EditorDefinition> {
      const [design, old] = await withOrg(ctx, async (tx) => [
        await read(tx, ctx, id),
        await loadVersion(tx, ctx, id, parseInput(revisionSchema, revision)),
      ]);
      const module = await moduleOf(ctx, String(editable(design).module));
      return definitionForEditor(old.definition, module ?? NOTHING);
    },

    /** An old version becomes the newest one; nothing in between is lost. */
    async restore(ctx: OrgContext, id: string, revision: number, old: number) {
      const [row, { definition }] = await withOrg(
        ctx,
        async (tx) =>
          [
            await read(tx, ctx, id),
            await loadVersion(tx, ctx, id, parseInput(revisionSchema, old)),
          ] as const,
      );
      editable(row);
      if (row.enabled === true) await checkPublish(ctx, row, definition);
      return forEditor(
        ctx,
        await change(ctx, id, revision, {
          definition,
          ...(row.kind === "form" ? { enabled: row.enabled === true } : {}),
        }),
      );
    },

    async homeSharing(ctx: OrgContext, id: string) {
      await manageKind(ctx, "home");
      const [row, choices] = await Promise.all([
        withOrg(ctx, (tx) => read(tx, ctx, id)),
        homeAudienceChoices(ctx),
      ]);
      if (row.kind !== "home") throw missing();
      return {
        choices,
        name: String(row.name),
        description: String(row.home_description),
        subjects: homeAudienceSchema.parse(row.home_subjects),
        revision: Number(row.revision),
      };
    },

    async shareHome(ctx: OrgContext, id: string, revision: number, raw: unknown) {
      await manageKind(ctx, "home");
      const { name, description, subjects } = parseInput(
        z.object({
          name: nameSchema,
          description: z.string().trim().max(HOME_LIMITS.description),
          subjects: homeAudienceSchema,
        }),
        raw,
      );
      const [row, choices] = await Promise.all([
        withOrg(ctx, (tx) => read(tx, ctx, id)),
        homeAudienceChoices(ctx),
      ]);
      if (row.kind !== "home") throw missing();
      const known = knownHomeSubjects(choices, subjects);
      if (!known.length)
        throw new ValidationError({
          subjects: [errorText("homePageShare", "Choose at least one person or group of people.")],
        });
      return forEditor(
        ctx,
        await change(ctx, id, revision, { name, share: { subjects: known, description } }),
      );
    },

    /** A design from a file, fitted to a module; answers how many parts had to be left out. */
    async fit(
      ctx: OrgContext,
      place: CanvasPlace,
      input: unknown,
    ): Promise<{ definition: EditorDefinition; dropped: number }> {
      await manageKind(ctx, place.kind);
      if (place.kind !== "home") await assertSetupOpen(ctx, [place.module], missing);
      const parsed = parseEditorDefinition(input, place);
      const module = await moduleOf(ctx, place.module);
      const whole = unseal(parsed, null);
      const definition = unseal(definitionForEditor(whole, module ?? NOTHING), null);
      return {
        definition,
        dropped: Object.keys(parsed.nodes).length - Object.keys(definition.nodes).length,
      };
    },

    async assignments(
      ctx: OrgContext,
      module: string,
      layoutId: string,
      kind: AssignedCanvasKind = "detail",
    ): Promise<CanvasAssignments> {
      await manage(ctx, module);
      return withOrg(ctx, (tx) =>
        readAssignments(tx, ctx, module, layoutId, parseInput(assignedKind, kind)),
      );
    },

    /** `before` is what the person saw; a change made meanwhile is not overwritten. */
    async assign(
      ctx: OrgContext,
      module: string,
      layoutId: string,
      before: unknown,
      after: unknown,
      kind: AssignedCanvasKind = "detail",
    ): Promise<CanvasAssignments> {
      await manage(ctx, module);
      const [seen, wanted] = [
        parseInput(assignmentSchema, before),
        parseInput(assignmentSchema, after),
      ];
      return withOrg(ctx, async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`canvas:${ctx.orgId}:${module}:${layoutId}:${kind}`}, 0))`,
        );
        const now = await readAssignments(
          tx,
          ctx,
          module,
          layoutId,
          parseInput(assignedKind, kind),
        );
        const same = (a: CanvasAssignments, b: CanvasAssignments) =>
          Object.keys({ ...a, ...b }).every((key) => a[key] === b[key]);
        if (!same(now, seen))
          throw new ConflictError(
            errorText("canvasAssignments", "Somebody else changed the assignment. Open it again."),
          );
        const additions = Object.entries(wanted).filter(([profile, id]) => now[profile] !== id);
        const { rows } = await tx.execute(sql`
          SELECT d.id FROM canvas_designs d
          LEFT JOIN canvas_designs template ON template.organization_id = d.organization_id AND template.id = d.template_id
          WHERE d.organization_id = ${ctx.orgId} AND d.kind = ${kind}
            AND d.module = ${module} AND d.layout_id = ${layoutId}
            AND (d.template_id IS NULL OR template.enabled)`);
        const known = new Set(rows.map((row) => String(row.id)));
        if (!additions.every(([, id]) => known.has(id))) throw missing();
        await tx.execute(sql`
          DELETE FROM canvas_assignments WHERE organization_id = ${ctx.orgId}
            AND module = ${module} AND layout_id = ${layoutId} AND kind = ${kind}`);
        for (const [profile, design] of Object.entries(wanted)) {
          const made = await tx.execute(sql`
            INSERT INTO canvas_assignments
              (organization_id, module, layout_id, profile_id, design_id, kind)
            SELECT ${ctx.orgId}, ${module}, ${layoutId}, id, ${design}, ${kind} FROM access_profiles
            WHERE organization_id = ${ctx.orgId} AND id = ${profile} RETURNING profile_id`);
          if (!made.rows.length) throw new NotFoundError();
        }
        return wanted;
      });
    },

    /** The record page design of the caller's profile; null for the standard page. */
    async recordDesign(
      ctx: OrgContext,
      module: string,
      layoutId: string | null,
      kind: AssignedCanvasKind = "detail",
    ): Promise<CanvasView | null> {
      const [known, access] = await Promise.all([deps.module(ctx, module), getAccessSnapshot(ctx)]);
      if (!known) throw new ForbiddenError(undefined, "permission_denied");
      const layout = layoutId ?? known.layoutIds[0];
      if (!layout || !known.layoutIds.includes(layout)) return null;
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(sql`
          SELECT d.id, d.name, d.ready_key, d.definition FROM canvas_assignments a
          JOIN canvas_designs d ON d.organization_id = a.organization_id AND d.id = a.design_id
          LEFT JOIN canvas_designs template ON template.organization_id = d.organization_id AND template.id = d.template_id
          WHERE a.organization_id = ${ctx.orgId} AND a.module = ${module}
            AND a.layout_id = ${layout} AND a.profile_id = ${access.profileId}
            AND a.kind = ${kind} AND d.kind = a.kind
            AND d.enabled AND (d.template_id IS NULL OR template.enabled) AND d.module = a.module AND d.layout_id = a.layout_id`),
      );
      return rows[0] ? forViewer(rows[0], known) : null;
    },

    /** The list designs that are on, for the presentation menu. */
    async listDesigns(ctx: OrgContext, module: string): Promise<CanvasView[]> {
      const known = await deps.module(ctx, module);
      if (!known) throw new ForbiddenError(undefined, "permission_denied");
      await ensureReady(ctx);
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(sql`
          SELECT id, module, name, ready_key, list_style, definition FROM canvas_designs
          WHERE organization_id = ${ctx.orgId} AND kind = 'list' AND module = ${module} AND enabled
          ORDER BY array_position(ARRAY['custom', 'tile', 'table'], list_style), lower(name)`),
      );
      return rows.map((row) => {
        const { definition, prepared } = listDefinition(row, known);
        return {
          ...forViewer({ ...row, definition }, known),
          ...(prepared ? { prepared: true } : {}),
        };
      });
    },

    /** Whether the list can offer to print with a design. */
    async hasPrintDesign(ctx: OrgContext, module: string): Promise<boolean> {
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(sql`
          SELECT 1 FROM canvas_designs
          WHERE organization_id = ${ctx.orgId} AND kind = 'print' AND module = ${module} AND enabled
          LIMIT 1`),
      );
      return rows.length > 0;
    },

    async printDesigns(ctx: OrgContext, module: string): Promise<CanvasView[]> {
      const known = await deps.module(ctx, module);
      if (!known) throw new ForbiddenError(undefined, "permission_denied");
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(sql`
          SELECT id, name, definition FROM canvas_designs
          WHERE organization_id = ${ctx.orgId} AND kind = 'print' AND module = ${module} AND enabled
          ORDER BY lower(name)`),
      );
      return rows.map((row) => forViewer(row, known));
    },

    /** Every rule of every design, for the overview in the settings. */
    async rules(
      ctx: OrgContext,
    ): Promise<
      { designId: string; ruleId: string; name: string | null; active: boolean; fields: string[] }[]
    > {
      await manage(ctx);
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(sql`
          SELECT id, module, definition FROM canvas_designs
          WHERE organization_id = ${ctx.orgId} AND template_id IS NULL AND kind <> 'home' AND jsonb_array_length(definition->'rules') > 0
          ORDER BY module, lower(name)`),
      );
      const closed = await closedSetups(ctx);
      const found = [];
      for (const row of rows) {
        if (closed.has(String(row.module))) continue;
        const module = await deps.module(ctx, String(row.module));
        const stored = (row.definition as CanvasDefinition).rules;
        const shown = definitionForEditor(
          row.definition as CanvasDefinition,
          module ?? NOTHING,
        ).rules;
        for (const [index, rule] of shown.entries())
          found.push({
            designId: String(row.id),
            ruleId: rule.id,
            name: "sealed" in rule ? null : rule.name,
            active: stored[index]?.active === true,
            fields: "sealed" in rule ? [] : [...new Set(criteriaFields(rule.criteria))],
          });
      }
      return found;
    },
  };
}
export type CanvasService = ReturnType<typeof createCanvasService>;

/** Somebody who may see nothing: everything with data is sealed. */
const NOTHING: CanvasReader = {
  readable: new Set(),
  hidden: new Set(),
  hiddenNames: [],
  opensList: () => true,
};

/** Upgrade exact defaults at read time. An edited layout keeps its saved definition. */
function listDefinition(row: Row, module: CanvasReader | null) {
  const definition = row.definition as CanvasDefinition;
  if (!row.list_style || !module) return { definition, prepared: false };
  const apiName = String(row.module);
  const style = row.list_style as ListStyle;
  const storedFields = Object.values(definition.nodes).flatMap((part) =>
    part.type === "field" ? [part.field] : [],
  );
  if (row.ready_key && isDeepStrictEqual(definition, legacyReadyList(apiName, style, storedFields)))
    return {
      definition: readyList(apiName, style, [...module.readable, ...module.hidden]),
      prepared: true,
    };
  return {
    definition,
    prepared: isDeepStrictEqual(definition, readyList(apiName, style, storedFields)),
  };
}

const forViewer = (row: Row, reader: CanvasReader): CanvasView => ({
  id: String(row.id),
  name: String(row.name),
  readyKey: (row.ready_key as string | null) ?? null,
  listStyle: (row.list_style as ListStyle | null) ?? null,
  definition: definitionForViewer(row.definition as CanvasDefinition, reader),
});

async function readAssignments(
  tx: Transaction,
  ctx: OrgContext,
  module: string,
  layoutId: string,
  kind: AssignedCanvasKind,
): Promise<CanvasAssignments> {
  const { rows } = await tx.execute(sql`
    SELECT profile_id, design_id FROM canvas_assignments
    WHERE organization_id = ${ctx.orgId} AND module = ${module} AND layout_id = ${layoutId} AND kind = ${kind}`);
  return Object.fromEntries(rows.map((row) => [String(row.profile_id), String(row.design_id)]));
}
