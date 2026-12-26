import { sql } from "drizzle-orm";
import { getAccessSnapshot } from "../access/context";
import { profileChoices } from "../access/made-modules";
import { iso, isUuid, pgCode, type Row, rowsOf } from "../approvals/shared";
import { parse } from "../automation/validate";
import { ConflictError, errorText, NotFoundError, ValidationError } from "../errors";
import { type OrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { foldCase } from "../text";
import { type ComponentVariable, missingArguments } from "../ui-components/model";
import {
  filledAddress,
  WEB_TAB_LIMITS,
  type WebTab,
  type WebTabInput,
  type WebTabLink,
  type WebTabValues,
  webTabInputSchema,
} from "./model";

export { type Framing, framingOf, type SiteReader, siteFraming } from "./framing";
export * from "./model";

export interface WebTabDependencies {
  /** Throws unless the caller may customize modules. */
  assertManager(ctx: OrgContext): Promise<void>;
  /** Names the menu already uses, in every language. */
  reservedNames(ctx: OrgContext): Promise<readonly string[]>;
  /** Our own address: its pages are not shown inside themselves. */
  origin(): string;
  /** Throws unless the widget can stand in a web tab. */
  widget(ctx: OrgContext, id: string): Promise<void>;
}

const missing = () => new NotFoundError(errorText("webTabNotFound", "Web tab not found."));
const project = (row: Row): WebTab => ({
  id: String(row.id),
  name: String(row.name),
  url: String(row.url ?? ""),
  widgetId: row.widget_id === null ? null : String(row.widget_id),
  ...(row.component_id
    ? {
        componentId: String(row.component_id),
        componentArguments: row.component_arguments as WebTab["componentArguments"],
      }
    : {}),
  parameters: row.parameters as WebTab["parameters"],
  profileIds: row.profile_ids as string[],
  folder: row.folder as WebTab["folder"],
  revision: Number(row.revision),
  createdBy: String(row.created_by),
  createdAt: iso(row.created_at),
  updatedBy: String(row.updated_by),
  updatedAt: iso(row.updated_at),
});

/** Web tabs of an organization: setup for its managers, opening for the chosen profiles. */
export function createWebTabs(deps: WebTabDependencies) {
  const read = (ctx: OrgContext) =>
    withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(
          sql`SELECT * FROM web_tabs WHERE organization_id = ${ctx.orgId} ORDER BY id`,
        ),
      ).map(project),
    );
  const find = async (ctx: OrgContext, id: string): Promise<WebTab> => {
    if (!isUuid(id)) throw missing();
    const [row] = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(
          sql`SELECT * FROM web_tabs WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
        ),
      ),
    );
    if (!row) throw missing();
    return project(row);
  };
  const opens = async (ctx: OrgContext) => {
    const { profileId, profileKind } = await getAccessSnapshot(ctx);
    return (tab: WebTab) => profileKind === "administrator" || tab.profileIds.includes(profileId);
  };

  async function checked(ctx: OrgContext, raw: unknown): Promise<WebTabInput> {
    await deps.assertManager(ctx);
    const input = parse(webTabInputSchema, raw);
    const wanted = foldCase(input.name);
    if ((await deps.reservedNames(ctx)).some((name) => foldCase(name) === wanted))
      throw new ValidationError({
        name: [errorText("webTabNameReserved", "The menu already has an entry with this name.")],
      });
    if (input.widgetId) await deps.widget(ctx, input.widgetId);
    else if (!input.componentId && new URL(input.url).origin === deps.origin())
      throw new ValidationError({
        url: [errorText("webTabOwnAddress", "A page of this CRM cannot be shown in a web tab.")],
      });
    const names = input.parameters.map(({ name }) => name);
    if (new Set(names).size !== names.length)
      throw new ValidationError({
        parameters: [
          errorText("webTabParameterRepeated", "Each parameter name can be used only once."),
        ],
      });
    const profiles = await profileChoices(ctx);
    // A profile deleted since the page was opened is left out instead of blocking the save.
    const known = new Set(profiles.filter((p) => p.kind !== "administrator").map(({ id }) => id));
    return { ...input, profileIds: [...new Set(input.profileIds)].filter((id) => known.has(id)) };
  }
  const checkComponent = async (tx: Transaction, ctx: OrgContext, input: WebTabInput) => {
    if (!input.componentId) return;
    const [row] = rowsOf(
      await tx.execute(sql`SELECT published->'variables' AS variables
      FROM ui_components WHERE organization_id = ${ctx.orgId} AND id = ${input.componentId}
      AND published IS NOT NULL FOR SHARE`),
    );
    if (!row)
      throw new ValidationError({
        componentId: [
          errorText(
            "webTabComponentUnavailable",
            "This component is unpublished or has been deleted.",
          ),
        ],
      });
    const variables = row.variables as ComponentVariable[];
    const [missing] = missingArguments(variables, input.componentArguments ?? {});
    if (missing)
      throw new ValidationError({
        componentArguments: [
          errorText("componentArgument", '"{name}" needs a value.', { name: missing.label }),
        ],
      });
    if (
      Object.keys(input.componentArguments ?? {}).some(
        (name) => !variables.some((variable) => variable.name === name),
      )
    )
      throw new ValidationError({
        componentArguments: [
          errorText("webTabComponentArguments", "Check the component arguments."),
        ],
      });
  };
  const named = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (pgCode(error) !== "23505") throw error;
      throw new ValidationError({
        name: [errorText("webTabNameTaken", "Another web tab already has this name.")],
      });
    }
  };

  return {
    async list(ctx: OrgContext): Promise<WebTab[]> {
      await deps.assertManager(ctx);
      return read(ctx);
    },
    async get(ctx: OrgContext, id: string): Promise<WebTab> {
      await deps.assertManager(ctx);
      return find(ctx, id);
    },
    async create(ctx: OrgContext, raw: unknown): Promise<WebTab> {
      const input = await checked(ctx, raw);
      return named(() =>
        withOrg(ctx, async (tx) => {
          await checkComponent(tx, ctx, input);
          // Two people at once must not make a 26th tab.
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${`web_tabs:${ctx.orgId}`}, 0))`,
          );
          const [row] = rowsOf(
            await tx.execute(sql`INSERT INTO web_tabs (organization_id, name, name_key, url, widget_id,
                component_id, component_arguments, parameters, profile_ids, folder, created_by, updated_by)
              SELECT ${ctx.orgId}, ${input.name}, ${foldCase(input.name)}, ${input.url || null}, ${input.widgetId},
                ${input.componentId ?? null}, ${JSON.stringify(input.componentArguments ?? {})}::jsonb,
                ${JSON.stringify(input.parameters)}::jsonb,
                ${JSON.stringify(input.profileIds)}::jsonb, ${input.folder},
                ${ctx.userId}, ${ctx.userId}
              WHERE (SELECT count(*) FROM web_tabs WHERE organization_id = ${ctx.orgId})
                < ${WEB_TAB_LIMITS.tabs}
              RETURNING *`),
          );
          if (!row)
            throw new ConflictError(
              errorText("webTabLimit", "You can have at most {max} web tabs.", {
                max: WEB_TAB_LIMITS.tabs,
              }),
            );
          return project(row);
        }),
      );
    },
    /** `revision` is the one the person saw: a change made meanwhile is not overwritten. */
    async update(ctx: OrgContext, id: string, revision: number, raw: unknown): Promise<WebTab> {
      const input = await checked(ctx, raw);
      await find(ctx, id);
      const [row] = await named(() =>
        withOrg(ctx, async (tx) => {
          await checkComponent(tx, ctx, input);
          return rowsOf(
            await tx.execute(sql`UPDATE web_tabs SET name = ${input.name},
                name_key = ${foldCase(input.name)}, url = ${input.url || null},
                widget_id = ${input.widgetId}, component_id = ${input.componentId ?? null},
                component_arguments = ${JSON.stringify(input.componentArguments ?? {})}::jsonb,
                parameters = ${JSON.stringify(input.parameters)}::jsonb,
                profile_ids = ${JSON.stringify(input.profileIds)}::jsonb, folder = ${input.folder},
                revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
              WHERE organization_id = ${ctx.orgId} AND id = ${id} AND revision = ${revision}
              RETURNING *`),
          );
        }),
      );
      if (!row)
        throw new ConflictError(
          errorText("webTabChanged", "Somebody else changed this web tab. Open it again."),
        );
      return project(row);
    },
    /** For clients that see no buttons: a tab that a button still opens is not to go unnoticed. */
    async assertUnused(ctx: OrgContext, id: string): Promise<void> {
      await deps.assertManager(ctx);
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(sql`SELECT 1 FROM custom_buttons
          WHERE organization_id = ${ctx.orgId} AND web_tab_id = ${id} LIMIT 1`),
      );
      if (rows.length)
        throw new ConflictError(errorText("webTabUsed", "Remove this tab from its buttons first."));
    },
    async remove(ctx: OrgContext, id: string): Promise<WebTab> {
      await deps.assertManager(ctx);
      const tab = await find(ctx, id);
      await withOrg(ctx, (tx) =>
        tx.execute(sql`DELETE FROM web_tabs WHERE organization_id = ${ctx.orgId} AND id = ${id}`),
      );
      return tab;
    },
    /** The tabs in this person's menu. */
    async links(ctx: OrgContext): Promise<WebTabLink[]> {
      const may = await opens(ctx);
      return (await read(ctx)).filter(may).map(({ id, name, folder }) => ({ id, name, folder }));
    },
    /** One tab as this person opens it; it does not exist for somebody without its profile. */
    async open(
      ctx: OrgContext,
      id: string,
    ): Promise<Pick<WebTab, "name" | "url" | "widgetId" | "componentId" | "componentArguments">> {
      const tab = await find(ctx, id);
      if (!(await opens(ctx))(tab)) throw missing();
      const url = tab.parameters.length ? filledAddress(tab, await ownValues(ctx)) : tab.url;
      return {
        name: tab.name,
        url,
        widgetId: tab.widgetId,
        ...(tab.componentId && {
          componentId: tab.componentId,
          componentArguments: tab.componentArguments,
        }),
      };
    },
    /** The address as saved, without anybody's values, to ask the site about frames. */
    async bareAddress(ctx: OrgContext, id: string): Promise<string> {
      const tab = await find(ctx, id);
      if (!(await opens(ctx))(tab) || !tab.url) throw missing();
      return tab.url;
    },
    ownValues,
  };
}
export type WebTabs = ReturnType<typeof createWebTabs>;

/** What the signed-in person may put into an address: facts about themselves only. */
async function ownValues(ctx: OrgContext): Promise<WebTabValues> {
  const [row] = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT u.name, u.email, r.name AS role, p.name AS profile, o.time_zone
        FROM users u
        JOIN organizations o ON o.id = ${ctx.orgId}
        LEFT JOIN member_access a ON a.organization_id = o.id AND a.user_id = u.id
        LEFT JOIN access_roles r ON r.organization_id = o.id AND r.id = a.role_id
        LEFT JOIN access_profiles p ON p.organization_id = o.id AND p.id = a.profile_id
        WHERE u.id = ${ctx.userId}`),
    ),
  );
  const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));
  const zone = text(row?.time_zone);
  return {
    "user.id": ctx.userId,
    "user.name": text(row?.name),
    "user.email": text(row?.email),
    "user.role": text(row?.role),
    "user.profile": text(row?.profile),
    "user.timeZone": ctx.timeZone ?? zone,
    "organization.id": ctx.orgId,
    "organization.name": ctx.orgName,
    "organization.timeZone": zone,
  };
}
