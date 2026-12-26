import { sql } from "drizzle-orm";
import { getAccessSnapshot } from "../access/context";
import { iso, isUuid, pgCode, type Row, rowsOf } from "../approvals/shared";
import { audienceChoices, isInAudience, knownSubjects } from "../audience";
import { parse } from "../automation/validate";
import { type CanvasDefinition, walkParts } from "../canvas/model";
import { ConflictError, errorText, NotFoundError, ValidationError } from "../errors";
import { sanitizeNoteHtml } from "../records/note-html";
import { type OrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { foldCase } from "../text";
import { homeAudienceSchema, isInHomeAudience } from "./audience";
import {
  CLASSIC_COMPONENTS,
  HOME_ACTIVITIES,
  HOME_INTRODUCTION,
  HOME_LIMITS,
  type HomeComponent,
  type HomePage,
  type HomePageInput,
  homeActivitiesSchema,
  homeComponentsSchema,
  homeListSchema,
  homePageInputSchema,
  MANAGER_COMPONENTS,
  OWN_COMPONENTS,
  type PersonalHome,
  READY_HOME_PAGES,
} from "./model";

export * from "./model";

export interface HomePageDependencies {
  /** Throws unless the caller may build home pages for others (`admin.customizeHome`). */
  assertManager(ctx: OrgContext): Promise<void>;
}

const missing = () => new NotFoundError(errorText("homePageNotFound", "Home page not found."));
const stale = () =>
  new ConflictError(
    errorText("homePageChanged", "Somebody else changed this page. Open it again."),
  );

/** Two pages may use the same id for a component. */
const listKey = (pageId: string, componentId: string) => `${pageId}:${componentId}`;
/** Of rich text only the allowed markup is kept. */
const cleaned = (components: readonly HomeComponent[]): HomeComponent[] =>
  components.map((item) =>
    item.kind === "text" ? { ...item, html: sanitizeNoteHtml(item.html) } : item,
  );

const project = (row: Row): HomePage => ({
  id: row.kind === "manager" ? "manager" : String(row.id),
  name: String(row.name),
  description: String(row.description),
  components: row.components as HomeComponent[],
  subjects: row.subjects as HomePage["subjects"],
  enabled: Boolean(row.enabled),
  revision: Number(row.revision),
  createdBy: String(row.created_by),
  createdAt: iso(row.created_at),
  updatedBy: String(row.updated_by),
  updatedAt: iso(row.updated_at),
});
const MANAGER: HomePage = {
  id: "manager",
  name: "manager",
  description: "",
  components: [...MANAGER_COMPONENTS],
  subjects: [],
  enabled: true,
  revision: 0,
  createdBy: null,
  createdAt: null,
  updatedBy: null,
  updatedAt: null,
};
/** Of the stored row of the manager's page; no name a person types folds to this. */
const MANAGER_KEY = "\u0001manager";

/** Home pages of an organization, and which of them each person sees. */
export function createHomePages(deps: HomePageDependencies) {
  const readPages = async (tx: Transaction, ctx: OrgContext): Promise<HomePage[]> => {
    const pages = rowsOf(
      await tx.execute(
        sql`SELECT * FROM home_pages WHERE organization_id = ${ctx.orgId} ORDER BY id`,
      ),
    ).map(project);
    const manager = pages.find(({ id }) => id === "manager") ?? MANAGER;
    return [manager, ...pages.filter(({ id }) => id !== "manager")];
  };
  const find = async (ctx: OrgContext, id: string): Promise<HomePage> => {
    const page = (await withOrg(ctx, (tx) => readPages(tx, ctx))).find((item) => item.id === id);
    if (!page) throw missing();
    return page;
  };
  /** Changes of one organization's pages wait for each other: the limits hold for two at once. */
  const inTurn = <T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> =>
    withOrg(ctx, async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`home_pages:${ctx.orgId}`}, 0))`,
      );
      return work(tx);
    });

  function assertRoom(
    pages: readonly HomePage[],
    { subjects }: HomePageInput,
    names: ReadonlyMap<string, string>,
    id?: string,
  ) {
    const others = pages.filter((page) => page.id !== id);
    const full = subjects.flatMap((subject) => {
      const max =
        subject.kind === "role"
          ? HOME_LIMITS.perRole
          : subject.kind === "profile"
            ? HOME_LIMITS.perProfile
            : Infinity;
      const used = others.filter((page) =>
        page.subjects.some(({ kind, id: other }) => kind === subject.kind && other === subject.id),
      );
      return used.length >= max ? [names.get(`${subject.kind} ${subject.id}`) ?? subject.id] : [];
    });
    if (full.length)
      throw new ValidationError({
        subjects: [
          errorText("homePageFull", "{names} already has {max} home pages.", {
            names: full.join(", "),
            max: HOME_LIMITS.perRole,
          }),
        ],
      });
  }

  async function checked(ctx: OrgContext, raw: unknown) {
    const input = parse(homePageInputSchema, raw);
    const choices = await audienceChoices(ctx);
    const subjects = knownSubjects(choices, input.subjects);
    if (!subjects.length)
      throw new ValidationError({
        subjects: [errorText("homePageShare", "Choose at least one person or group of people.")],
      });
    const names = new Map(
      Object.entries(choices).flatMap(([kind, list]) =>
        list.map(({ id, name }) => [`${kind} ${id}`, name] as const),
      ),
    );
    return { input: { ...input, components: cleaned(input.components), subjects }, names };
  }
  const named = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (pgCode(error) !== "23505") throw error;
      throw new ValidationError({
        name: [errorText("homePageNameTaken", "Another home page already has this name.")],
      });
    }
  };
  /** The manager's page gets its row with its first change. */
  const storeManager = async (
    tx: Transaction,
    ctx: OrgContext,
    page: Pick<HomePage, "components" | "enabled">,
  ): Promise<HomePage> => {
    const [row] = rowsOf(
      await tx.execute(sql`INSERT INTO home_pages (organization_id, kind, name, name_key,
          components, enabled, created_by, updated_by)
        VALUES (${ctx.orgId}, 'manager', 'manager', ${MANAGER_KEY},
          ${JSON.stringify(page.components)}::jsonb, ${page.enabled}, ${ctx.userId}, ${ctx.userId})
        ON CONFLICT (organization_id, name_key) DO UPDATE SET
          components = excluded.components, enabled = excluded.enabled,
          revision = home_pages.revision + 1, updated_by = excluded.updated_by, updated_at = now()
        RETURNING *`),
    );
    return project(row as Row);
  };

  const personal = async (ctx: OrgContext) => {
    const [stored, snapshot] = await Promise.all([
      withOrg(ctx, (tx) =>
        tx.execute(sql`
          SELECT coalesce((SELECT jsonb_agg(page ORDER BY page.id) FROM (
            SELECT id, kind, name, subjects, enabled, components, NULL::jsonb AS canvas
            FROM home_pages WHERE organization_id = ${ctx.orgId}
            UNION ALL
            SELECT id, kind, name, home_subjects, enabled, '[]'::jsonb, definition
            FROM canvas_designs WHERE organization_id = ${ctx.orgId} AND kind = 'home' AND enabled
              AND jsonb_array_length(home_subjects) > 0
          ) page), '[]'::jsonb) AS pages,
          (SELECT to_jsonb(preferences) FROM home_page_users preferences
            WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}) AS preferences`),
      ),
      getAccessSnapshot(ctx),
    ]);
    const [saved] = rowsOf(stored);
    const pages = (saved?.pages as Row[] | undefined) ?? [];
    const row = saved?.preferences as Row | null | undefined;
    const given = pages.flatMap<{
      id: string;
      name: string;
      components: HomeComponent[];
      canvas?: CanvasDefinition;
    }>((page) => {
      if (page.kind === "manager" || page.enabled !== true) return [];
      if (page.kind === "home") {
        const subjects = homeAudienceSchema.safeParse(page.subjects);
        if (!subjects.success || !isInHomeAudience(snapshot, subjects.data)) return [];
        const canvas = page.canvas as CanvasDefinition;
        const hidden = new Set<string>();
        const components: HomeComponent[] = [];
        walkParts(canvas, (part, parent) => {
          if (("hidden" in part && part.hidden) || (parent && hidden.has(parent.id)))
            hidden.add(part.id);
          else if (part.type === "homeComponent")
            components.push({ ...part.component, id: part.id });
        });
        return [{ id: String(page.id), name: String(page.name), components, canvas }];
      }
      return isInAudience(snapshot, page.subjects as HomePage["subjects"])
        ? [
            {
              id: String(page.id),
              name: String(page.name),
              components: page.components as HomeComponent[],
              canvas: undefined,
            },
          ]
        : [];
    });
    const storedManager = pages.find((page) => page.kind === "manager");
    const manager =
      snapshot.managesRoles && (!storedManager || storedManager.enabled === true)
        ? {
            ...MANAGER,
            components:
              (storedManager?.components as HomeComponent[] | undefined) ?? MANAGER.components,
          }
        : undefined;
    return { given, manager, row };
  };

  return {
    async list(ctx: OrgContext): Promise<HomePage[]> {
      await deps.assertManager(ctx);
      return withOrg(ctx, (tx) => readPages(tx, ctx));
    },
    async get(ctx: OrgContext, id: string): Promise<HomePage> {
      await deps.assertManager(ctx);
      return find(ctx, id);
    },
    async create(ctx: OrgContext, raw: unknown): Promise<HomePage> {
      await deps.assertManager(ctx);
      const { input, names } = await checked(ctx, raw);
      return named(() =>
        inTurn(ctx, async (tx) => {
          assertRoom(await readPages(tx, ctx), input, names);
          const [row] = rowsOf(
            await tx.execute(sql`INSERT INTO home_pages (organization_id, name, name_key,
                description, components, subjects, created_by, updated_by)
              VALUES (${ctx.orgId}, ${input.name}, ${foldCase(input.name)}, ${input.description},
                ${JSON.stringify(input.components)}::jsonb,
                ${JSON.stringify(input.subjects)}::jsonb, ${ctx.userId}, ${ctx.userId})
              RETURNING *`),
          );
          return project(row as Row);
        }),
      );
    },
    /** `revision` is the one the person saw. Of the manager's page only the components change. */
    async update(ctx: OrgContext, id: string, revision: number, raw: unknown): Promise<HomePage> {
      await deps.assertManager(ctx);
      if (id === "manager") {
        const components = cleaned(
          parse(homeComponentsSchema, (raw as { components?: unknown } | null)?.components),
        );
        return inTurn(ctx, async (tx) => {
          const page = (await readPages(tx, ctx))[0] as HomePage;
          if (page.revision !== revision) throw stale();
          return storeManager(tx, ctx, { ...page, components });
        });
      }
      const { input, names } = await checked(ctx, raw);
      await find(ctx, id);
      return named(() =>
        inTurn(ctx, async (tx) => {
          assertRoom(await readPages(tx, ctx), input, names, id);
          const [row] = rowsOf(
            await tx.execute(sql`UPDATE home_pages SET name = ${input.name},
                name_key = ${foldCase(input.name)}, description = ${input.description},
                components = ${JSON.stringify(input.components)}::jsonb,
                subjects = ${JSON.stringify(input.subjects)}::jsonb,
                revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
              WHERE organization_id = ${ctx.orgId} AND id = ${id} AND kind = 'custom'
                AND revision = ${revision}
              RETURNING *`),
          );
          if (!row) throw stale();
          return project(row);
        }),
      );
    },
    async setEnabled(ctx: OrgContext, id: string, enabled: boolean): Promise<HomePage> {
      await deps.assertManager(ctx);
      return inTurn(ctx, async (tx) => {
        const page = (await readPages(tx, ctx)).find((item) => item.id === id);
        if (!page) throw missing();
        if (page.enabled === enabled) return page;
        if (id === "manager") return storeManager(tx, ctx, { ...page, enabled });
        const [row] = rowsOf(
          await tx.execute(sql`UPDATE home_pages SET enabled = ${enabled},
              revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
            WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING *`),
        );
        return project(row as Row);
      });
    },
    async remove(ctx: OrgContext, id: string): Promise<HomePage> {
      await deps.assertManager(ctx);
      const page = await find(ctx, id);
      if (id === "manager" || !isUuid(id)) throw missing();
      await withOrg(ctx, (tx) =>
        tx.execute(sql`DELETE FROM home_pages WHERE organization_id = ${ctx.orgId} AND id = ${id}`),
      );
      return page;
    },

    /**
     * The home page of the signed-in person: the one opened last while it is still theirs, else
     * the first one they were given, else the manager's page, else their own.
     */
    async personal(ctx: OrgContext): Promise<PersonalHome> {
      const { given, manager, row } = await personal(ctx);
      const own = (row?.components as HomeComponent[] | null | undefined) ?? [...OWN_COMPONENTS];
      const order = (row?.classic_order as string[] | null | undefined) ?? [];
      const place = ({ id }: HomeComponent) => (order.includes(id) ? order.indexOf(id) : 99);
      const classic = [...CLASSIC_COMPONENTS].sort((a, b) => place(a) - place(b));
      const activities = homeActivitiesSchema.safeParse(row?.activities ?? {});
      const lists = (row?.lists ?? {}) as Record<string, unknown>;
      const pages: (PersonalHome["current"] & { name: string | null })[] = [
        ...given,
        { id: "classic", name: null, components: classic },
        { id: "own", name: null, components: own },
        ...(manager ? [{ id: "manager", name: null, components: manager.components }] : []),
        ...(HOME_INTRODUCTION ? [{ id: "start", name: null, components: [] }] : []),
      ];
      const chosen = pages.find(({ id }) => id === row?.selected);
      const first = given[0]?.id ?? (manager ? "manager" : "own");
      const current = chosen ?? pages.find(({ id }) => id === first) ?? (pages[0] as never);
      return {
        pages: pages.map(({ id, name }) => ({ id, name })),
        current: {
          id: current.id,
          components: current.components,
          ...(current.canvas ? { canvas: current.canvas } : {}),
        },
        revision: Number(row?.revision ?? 0),
        activities: activities.success ? activities.data : HOME_ACTIVITIES,
        lists: Object.fromEntries(
          current.components.flatMap(({ id }) => {
            const list = homeListSchema.safeParse(lists[listKey(current.id, id)]);
            return list.success ? [[id, list.data] as const] : [];
          }),
        ),
      };
    },
    /** Remembers the page for the next visit. */
    async choose(ctx: OrgContext, id: string): Promise<void> {
      const { given, manager } = await personal(ctx);
      const known =
        given.some((page) => page.id === id) ||
        (id === "manager"
          ? Boolean(manager)
          : (id !== "start" || HOME_INTRODUCTION) && READY_HOME_PAGES.some((name) => name === id));
      if (!known) throw missing();
      await withOrg(ctx, (tx) =>
        tx.execute(sql`INSERT INTO home_page_users (organization_id, user_id, selected)
          VALUES (${ctx.orgId}, ${ctx.userId}, ${id})
          ON CONFLICT (organization_id, user_id) DO UPDATE SET selected = excluded.selected`),
      );
    },
    /** Adds a component to the end of the person's own page and opens that page from now on. */
    async addToOwn(ctx: OrgContext, component: HomeComponent): Promise<void> {
      const { row } = await personal(ctx);
      const components = (row?.components as HomeComponent[] | null | undefined) ?? OWN_COMPONENTS;
      await this.saveOwn(ctx, Number(row?.revision ?? 0), [...components, component]);
    },
    /** The order of the classic page for this person. */
    async orderClassic(ctx: OrgContext, ids: readonly string[]): Promise<void> {
      const known = new Set(CLASSIC_COMPONENTS.map(({ id }) => id));
      if (ids.length !== known.size || !ids.every((id) => known.delete(id))) throw stale();
      const order = `{${ids.join(",")}}`;
      await withOrg(ctx, (tx) =>
        tx.execute(sql`INSERT INTO home_page_users (organization_id, user_id, classic_order)
          VALUES (${ctx.orgId}, ${ctx.userId}, ${order}::text[])
          ON CONFLICT (organization_id, user_id)
          DO UPDATE SET classic_order = excluded.classic_order`),
      );
    },
    /** How the person left the list of their open activities. */
    async rememberActivities(ctx: OrgContext, raw: unknown): Promise<void> {
      const chosen = JSON.stringify(parse(homeActivitiesSchema, raw));
      await withOrg(ctx, (tx) =>
        tx.execute(sql`INSERT INTO home_page_users (organization_id, user_id, activities)
          VALUES (${ctx.orgId}, ${ctx.userId}, ${chosen}::jsonb)
          ON CONFLICT (organization_id, user_id) DO UPDATE SET activities = excluded.activities`),
      );
    },
    /** How the person set up one list of a page they have. */
    async rememberList(
      ctx: OrgContext,
      pageId: string,
      componentId: string,
      raw: unknown,
    ): Promise<void> {
      const list = parse(homeListSchema, raw);
      const { given, manager, row } = await personal(ctx);
      const pages: readonly { id: string; components: readonly HomeComponent[] }[] = [
        ...given,
        ...(manager ? [manager] : []),
        { id: "classic", components: CLASSIC_COMPONENTS },
        {
          id: "own",
          components: (row?.components as HomeComponent[] | null | undefined) ?? OWN_COMPONENTS,
        },
      ];
      // Lists of components that are gone go with this write, so the row stays small.
      const known = pages.flatMap((page) =>
        page.components
          .filter(({ kind }) => kind === "view")
          .map((component) => listKey(page.id, component.id)),
      );
      const key = listKey(pageId, componentId);
      if (!known.includes(key)) throw missing();
      const entry = JSON.stringify({ [key]: list });
      await withOrg(ctx, (tx) =>
        tx.execute(sql`INSERT INTO home_page_users (organization_id, user_id, lists)
          VALUES (${ctx.orgId}, ${ctx.userId}, ${entry}::jsonb)
          ON CONFLICT (organization_id, user_id) DO UPDATE SET lists = (
            SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
            FROM jsonb_each(coalesce(home_page_users.lists, '{}'::jsonb))
            WHERE key IN (SELECT jsonb_array_elements_text(${JSON.stringify(known)}::jsonb))
          ) || excluded.lists`),
      );
    },
    /** The components of the person's own page; null brings back the ones it began with. */
    async saveOwn(ctx: OrgContext, revision: number, raw: unknown): Promise<void> {
      const components = raw === null ? null : cleaned(parse(homeComponentsSchema, raw));
      const stored = components && JSON.stringify(components);
      const [row] = await withOrg(ctx, async (tx) =>
        rowsOf(
          await tx.execute(sql`INSERT INTO home_page_users
              (organization_id, user_id, selected, components)
            SELECT ${ctx.orgId}, ${ctx.userId}, 'own', ${stored}::jsonb
            WHERE ${revision}::int = 0 OR EXISTS (SELECT 1 FROM home_page_users
              WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId})
            ON CONFLICT (organization_id, user_id) DO UPDATE SET selected = 'own',
              components = excluded.components, revision = home_page_users.revision + 1
            WHERE home_page_users.revision = ${revision}
            RETURNING 1 AS done`),
        ),
      );
      if (!row) throw stale();
    },
  };
}
export type HomePages = ReturnType<typeof createHomePages>;
