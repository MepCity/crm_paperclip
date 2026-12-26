import { sql } from "drizzle-orm";
import { z } from "zod";
import { assertSetupOpen } from "../access/team-setup";
import { ConflictError, errorText, NotFoundError, parseInput } from "../errors";
import type { FieldDefinition } from "../records/contract";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { definitionForEditor } from "./access";
import { assertReferences, assertRequiredFormFields, parseEditorDefinition } from "./check";
import {
  CANVAS_LIMITS,
  type CanvasDefinition,
  type CanvasPlace,
  type TemplateViewSummary,
} from "./model";
import type { CanvasDependencies, CanvasModule } from "./service";
import {
  mappedForm,
  readStoredTemplateDraft,
  type TemplateDraft,
  templateDraftSchema,
  templateFieldMapping,
} from "./template";

type Row = Record<string, unknown>;
const uuid = z.uuid();
const placeSchema = z.object({
  module: z.string().min(1).max(100),
  layoutId: z.string().min(1).max(200),
});
const missing = () =>
  new NotFoundError(errorText("canvasNotFound", "This design does not exist any more."));
const fail = (key: string, message: string) => new ConflictError(errorText(key, message));
const formFields = (module: CanvasModule) =>
  (module.formFields ?? module.fields).filter((field) => module.readable.has(field.apiName));

export interface TemplateView extends TemplateViewSummary {
  fields: readonly FieldDefinition[];
  sourceFields: readonly FieldDefinition[];
  draft: TemplateDraft;
}

export const templateViewSummary = (row: Row): TemplateViewSummary => ({
  id: String(row.id),
  module: String(row.module),
  layoutId: String(row.layout_id),
  saved: row.saved === true,
  publishedName: typeof row.published_name === "string" ? row.published_name : null,
});

