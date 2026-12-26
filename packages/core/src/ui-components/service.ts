import { sql } from "drizzle-orm";
import { can, catalogueNameOf, getAccessSnapshot } from "../access";
import { profileChoices } from "../access/made-modules";
import { iso, isUuid, pgCode, type Row, rowsOf } from "../approvals/shared";
import { parse } from "../automation/validate";
import type { ActionTarget } from "../custom-actions/store";
import { ConflictError, errorText, NotFoundError, ValidationError } from "../errors";
import { requireFunctionAdmin } from "../functions/service";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { foldCase } from "../text";
import type { WebTabFolder } from "../web-tabs/model";
import {
  argumentValues,
  type ComponentArguments,
  type ComponentDefinition,
  type ComponentPlace,
  type ComponentPlaceInput,
  type ComponentProblem,
  type ComponentUse,
  type ComponentVariable,
  type ComponentVersion,
  componentDefinitionSchema,
  componentHeadSchema,
  componentPlaceSchema,
  componentProblems,
  createComponentSchema,
  emptyComponent,
  missingArguments,
  type OpenedComponent,
  type OpenedFrom,
  UI_COMPONENT_LIMITS,
  type UiComponent,
} from "./model";

export interface UiComponentDependencies {
  /** Names the menu already uses, for a place in the menu. */
  menuNames(ctx: OrgContext): Promise<readonly string[]>;
  /** Fields of a module an argument may take its value from. */
  fields(ctx: OrgContext, module: string): Promise<ReadonlySet<string>>;
  /** Their texts for one record, as far as `ctx` may read them; refuses a record they may not. */
  values(
    ctx: OrgContext,
    module: string,
    target: ActionTarget,
    used: ReadonlySet<string>,
  ): Promise<readonly ReadonlyMap<string, string>[]>;
  /** The component of a custom button `ctx` may press; null when there is none. */
  buttonComponent(ctx: OrgContext, module: string, id: string): Promise<string | null>;
  webTab?(
    ctx: OrgContext,
    id: string,
  ): Promise<{
    name: string;
    componentId?: string | null;
    componentArguments?: ComponentArguments;
  }>;
  /** Throws unless an answer to the stored query can be given. */
  storedQuery(ctx: OrgContext, apiName: string): Promise<unknown>;
}
export type ComponentRow = Omit<UiComponent, "draft" | "published"> & {
  draft: boolean;
  published: boolean;
  uses: readonly ComponentUse[];
};
export interface DraftInput {
  name: string;
  description: string;
  definition: ComponentDefinition;
}

const missing = () => new NotFoundError(errorText("componentNotFound", "Component not found."));
const placeMissing = () =>
  new NotFoundError(errorText("componentPlaceNotFound", "This component is not here any more."));
const changed = () =>
  new ConflictError(
    errorText(
      "componentChanged",
      "Somebody else has changed this component. Reload the page before you save.",
    ),
  );
const componentOf = (row: Row): UiComponent => ({
  id: String(row.id),
  name: String(row.name),
  apiName: String(row.api_name),
  description: String(row.description),
  draft: row.draft as ComponentDefinition | null,
  published: row.published as ComponentDefinition | null,
  version: Number(row.version),
  revision: Number(row.revision),
  createdBy: String(row.created_by),
  createdAt: iso(row.created_at),
  updatedBy: String(row.updated_by),
  updatedAt: iso(row.updated_at),
});
const placeOf = (row: Row): ComponentPlace =>
  ({
    id: String(row.id),
    componentId: String(row.component_id),
    kind: row.kind,
    target: String(row.target),
    title: String(row.title),
    arguments: row.arguments,
    profileIds: row.profile_ids,
  }) as ComponentPlace;