export async function lockCanvasOrganization(tx: Transaction, ctx: OrgContext) {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`canvas:${ctx.orgId}`}, 0))`,
  );
}

export function templateOperations(
  deps: CanvasDependencies,
  host: {
    read(tx: Transaction, ctx: OrgContext, id: string): Promise<Row>;
    stale(row: Row): Error;
    store(tx: Transaction, ctx: OrgContext, id: string): Promise<void>;
    insert(
      tx: Transaction,
      ctx: OrgContext,
      place: CanvasPlace,
      name: string,
      definition: CanvasDefinition,
      ready: null,
      link: { id: string; templateId: string },
    ): Promise<string>;
    named<T>(work: Promise<T>): Promise<T>;
  },
) {
  const moduleAt = async (ctx: OrgContext, module: string, layout: string) => {
    await assertSetupOpen(ctx, [module], missing);
    const known = await deps.module(ctx, module);
    if (!known?.layoutIds.includes(layout)) throw missing();
    return known;
  };
  const readViews = async (tx: Transaction, ctx: OrgContext, id: string) =>
    (
      await tx.execute(sql`
      SELECT v.*, d.name AS published_name FROM canvas_template_views v
      LEFT JOIN canvas_designs d ON d.organization_id = v.organization_id
        AND d.id = v.id AND d.template_id = v.template_id
      WHERE v.organization_id = ${ctx.orgId} AND v.template_id = ${id}
      ORDER BY v.module, v.layout_id`)
    ).rows;

  async function readTemplate(tx: Transaction, ctx: OrgContext, id: string) {
    const row = await host.read(tx, ctx, id);
    if (row.kind !== "templates") throw missing();
    return row;
  }

  async function change<T>(
    ctx: OrgContext,
    id: string,
    revision: number,
    work: (tx: Transaction, row: Row) => Promise<T>,
  ) {
    await deps.assertManager(ctx);
    return host.named(
      withOrg(ctx, async (tx) => {
        await lockCanvasOrganization(tx, ctx);
        const row = await readTemplate(tx, ctx, id);
        const updated = await tx.execute(sql`
        UPDATE canvas_designs SET revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
        WHERE organization_id = ${ctx.orgId} AND id = ${id} AND revision = ${revision}
        RETURNING revision`);
        if (!updated.rows.length) throw host.stale(await readTemplate(tx, ctx, id));
        const value = await work(tx, row);
        await host.store(tx, ctx, id);
        return { revision: Number(updated.rows[0]?.revision), value };
      }),
    );
  }

  function draftFor(
    definition: CanvasDefinition,
    source: CanvasModule,
    target: CanvasModule,
    stored: TemplateDraft,
    candidate?: TemplateDraft,
  ) {
    const proposed = candidate ?? stored;
    const fields = templateFieldMapping(
      definition,
      source.fields,
      formFields(target),
      proposed.fields,
      stored.fields,
    );
    const shown = definitionForEditor(definition, source).nodes;
    const editable = (id: string) => {
      const part = definition.nodes[id];
      return (
        shown[id]?.type !== "sealed" || (part?.type === "field" && !source.hidden.has(part.field))
      );
    };
    return {
      ...proposed,
      fields: Object.fromEntries(Object.entries(fields).filter(([id]) => editable(id))),
      styles: Object.fromEntries(
        Object.entries(proposed.styles).filter(
          ([id]) => Object.hasOwn(definition.nodes, id) && editable(id),
        ),
      ),
      hidden: proposed.hidden.filter((id) => Object.hasOwn(definition.nodes, id) && editable(id)),
    };
  }

  return {
    async templateViews(ctx: OrgContext, id: string): Promise<TemplateView[]> {
      await deps.assertManager(ctx);
      const { row, views } = await withOrg(ctx, async (tx) => {
        const row = await readTemplate(tx, ctx, id);
        return { row, views: await readViews(tx, ctx, id) };
      });
      const [source, ...targets] = await Promise.all([
        moduleAt(ctx, String(row.module), String(row.layout_id)),
        ...views.map(async (view) => {
          try {
            return await moduleAt(ctx, String(view.module), String(view.layout_id));
          } catch (error) {
            if (error instanceof NotFoundError) return null;
            throw error;
          }
        }),
      ]);
      return views.flatMap((view, index) => {
        const target = targets[index];
        if (!target) return [];
        const stored = readStoredTemplateDraft(view.draft);
        const draft = draftFor(row.definition as CanvasDefinition, source, target, stored);
        const stale = Object.entries(stored.fields).some(
          ([id, field]) => field.target !== null && draft.fields[id]?.target !== field.target,
        );
        return [
          {
            ...templateViewSummary(view),
            saved: view.saved === true && !stale,
            fields: formFields(target),
            sourceFields: source.fields,
            draft,
          },
        ];
      });
    },

    async associateTemplate(ctx: OrgContext, id: string, revision: number, raw: unknown) {
      const places = parseInput(z.array(placeSchema).min(1).max(CANVAS_LIMITS.designs), raw);
      return change(ctx, id, revision, async (tx, row) => {
        await Promise.all([
          moduleAt(ctx, String(row.module), String(row.layout_id)),
          ...places.map(({ module, layoutId }) => moduleAt(ctx, module, layoutId)),
        ]);
        for (const { module, layoutId } of places)
          await tx.execute(sql`
            INSERT INTO canvas_template_views (organization_id, template_id, module, layout_id)
            VALUES (${ctx.orgId}, ${id}, ${module}, ${layoutId}) ON CONFLICT DO NOTHING`);
        return null;
      });
    },

    async saveTemplateView(
      ctx: OrgContext,
      id: string,
      revision: number,
      viewId: string,
      raw: unknown,
    ) {
      const draft = parseInput(templateDraftSchema, raw);
      const view = parseInput(uuid, viewId);
      return change(ctx, id, revision, async (tx, row) => {
        const associated = (await readViews(tx, ctx, id)).find((item) => item.id === view);
        if (!associated) throw missing();
        const [source, target] = await Promise.all([
          moduleAt(ctx, String(row.module), String(row.layout_id)),
          moduleAt(ctx, String(associated.module), String(associated.layout_id)),
        ]);
        const definition = row.definition as CanvasDefinition;
        const original = readStoredTemplateDraft(associated.draft);
        const normalized = draftFor(definition, source, target, original, draft);
        const editable = definitionForEditor(definition, source).nodes;
        for (const [id, field] of Object.entries(normalized.fields)) {
          const chosen = draft.fields[id];
          const before = original.fields[id];
          if (chosen && (chosen.source !== field.source || chosen.target !== field.target))
            throw fail("canvasMappingInvalid", "Choose a compatible field.");
          const targetGone =
            before?.target && !formFields(target).some(({ apiName }) => apiName === before.target);
          if (before?.target && target.hidden.has(before.target)) throw missing();
          const sourceChanged = before?.target && before.source !== field.source;
          if (
            (targetGone || sourceChanged || (field.sourceMissing && field.sourceInfo)) &&
            !field.target
          )
            throw fail("canvasMappingInvalid", "Choose a compatible field.");
        }
        for (const part of Object.values(definition.nodes)) {
          if (editable[part.id]?.type !== "sealed" || normalized.fields[part.id]) continue;
          const oldField = original.fields[part.id];
          const oldStyle = original.styles[part.id];
          if (oldField) normalized.fields[part.id] = oldField;
          if (oldStyle) normalized.styles[part.id] = oldStyle;
          if (original.hidden.includes(part.id)) normalized.hidden.push(part.id);
        }
        await tx.execute(sql`UPDATE canvas_template_views SET draft = ${JSON.stringify(normalized)}::jsonb, saved = true
          WHERE organization_id = ${ctx.orgId} AND template_id = ${id} AND id = ${view}`);
        return null;
      });
    },

    async publishTemplate(ctx: OrgContext, id: string, revision: number) {
      return change(ctx, id, revision, async (tx, row) => {
        const views = await readViews(tx, ctx, id);
        if (!views.length || views.some((view) => view.saved !== true))
          throw fail("canvasTemplateUnsaved", "Save every associated view before publishing.");
        const definition = row.definition as CanvasDefinition;
        const [source, ...targets] = await Promise.all([
          moduleAt(ctx, String(row.module), String(row.layout_id)),
          ...views.map((view) => moduleAt(ctx, String(view.module), String(view.layout_id))),
        ]);
        const editor = definitionForEditor(definition, source);
        if (
          Object.values(editor.nodes).some((part) => {
            const original = definition.nodes[part.id];
            return (
              part.type === "sealed" &&
              (original?.type !== "field" || source.hidden.has(original.field))
            );
          }) ||
          editor.rules.some((rule) => "sealed" in rule)
        )
          throw missing();

        for (const [index, view] of views.entries()) {
          const target = targets[index];
          if (!target) throw missing();
          const before = readStoredTemplateDraft(view.draft);
          const draft = draftFor(definition, source, target, before);
          if (
            Object.entries(before.fields).some(
              ([key, field]) => field.target !== null && draft.fields[key]?.target !== field.target,
            ) ||
            Object.values(draft.fields).some(
              (field) => field.sourceMissing && field.sourceInfo && !field.target,
            )
          )
            throw fail("canvasTemplateUnsaved", "Save every associated view before publishing.");
          const fallback = new Map(
            source.fields.flatMap((field) =>
              target.fields.some(
                (to) => to.apiName === field.apiName && to.dataType === field.dataType,
              )
                ? [[field.apiName, field.apiName] as const]
                : [],
            ),
          );
          const form = mappedForm(definition, draft, fallback);
          parseEditorDefinition(form, { kind: "form", listStyle: null });
          assertRequiredFormFields(
            form,
            target.formFields ?? target.fields,
            target.readable,
            target.label ?? String(view.module),
          );
          assertReferences(
            form,
            null,
            new Map(target.fields.map((field) => [field.apiName, field])),
          );
          const name = String(row.name);
          if (view.published_name) {
            await tx.execute(sql`UPDATE canvas_designs SET definition = ${JSON.stringify(form)}::jsonb,
              name = ${name}, enabled = true, revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
              WHERE organization_id = ${ctx.orgId} AND id = ${view.id} AND template_id = ${id}`);
            await host.store(tx, ctx, String(view.id));
          } else {
            await host.insert(
              tx,
              ctx,
              {
                kind: "form",
                module: String(view.module),
                layoutId: String(view.layout_id),
                listStyle: null,
              },
              name,
              form,
              null,
              { id: String(view.id), templateId: id },
            );
          }
        }
        return null;
      });
    },

    async unsyncTemplateView(
      ctx: OrgContext,
      id: string,
      revision: number,
      viewId: string,
      raw: unknown,
      disable = false,
    ) {
      const name = parseInput(z.string().trim().min(1).max(CANVAS_LIMITS.name), raw);
      const view = parseInput(uuid, viewId);
      return change(ctx, id, revision, async (tx, row) => {
        const associated = (await readViews(tx, ctx, id)).find((item) => item.id === view);
        if (!associated) throw missing();
        await moduleAt(ctx, String(associated.module), String(associated.layout_id));
        if (associated.published_name) {
          await tx.execute(sql`UPDATE canvas_designs SET name = ${name}, template_id = NULL,
            enabled = enabled AND ${row.enabled === true && !disable}, revision = revision + 1,
            updated_at = now(), updated_by = ${ctx.userId}
            WHERE organization_id = ${ctx.orgId} AND id = ${view} AND template_id = ${id}`);
          await host.store(tx, ctx, view);
        }
        await tx.execute(sql`DELETE FROM canvas_template_views WHERE organization_id = ${ctx.orgId}
          AND template_id = ${id} AND id = ${view}`);
        return null;
      });
    },
  };
}