const PROBLEMS: Record<ComponentProblem["code"], string> = {
  empty: "The component is empty.",
  nameTaken: 'The name "{name}" is used twice.',
  unknownName: 'Nothing is called "{name}".',
  badExpression: 'This expression cannot be read: "{name}".',
  noQuery: '"{name}" has no query.',
  noModule: '"{name}" has no module.',
  noInput: '"{name}" sets no input.',
  noAction: 'The button "{name}" does nothing.',
  noOptions: '"{name}" has no choices.',
  loop: 'The query "{name}" would start itself again and again.',
  address: 'The button "{name}" needs an address that starts with http:// or https://.',
};
const problemText = ({ code, name }: ComponentProblem) =>
  errorText(`componentProblem_${code}`, PROBLEMS[code].replace("{name}", name), { name });

const missingPlaceArgument = (name: string) =>
  new ConflictError(
    errorText(
      "componentPlaceArgument",
      `"${name}" gives no value for a mandatory variable. Change that place first, or make the variable optional.`,
      { name },
    ),
  );

/** Setup of interface components by administrators, and opening them for everybody else. */
export function createUiComponents(deps: UiComponentDependencies) {
  const manage = (ctx: OrgContext) => requireFunctionAdmin(ctx);
  const rowOf = async (
    tx: Transaction,
    ctx: OrgContext,
    id: string,
    lock = false,
  ): Promise<UiComponent> => {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(
            sql`SELECT * FROM ui_components WHERE organization_id = ${ctx.orgId} AND id = ${id} ${lock ? sql`FOR UPDATE` : sql``}`,
          ),
        )
      : [];
    if (!row) throw missing();
    return componentOf(row);
  };
  const find = (ctx: OrgContext, id: string) => withOrg(ctx, (tx) => rowOf(tx, ctx, id));
  const placeRows = async (ctx: OrgContext, only = sql`true`): Promise<ComponentPlace[]> =>
    withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM ui_component_places
          WHERE organization_id = ${ctx.orgId} AND ${only} ORDER BY id`),
      ).map(placeOf),
    );
  const placesOf = (ctx: OrgContext, id: string) => placeRows(ctx, sql`component_id = ${id}`);

  /** Places and custom buttons by component. */
  async function uses(ctx: OrgContext): Promise<ReadonlyMap<string, ComponentUse[]>> {
    const found = new Map<string, ComponentUse[]>();
    const add = (id: string, use: ComponentUse) => found.set(id, [...(found.get(id) ?? []), use]);
    for (const { componentId, kind, title } of await placeRows(ctx))
      add(componentId, { kind, title });
    const buttons = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT component_id, name FROM custom_buttons
          WHERE organization_id = ${ctx.orgId} AND component_id IS NOT NULL ORDER BY id`),
      ),
    );
    for (const row of buttons)
      add(String(row.component_id), { kind: "button", title: String(row.name) });
    const tabs = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT component_id, name FROM web_tabs
        WHERE organization_id = ${ctx.orgId} AND component_id IS NOT NULL ORDER BY name_key`),
      ),
    );
    for (const row of tabs)
      add(String(row.component_id), { kind: "web_tab", title: String(row.name) });
    return found;
  }

  const named = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (pgCode(error) !== "23505") throw error;
      let current: unknown = error;
      let api = false;
      for (let depth = 0; depth < 4 && current; depth++) {
        if ((current as { constraint?: unknown }).constraint === "ui_components_api_name")
          api = true;
        current = (current as { cause?: unknown }).cause;
      }
      throw new ValidationError(
        api
          ? { apiName: [errorText("componentApiName", "Another component has this API name.")] }
          : { name: [errorText("componentName", "Another component already has this name.")] },
      );
    }
  };

  function definitionFrom(raw: unknown): ComponentDefinition {
    if (JSON.stringify(raw ?? null).length > UI_COMPONENT_LIMITS.bytes)
      throw new ValidationError({
        definition: [errorText("componentLarge", "This component is too large to save.")],
      });
    return parse(componentDefinitionSchema, raw) as ComponentDefinition;
  }
  /** Writes when nobody else did meanwhile. `set` never holds text of a person as SQL. */
  async function write(
    ctx: OrgContext,
    id: string,
    revision: number,
    input: DraftInput,
    set: ReturnType<typeof sql>,
    after?: (tx: Transaction, saved: UiComponent) => Promise<void>,
  ): Promise<UiComponent> {
    const head = parse(componentHeadSchema, input);
    return named(() =>
      withOrg(ctx, async (tx) => {
        const [row] = isUuid(id)
          ? rowsOf(
              await tx.execute(sql`UPDATE ui_components SET ${set}, name = ${head.name},
                  name_key = ${foldCase(head.name)}, description = ${head.description},
                  revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
                WHERE organization_id = ${ctx.orgId} AND id = ${id} AND revision = ${revision}
                RETURNING *`),
            )
          : [];
        if (!row) {
          await rowOf(tx, ctx, id);
          throw changed();
        }
        const saved = componentOf(row);
        await after?.(tx, saved);
        return saved;
      }),
    );
  }

  const rights = async (ctx: OrgContext) => {
    const access = await getAccessSnapshot(ctx);
    const admin = access.profileKind === "administrator";
    return {
      admin,
      access,
      opens: ({ profileIds }: { profileIds: readonly string[] }) =>
        admin || profileIds.includes(access.profileId),
    };
  };
  /** The place as this person may open it; for everybody else there is none. */
  async function openPlace(ctx: OrgContext, id: string): Promise<ComponentPlace> {
    const [place] = isUuid(id) ? await placeRows(ctx, sql`id = ${id}`) : [];
    const { opens, access } = await rights(ctx);
    if (!place || !opens(place)) throw placeMissing();
    if (place.kind === "record" && !can(access, catalogueNameOf(place.target), "view"))
      throw placeMissing();
    return place;
  }
  async function publishedOf(ctx: OrgContext, id: string) {
    const component = await find(ctx, id);
    if (!component.published) throw placeMissing();
    return { name: component.name, definition: component.published };
  }
  const checkArguments = async (
    ctx: OrgContext,
    variables: readonly ComponentVariable[],
    place: ComponentPlaceInput,
  ) => {
    const [without] = missingArguments(variables, place.arguments);
    if (without)
      throw new ValidationError({
        arguments: [
          errorText("componentArgument", `"${without.label}" needs a value.`, {
            name: without.label,
          }),
        ],
      });
    const used = Object.values(place.arguments).flatMap((value) =>
      value.kind === "field" ? [value.field] : [],
    );
    const known = place.kind === "record" ? await deps.fields(ctx, place.target) : new Set();
    const names = used.filter((field) => !known.has(field)).join(", ");
    if (names)
      throw new ValidationError({
        arguments: [errorText("addressField", `Unknown field: ${names}`, { names })],
      });
  };

  return {
    async list(ctx: OrgContext): Promise<ComponentRow[]> {
      await manage(ctx);
      const [rows, used] = await Promise.all([
        withOrg(ctx, async (tx) =>
          rowsOf(
            await tx.execute(sql`SELECT id, name, api_name, description, version, revision,
                created_by, created_at, updated_by, updated_at,
                draft IS NOT NULL AS draft, published IS NOT NULL AS published
              FROM ui_components WHERE organization_id = ${ctx.orgId} ORDER BY id`),
          ),
        ),
        uses(ctx),
      ]);
      return rows.map((row) => ({
        ...componentOf(row),
        draft: row.draft === true,
        published: row.published === true,
        uses: used.get(String(row.id)) ?? [],
      }));
    },
    async get(ctx: OrgContext, id: string): Promise<UiComponent> {
      await manage(ctx);
      return find(ctx, id);
    },
    async create(ctx: OrgContext, raw: unknown, start: unknown): Promise<UiComponent> {
      await manage(ctx);
      const input = parse(createComponentSchema, raw);
      const definition = start === null ? emptyComponent() : definitionFrom(start);
      return named(() =>
        withOrg(ctx, async (tx) => {
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${`ui_components:${ctx.orgId}`}, 0))`,
          );
          const [row] = rowsOf(
            await tx.execute(sql`INSERT INTO ui_components (organization_id, name, name_key,
                api_name, description, draft, created_by, updated_by)
              SELECT ${ctx.orgId}, ${input.name}, ${foldCase(input.name)}, ${input.apiName},
                ${input.description}, ${JSON.stringify(definition)}::jsonb,
                ${ctx.userId}, ${ctx.userId}
              WHERE (SELECT count(*) FROM ui_components WHERE organization_id = ${ctx.orgId})
                < ${UI_COMPONENT_LIMITS.components}
              RETURNING *`),
          );
          if (!row)
            throw new ConflictError(
              errorText(
                "componentLimit",
                `You can have at most ${UI_COMPONENT_LIMITS.components} components.`,
                { max: UI_COMPONENT_LIMITS.components },
              ),
            );
          return componentOf(row);
        }),
      );
    },
    /** `revision` is the one the builder was opened with. */
    async saveDraft(ctx: OrgContext, id: string, revision: number, input: DraftInput) {
      await manage(ctx);
      const definition = definitionFrom(input.definition);
      return write(ctx, id, revision, input, sql`draft = ${JSON.stringify(definition)}::jsonb`);
    },
    async publish(
      ctx: OrgContext,
      id: string,
      revision: number,
      input: DraftInput,
      rawNote: string,
    ): Promise<UiComponent> {
      await manage(ctx);
      const definition = definitionFrom(input.definition);
      const problems = componentProblems(definition);
      if (problems.length) throw new ValidationError({ definition: problems.map(problemText) });
      for (const { query } of definition.queries) await deps.storedQuery(ctx, query);
      const note = String(rawNote ?? "")
        .trim()
        .slice(0, UI_COMPONENT_LIMITS.note);
      // A variable that became mandatory would open every place without its value.
      const places = isUuid(id) ? await placesOf(ctx, id) : [];
      const broken = places.find(
        (place) => missingArguments(definition.variables, place.arguments).length,
      );
      if (broken) throw missingPlaceArgument(broken.title);
      const json = JSON.stringify(definition);
      return write(
        ctx,
        id,
        revision,
        input,
        sql`published = ${json}::jsonb, draft = NULL, version = version + 1`,
        async (tx, saved) => {
          const tabs = rowsOf(
            await tx.execute(sql`SELECT name, component_arguments FROM web_tabs
            WHERE organization_id = ${ctx.orgId} AND component_id = ${id}`),
          );
          const missingTab = tabs.find(
            (tab) =>
              missingArguments(definition.variables, tab.component_arguments as ComponentArguments)
                .length,
          );
          if (missingTab) throw missingPlaceArgument(String(missingTab.name));
          await tx.execute(sql`INSERT INTO ui_component_versions
              (organization_id, component_id, version, note, definition, published_by)
            VALUES (${ctx.orgId}, ${id}, ${saved.version}, ${note}, ${json}::jsonb, ${ctx.userId})`);
          await tx.execute(sql`DELETE FROM ui_component_versions
            WHERE organization_id = ${ctx.orgId} AND component_id = ${id}
              AND version <= ${saved.version - UI_COMPONENT_LIMITS.versions}`);
        },
      );
    },
    async versions(ctx: OrgContext, id: string): Promise<ComponentVersion[]> {
      await manage(ctx);
      await find(ctx, id);
      return withOrg(ctx, async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT version, note, published_by, published_at
            FROM ui_component_versions
            WHERE organization_id = ${ctx.orgId} AND component_id = ${id} ORDER BY version DESC`),
        ).map((row) => ({
          version: Number(row.version),
          note: String(row.note),
          publishedBy: String(row.published_by),
          publishedAt: iso(row.published_at),
        })),
      );
    },
    async version(ctx: OrgContext, id: string, version: number): Promise<ComponentDefinition> {
      await manage(ctx);
      const [row] = isUuid(id)
        ? await withOrg(ctx, async (tx) =>
            rowsOf(
              await tx.execute(sql`SELECT definition FROM ui_component_versions
                WHERE organization_id = ${ctx.orgId} AND component_id = ${id}
                  AND version = ${Math.trunc(Number(version)) || 0}`),
            ),
          )
        : [];
      if (!row) throw missing();
      return row.definition as ComponentDefinition;
    },
    async remove(ctx: OrgContext, id: string): Promise<UiComponent> {
      await manage(ctx);
      return withOrg(ctx, async (tx) => {
        const component = await rowOf(tx, ctx, id, true);
        const used = (await uses(ctx)).get(id);
        if (used) {
          const names = [...new Set(used.map(({ title }) => title))].slice(0, 5).join(", ");
          throw new ConflictError(
            errorText(
              "componentUsed",
              `This component is in use: ${names}. Take it out there first.`,
              { names },
            ),
          );
        }
        await tx.execute(
          sql`DELETE FROM ui_components WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
        );
        return component;
      });
    },

    async places(ctx: OrgContext, id: string): Promise<ComponentPlace[]> {
      await manage(ctx);
      return placesOf(ctx, id);
    },
    async place(ctx: OrgContext, id: string, raw: unknown): Promise<UiComponent> {
      await manage(ctx);
      const input = parse(componentPlaceSchema, raw);
      const component = await find(ctx, id);
      if (!component.published)
        throw new ConflictError(
          errorText("componentUnpublished", "Publish the component before you place it."),
        );
      await checkArguments(ctx, component.published.variables, input);
      if (input.kind === "tab") {
        const wanted = foldCase(input.title);
        const taken = [
          ...(await deps.menuNames(ctx)),
          ...(await placeRows(ctx, sql`kind = 'tab'`)).map((place) => place.title),
        ];
        if (taken.some((name) => foldCase(name) === wanted))
          throw new ValidationError({
            title: [
              errorText("webTabNameReserved", "The menu already has an entry with this name."),
            ],
          });
      }
      const known = new Set(
        (await profileChoices(ctx)).filter((p) => p.kind !== "administrator").map((p) => p.id),
      );
      const profileIds = [...new Set(input.profileIds)].filter((profile) => known.has(profile));
      await withOrg(ctx, async (tx) => {
        const [row] = rowsOf(
          await tx.execute(sql`INSERT INTO ui_component_places (organization_id, component_id,
              kind, target, title, arguments, profile_ids, created_by)
            SELECT ${ctx.orgId}, ${id}, ${input.kind}, ${input.target}, ${input.title},
              ${JSON.stringify(input.arguments)}::jsonb, ${JSON.stringify(profileIds)}::jsonb,
              ${ctx.userId}
            WHERE (SELECT count(*) FROM ui_component_places
              WHERE organization_id = ${ctx.orgId} AND component_id = ${id})
              < ${UI_COMPONENT_LIMITS.places}
            RETURNING id`),
        );
        if (!row)
          throw new ConflictError(
            errorText(
              "componentPlaces",
              `A component opens from at most ${UI_COMPONENT_LIMITS.places} places.`,
              { max: UI_COMPONENT_LIMITS.places },
            ),
          );
      });
      return component;
    },
    async removePlace(ctx: OrgContext, id: string, placeId: string): Promise<UiComponent> {
      await manage(ctx);
      const component = await find(ctx, id);
      if (isUuid(placeId))
        await withOrg(ctx, (tx) =>
          tx.execute(sql`DELETE FROM ui_component_places WHERE organization_id = ${ctx.orgId}
            AND component_id = ${id} AND id = ${placeId}`),
        );
      return component;
    },

    /** Published components and their variables, for whoever sets up a button. */
    async choices(
      ctx: OrgContext,
    ): Promise<{ id: string; name: string; variables: readonly ComponentVariable[] }[]> {
      return withOrg(ctx, async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT id, name, published->'variables' AS variables
            FROM ui_components
            WHERE organization_id = ${ctx.orgId} AND published IS NOT NULL ORDER BY name_key`),
        ).map((row) => ({
          id: String(row.id),
          name: String(row.name),
          variables: row.variables as ComponentVariable[],
        })),
      );
    },
    /** What this person finds on the records of a module. */
    async onRecords(ctx: OrgContext, module: string): Promise<{ id: string; title: string }[]> {
      const { opens, access } = await rights(ctx);
      if (!can(access, catalogueNameOf(module), "view")) return [];
      return (await placeRows(ctx, sql`kind = 'record' AND target = ${module}`))
        .filter(opens)
        .map(({ id, title }) => ({ id, title }));
    },
    /** What this person finds in the menu. */
    async tabs(ctx: OrgContext): Promise<{ id: string; name: string; folder: WebTabFolder }[]> {
      const { opens } = await rights(ctx);
      return (await placeRows(ctx, sql`kind = 'tab'`))
        .filter(opens)
        .map(({ id, title, target }) => ({ id, name: title, folder: target as WebTabFolder }));
    },
    async openPlace(
      ctx: OrgContext,
      id: string,
      recordId: string | null,
    ): Promise<OpenedComponent> {
      const place = await openPlace(ctx, id);
      const { definition } = await publishedOf(ctx, place.componentId);
      const entries = Object.entries(place.arguments);
      const used = entries.flatMap(([, value]) => (value.kind === "field" ? [value.field] : []));
      if (place.kind === "record" && !recordId) throw placeMissing();
      // Also without fields: whoever sees a component on a record may open the record.
      const [row] =
        place.kind === "record" && recordId
          ? await deps.values(ctx, place.target, { recordIds: [recordId] }, new Set(used))
          : [];
      const texts = Object.fromEntries(
        entries.map(([name, value]) => [
          name,
          value.kind === "text" ? value.text : (row?.get(value.field) ?? ""),
        ]),
      );
      return {
        name: place.title,
        definition,
        arguments: argumentValues(definition.variables, texts),
      };
    },
    async openWebTab(ctx: OrgContext, id: string): Promise<OpenedComponent> {
      const tab = await deps.webTab?.(ctx, id);
      if (!tab?.componentId) throw placeMissing();
      const { definition } = await publishedOf(ctx, tab.componentId);
      const texts = Object.fromEntries(
        Object.entries(tab.componentArguments ?? {}).flatMap(([name, value]) =>
          value.kind === "text" ? [[name, value.text]] : [],
        ),
      );
      return { name: tab.name, definition, arguments: argumentValues(definition.variables, texts) };
    },
    /** A component for a button that was checked by the service of the buttons. */
    async openForButton(
      ctx: OrgContext,
      componentId: string,
      texts: Readonly<Record<string, string>>,
    ): Promise<OpenedComponent> {
      const { name, definition } = await publishedOf(ctx, componentId);
      return { name, definition, arguments: argumentValues(definition.variables, texts) };
    },
    /**
     * The stored query behind a query of an opened component. The way in is checked each time, and
     * only queries the published component has can be asked for. A trial names the stored one.
     */
    async queryBehind(ctx: OrgContext, from: OpenedFrom, name: string): Promise<string> {
      if (from.kind === "trial") {
        await manage(ctx);
        return name;
      }
      const componentId =
        from.kind === "place"
          ? (await openPlace(ctx, from.id)).componentId
          : from.kind === "web_tab"
            ? (await deps.webTab?.(ctx, from.id))?.componentId
            : await deps.buttonComponent(ctx, from.module, from.id);
      if (!componentId) throw placeMissing();
      const { definition } = await publishedOf(ctx, componentId);
      const query = definition.queries.find((item) => item.name === name);
      if (!query) throw placeMissing();
      return query.query;
    },
  };
}
export type UiComponents = ReturnType<typeof createUiComponents>;
