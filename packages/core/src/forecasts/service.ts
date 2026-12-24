import { sql } from "drizzle-orm";
import { z } from "zod";
import { fieldAccess, getAccessSnapshot } from "../access";
import { can } from "../access/evaluate";
import { peopleTree } from "../access/hierarchy";
import { loadPeople, loadTerritories } from "../access/store";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  parseInput,
  ValidationError,
} from "../errors";
import {
  CALENDAR_FISCAL_YEAR,
  type FiscalYearSettings,
  fiscalSpan,
  fiscalSpanOf,
  periodsPerYear,
  zonedDay,
} from "../format";
import type { Criteria, FieldDefinition, RecordData } from "../records/contract";
import { criteriaRows } from "../records/criteria-pattern";
import { currencyDecimals, homeAmount } from "../records/currencies";
import { creditsOf, DEAL_TEAM_FIELD, type SplitKind, splitsIn } from "../records/deal-team";
import { percentOf } from "../records/decimal";
import { matches, validateCriteria } from "../records/fixture/query";
import { TERRITORY_FIELD, territoryFieldIn, territoryTree } from "../records/territories";
import { requireCurrentAdmin, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { compareText } from "../text";
import {
  addUp,
  type CategoryFigures,
  type ForecastCategory,
  type ForecastDeal,
  type ForecastEffect,
  type ForecastHierarchy,
  type ForecastInput,
  type ForecastMeasure,
  type ForecastModel,
  type ForecastSettings,
  type ForecastSettingsInput,
  type ForecastSplit,
  type ForecastState,
  type ForecastTarget,
  type ForecastUnit,
  isCustomCategory,
  MAX_ACTIVE_FORECASTS,
  MAX_TARGET,
  NO_EFFECT,
  OPEN_CATEGORIES,
  type OpenCategory,
  openCategories,
  ownerFigures,
  REVENUE_FIELDS,
  type RevenueField,
  STAGE_FORECAST,
  shownFigures,
  stageCategory,
  type TargetStatus,
  YEARS_AHEAD,
  YEARS_BACK,
} from "./model";
import {
  COMPANY_NODE,
  dealRow,
  FORMER_NODE,
  type ForecastNode,
  type ForecastPeople,
  type ForecastViewer,
  findNode,
  forecastNodes,
  forecastTree,
  groupNode,
  memberOf,
  userNode,
  visibleForecast,
} from "./tree";

const DEALS = "Deals";
/** Fields of a deal that a forecast needs besides those of its conditions. */
const DEAL_FIELDS = ["Deal_Name", "Owner", "Stage", "Closing_Date", "Currency", "Exchange_Rate"];
const EXPECTED = "Expected_Revenue";
const PROBABILITY = "Probability";
/** Digits of expected revenue, as deals round it. */
const EXPECTED_PLACES = 2;

/** Where the deals come from: all of them, whoever asks. */
export interface ForecastSource {
  fields(ctx: OrgContext): Promise<readonly FieldDefinition[]>;
  /** Deals that close from `from` to `to`, both days included. */
  deals(
    ctx: OrgContext,
    range: { from: string; to: string; fields: readonly string[] },
  ): Promise<readonly RecordData[]>;
  /** Those of the deals that the caller may open. */
  readable(ctx: OrgContext, ids: readonly string[]): Promise<ReadonlySet<string>>;
  /** Code of the home currency. */
  currency(ctx: OrgContext): Promise<string>;
  /** Writes forecast categories to the stages, the only place that keeps them. */
  setStageCategories(ctx: OrgContext, categories: Readonly<Record<string, string>>): Promise<void>;
}

/** The numbers and the hierarchy of a forecast at the moment its period was over. */
interface Snapshot {
  currency: string;
  categories: ForecastSettingsInput["categories"];
  people: ForecastPeople;
  figures: Record<string, CategoryFigures>;
}
interface Row {
  id: string;
  name: string;
  model: ForecastModel;
  hierarchy: ForecastHierarchy;
  split: ForecastSplit;
  measure: ForecastMeasure;
  revenueField: RevenueField | null;
  unit: ForecastUnit;
  year: number;
  number: number;
  from: string;
  to: string;
  criteria: Criteria | null;
  locked: boolean;
  archived: boolean;
  snapshot: Snapshot | null;
}
type Targets = Record<string, ForecastTarget>;

export interface Forecast extends Omit<Row, "snapshot" | "archived"> {
  state: ForecastState;
  currency: string;
  categories: ForecastSettingsInput["categories"];
  /** What the viewer may see of the hierarchy. */
  tree: ForecastNode;
}
export interface ForecastOverview {
  settings: ForecastSettings | null;
  forecasts: Forecast[];
  /** Whether managers instead of roles decide who is below whom. */
  byManager: boolean;
  /** Whether forecasts can be made by territory. */
  byTerritory: boolean;
  /** The deal splits that forecasts can be made of. */
  splits: readonly SplitKind[];
  /** Whether the viewer may make, change and delete forecasts. */
  manages: boolean;
  /** The hierarchy of today, as far as the viewer may see it. */
  hierarchy: ForecastNode;
  /** Code of the home currency of today. */
  currency: string;
  today: string;
  fiscalYear: FiscalYearSettings;
}
export interface ForecastDealPage {
  /** `closed`: the reader may not open the deal, so only its share and category are told. */
  deals: (ForecastDeal & { ownerName: string | null; closed?: true })[];
  count: number;
  value: number;
  /** Columns a profile hides are left empty and named here. */
  hidden: string[];
}

/** Every category, the custom ones as if they had a name. */
const EVERY_CATEGORY = { custom_1: "Custom 1", custom_2: "Custom 2" };
const stageNames = (stages: ForecastSettingsInput["stages"]) =>
  Object.fromEntries(
    Object.entries(stages).map(([stage, category]) => [stage, STAGE_FORECAST[category]]),
  );

const denied = () => new ForbiddenError(undefined, "permission_denied");
const missing = () => new NotFoundError();
const isUnique = (error: unknown) => {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
};
const nameTaken = () =>
  new ValidationError({
    name: [errorText("forecastName", "This period already has a forecast with this name.")],
  });
const noTerritories = () =>
  new ValidationError({
    hierarchy: [
      errorText("forecastTerritories", "Switch territory management on and add a territory first."),
    ],
  });
const changedMeanwhile = () =>
  new ConflictError(
    errorText("forecastEffect", "The forecasts have changed in the meantime. Check again."),
  );

const categoryName = z.string().trim().min(1).max(50);
const openCategory = z.enum(OPEN_CATEGORIES);
const settingsInput = z.strictObject({
  model: z.enum(["top_down", "bottom_up"]),
  hierarchy: z.enum(["roles", "territories"]).default("roles"),
  split: z.enum(["none", "revenue", "overlay"]).default("none"),
  revenueField: z.enum(REVENUE_FIELDS).nullable(),
  quantity: z.boolean(),
  categories: z.partialRecord(openCategory, categoryName),
  stages: z.record(z.string().min(1).max(200), openCategory),
});
const amount = z.number().min(0).max(MAX_TARGET).nullable();
const targetInput = z.record(
  z.string().regex(/^(company|(role|team|user):[0-9a-f-]{36}|user:[0-9a-f-]{36}@[0-9a-f-]{36})$/),
  amount,
);
const forecastInput = z.strictObject({
  name: z.string().trim().min(1).max(100),
  measure: z.enum(["revenue", "quantity"]),
  unit: z.enum(["period", "quarter"]),
  year: z.number().int(),
  number: z.number().int().min(1),
  criteria: z.custom<Criteria>((value) => typeof value === "object").nullable(),
  targets: targetInput,
});
const uuid = z.uuid();

async function readSettings(tx: Transaction, orgId: string): Promise<ForecastSettings | null> {
  const { rows } = await tx.execute(
    sql`SELECT * FROM forecast_settings WHERE organization_id = ${orgId}`,
  );
  const [row] = rows;
  return row
    ? {
        model: row.model as ForecastModel,
        hierarchy: row.hierarchy as ForecastHierarchy,
        split: row.split as ForecastSplit,
        revenueField: row.revenue_field as RevenueField | null,
        quantity: row.quantity === true,
        categories: row.categories as ForecastSettings["categories"],
        stages: row.stages as ForecastSettings["stages"],
        updatedBy: String(row.updated_by),
        updatedAt: new Date(row.updated_at as string).toISOString(),
      }
    : null;
}

async function readForecasts(tx: Transaction, orgId: string, id?: string): Promise<Row[]> {
  const { rows } = await tx.execute(sql`
    SELECT id, name, model, hierarchy, split, measure, revenue_field, unit, fiscal_year, number,
      from_day::text AS from_day, to_day::text AS to_day, criteria, targets_locked,
      archived_at IS NOT NULL AS archived, snapshot
    FROM forecasts WHERE organization_id = ${orgId} ${id ? sql`AND id = ${id}` : sql``}
    ORDER BY from_day DESC, lower(name), id`);
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    model: row.model as ForecastModel,
    hierarchy: row.hierarchy as ForecastHierarchy,
    split: row.split as ForecastSplit,
    measure: row.measure as ForecastMeasure,
    revenueField: row.revenue_field as RevenueField | null,
    unit: row.unit as ForecastUnit,
    year: Number(row.fiscal_year),
    number: Number(row.number),
    from: String(row.from_day),
    to: String(row.to_day),
    criteria: row.criteria as Criteria | null,
    locked: row.targets_locked === true,
    archived: row.archived === true,
    snapshot: row.snapshot as Snapshot | null,
  }));
}

async function readTargets(tx: Transaction, orgId: string): Promise<Map<string, Targets>> {
  const { rows } = await tx.execute(sql`
    SELECT forecast_id, node, amount, proposed, status FROM forecast_targets
    WHERE organization_id = ${orgId}`);
  const found = new Map<string, Targets>();
  for (const row of rows) {
    const id = String(row.forecast_id);
    const own = found.get(id) ?? {};
    found.set(id, own);
    own[String(row.node)] = {
      amount: row.amount === null ? null : Number(row.amount),
      proposed: row.proposed === null ? null : Number(row.proposed),
      status: row.status as TargetStatus | null,
    };
  }
  return found;
}

interface Hierarchy extends ForecastPeople {
  roles: readonly { id: string; name: string; parentId: string | null; shares: boolean }[];
  /** The same people by territory; null while territory management is off. */
  byTerritory: ForecastPeople | null;
}
async function readPeople(tx: Transaction, orgId: string): Promise<Hierarchy> {
  const people = await loadPeople(tx, orgId);
  const users = await tx.execute(sql`
    SELECT u.id, u.name, a.role_id FROM member_access a JOIN users u ON u.id = a.user_id
    WHERE a.organization_id = ${orgId} ORDER BY lower(u.name), u.id`);
  const names = users.rows.map((row) => ({ id: String(row.id), name: String(row.name) }));
  const territories = await loadTerritories(tx, orgId);
  const byName = new Map(names.map(({ id, name }) => [id, name]));
  const byRoles = {
    roles: people.roles
      .map(({ id, name, parentRoleId, shareWithPeers }) => ({
        ...{ id, name, parentId: parentRoleId, shares: shareWithPeers },
      }))
      .sort((a, b) => compareText(a.name, b.name) || a.id.localeCompare(b.id)),
    users: users.rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      roleId: String(row.role_id),
    })),
  };
  return {
    byTerritory: territories.length
      ? {
          territories: true,
          names,
          roles: territoryTree(territories).map(({ node: { id, name, parentId } }) => ({
            ...{ id, name, parentId },
          })),
          users: territories.flatMap(({ id, managerId, memberIds }) =>
            [...new Set([...(managerId ? [managerId] : []), ...memberIds])].flatMap((userId) => {
              const name = byName.get(userId);
              return name === undefined ? [] : [{ id: memberOf(userId, id), name, roleId: id }];
            }),
          ),
        }
      : null,
    ...(people.hierarchy.kind === "reporting" ? teamsOf(people, names) : byRoles),
  };
}

/** Everybody who has reports with a team; the others are in the team of their manager, if any. */
function teamsOf(
  people: Parameters<typeof peopleTree>[0],
  names: readonly { id: string; name: string }[],
): Pick<Hierarchy, "reporting" | "roles" | "users"> {
  const tree = peopleTree(people);
  const manager = new Map(names.map(({ id }) => [id, tree.managerOf(id)]));
  const leads = new Set(manager.values());
  return {
    reporting: true,
    roles: names
      .filter(({ id }) => leads.has(id))
      .map(({ id, name }) => ({ id, name, parentId: manager.get(id) ?? null, shares: false })),
    users: names.map(({ id, name }) => ({
      ...{ id, name },
      roleId: leads.has(id) ? id : (manager.get(id) ?? ""),
    })),
  };
}

/** The fiscal year and today in the organization's zone; locks out a change of the fiscal year. */
async function readCalendar(tx: Transaction, orgId: string, now: Date) {
  const { rows } = await tx.execute(
    sql`SELECT time_zone, fiscal_year FROM organizations WHERE id = ${orgId} FOR SHARE`,
  );
  const [row] = rows;
  if (!row) throw missing();
  return {
    timeZone: String(row.time_zone),
    today: zonedDay(now, String(row.time_zone)),
    fiscalYear: (row.fiscal_year as FiscalYearSettings | null) ?? CALENDAR_FISCAL_YEAR,
  };
}

/** The hierarchy a forecast is made by; null for one by territory while there are none. */
const peopleOf = (
  people: Hierarchy,
  hierarchy: ForecastHierarchy | undefined,
): ForecastPeople | null =>
  hierarchy === "territories"
    ? people.byTerritory
    : {
        ...(people.reporting ? { reporting: true } : {}),
        ...{ roles: people.roles, users: people.users },
      };

const newId = () => crypto.randomUUID();
const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;

async function writeTarget(
  tx: Transaction,
  ctx: OrgContext,
  id: string,
  node: string,
  target: ForecastTarget,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO forecast_targets
      (organization_id, forecast_id, node, amount, proposed, status, updated_by)
    VALUES (${ctx.orgId}, ${id}, ${node}, ${target.amount}, ${target.proposed}, ${target.status},
      ${ctx.userId})
    ON CONFLICT (organization_id, forecast_id, node) DO UPDATE SET amount = excluded.amount,
      proposed = excluded.proposed, status = excluded.status, updated_by = excluded.updated_by,
      updated_at = now()`);
}

/** Which forecasts a new configuration ends: those with other rules or another field. */
function settingsEffect(
  before: ForecastSettings | null,
  after: ForecastSettingsInput,
  rows: readonly Row[],
) {
  const ended = rows.filter(
    (row) =>
      !row.archived &&
      before &&
      (before.model !== after.model ||
        row.hierarchy !== (after.hierarchy ?? "roles") ||
        (row.measure === "quantity"
          ? !after.quantity
          : row.revenueField !== after.revenueField || row.split !== (after.split ?? "none"))),
  );
  return {
    deleted: ended.filter((row) => !row.snapshot).map((row) => row.id),
    archived: ended.filter((row) => row.snapshot).map((row) => row.id),
  };
}

const sameEffect = (a: ForecastEffect, b: ForecastEffect) =>
  a.deleted === b.deleted && a.archived === b.archived;

const listOf = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

export function createForecastService({
  source,
  now = () => new Date(),
}: {
  source: ForecastSource;
  now?: () => Date;
}) {
  /** What the signed-in person may see and do. */
  async function viewerOf(ctx: OrgContext, people: Hierarchy) {
    const access = await getAccessSnapshot(ctx);
    const administrator = access.profileKind === "administrator";
    if (
      !(administrator || access.permissions.features.forecasts.view) ||
      !can(access, DEALS, "view")
    )
      throw denied();
    const role = people.roles.find((item) => item.id === access.roleId);
    const wholeRole =
      role?.shares === true ||
      people.users.filter((user) => user.roleId === access.roleId).length === 1;
    const roots = people.roles.filter((item) => !item.parentId);
    const viewer: ForecastViewer = {
      userId: ctx.userId,
      roleId: access.roleId,
      wholeRole,
      company:
        administrator ||
        (!people.reporting && wholeRole && roots.length === 1 && roots[0]?.id === access.roleId),
    };
    const byPeople: ForecastViewer = {
      ...viewer,
      people: new Set([ctx.userId, ...access.subordinateUserIds]),
    };
    /** By territory the managers see their branch; everything is for administrators only. */
    const byTerritory: ForecastViewer = {
      ...viewer,
      company: administrator,
      territories: access.managedTerritoryIds ?? new Set(),
    };
    const territoryField =
      (people.byTerritory && territoryFieldIn(await source.fields(ctx))) || TERRITORY_FIELD;
    // Administrators too: a mask or a limit of the organization can keep a field from them.
    const sees = (field: string) => fieldAccess(access, DEALS, field) !== "hidden";
    return {
      /** `counted`: the people of a closed forecast, which can stem from the other hierarchy. */
      viewer: (hierarchy: ForecastHierarchy | undefined, counted?: ForecastPeople) =>
        hierarchy === "territories"
          ? byTerritory
          : people.reporting || counted?.reporting
            ? byPeople
            : viewer,
      sees,
      // The numbers would tell what a hidden field holds that the forecast is limited by.
      seesForecast: ({
        revenueField,
        criteria,
        hierarchy,
        split,
      }: Pick<Row, "revenueField" | "criteria" | "hierarchy" | "split">) =>
        (split === "none" || sees(DEAL_TEAM_FIELD)) &&
        (hierarchy !== "territories" || sees(territoryField)) &&
        (!revenueField || sees(revenueField)) &&
        criteriaRows(criteria).every((row) => sees(row.field)),
    };
  }

  /** Reads every deal of the given forecasts in one pass and sorts it into them. */
  async function count(
    ctx: OrgContext,
    rows: readonly Row[],
    settings: Pick<ForecastSettingsInput, "categories">,
    calendar: { timeZone: string; fiscalYear: FiscalYearSettings },
  ): Promise<Map<string, ForecastDeal[]>> {
    const found = new Map<string, ForecastDeal[]>(rows.map((row) => [row.id, []]));
    if (!rows.length) return found;
    const fields = await source.fields(ctx);
    const territoryField = territoryFieldIn(fields) ?? TERRITORY_FIELD;
    const definitions = new Map(fields.map((field) => [field.apiName, field]));
    const stages = new Map(
      definitions.get("Stage")?.picklist?.map((option) => [option.storedValue, option]),
    );
    // A condition on a field that is gone matches nothing instead of failing the page.
    const usable = new Map(
      rows.map((row) => [
        row.id,
        criteriaRows(row.criteria).every((item) => definitions.has(item.field)),
      ]),
    );
    const wanted = new Set([
      ...DEAL_FIELDS,
      ...(rows.some((row) => row.hierarchy === "territories") ? [territoryField] : []),
      ...(rows.some((row) => row.split !== "none") ? [DEAL_TEAM_FIELD] : []),
      ...(rows.some((row) => row.split === "overlay" && row.revenueField === EXPECTED)
        ? [PROBABILITY]
        : []),
      ...rows.flatMap((row) => [
        ...(row.revenueField ? [row.revenueField] : []),
        ...criteriaRows(row.criteria).map((item) => item.field),
      ]),
    ]);
    const deals = await source.deals(ctx, {
      from: rows.reduce((day, row) => (row.from < day ? row.from : day), rows[0]?.from ?? ""),
      to: rows.reduce((day, row) => (row.to > day ? row.to : day), ""),
      fields: [...wanted].filter((name) => definitions.has(name)),
    });
    const runtime = { userId: "", now: now(), ...calendar };
    const places = rows.some((row) => row.split !== "none")
      ? currencyDecimals(await source.currency(ctx))
      : 0;
    for (const deal of deals) {
      const closingDate = String(deal.fields.Closing_Date ?? "").slice(0, 10);
      const stage = String(deal.fields.Stage ?? "");
      const category = stageCategory(settings, stages.get(stage));
      for (const row of rows) {
        if (closingDate < row.from || closingDate > row.to || !usable.get(row.id)) continue;
        if (row.criteria && !matches(deal, row.criteria, runtime, definitions)) continue;
        const revenue = row.revenueField ? deal.fields[row.revenueField] : 1;
        const value =
          typeof revenue !== "number"
            ? null
            : row.revenueField
              ? homeAmount(deal.fields, revenue)
              : revenue;
        const counted: ForecastDeal = {
          id: deal.id,
          name: String(deal.fields.Deal_Name ?? ""),
          owner: ownerId(deal.fields.Owner),
          ...(row.hierarchy === "territories"
            ? { territory: territoryOf(deal.fields[territoryField]) }
            : {}),
          stage: stages.get(stage)?.displayValue ?? stage,
          stageValue: stage,
          closingDate,
          category,
          value,
        };
        if (row.split === "none") {
          found.get(row.id)?.push(counted);
          continue;
        }
        const credits = creditsOf(deal, row.split, value, {
          places,
          // Expected revenue counts a fixed amount as far as the deal is likely to be won.
          fixed: (amount) =>
            homeAmount(
              deal.fields,
              row.revenueField === EXPECTED
                ? percentOf(amount, Number(deal.fields[PROBABILITY] ?? 0), EXPECTED_PLACES)
                : amount,
            ),
        });
        // Without rows nobody shares the deal: all of it is the owner's.
        const everything = [{ user: counted.owner, value }];
        for (const credit of credits.length || row.split === "overlay" ? credits : everything)
          found.get(row.id)?.push({
            ...counted,
            ...{ owner: credit.user, dealOwner: counted.owner, value: credit.value },
          });
      }
    }
    return found;
  }

  /** Moves categories that earlier versions kept in the settings to the stages, once. */
  async function adoptStages(ctx: OrgContext): Promise<void> {
    const kept = await withOrg(ctx, async (tx) => (await readSettings(tx, ctx.orgId))?.stages);
    if (!kept || !Object.keys(kept).length) return;
    await source.setStageCategories(ctx, stageNames(kept));
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE forecast_settings SET stages = '{}'::jsonb
        WHERE organization_id = ${ctx.orgId} AND stages = ${json(kept)}`),
    );
  }

  /** Keeps the numbers of every forecast whose last day has passed. */
  async function freezeDue(ctx: OrgContext): Promise<void> {
    await adoptStages(ctx);
    const due = await withOrg(ctx, async (tx) => {
      const calendar = await readCalendar(tx, ctx.orgId, now());
      const { rows } = await tx.execute(sql`
        SELECT 1 FROM forecasts WHERE organization_id = ${ctx.orgId} AND frozen_at IS NULL
          AND to_day < ${calendar.today}::date LIMIT 1`);
      const settings = rows.length ? await readSettings(tx, ctx.orgId) : null;
      if (!settings) return null;
      return {
        calendar,
        settings,
        people: await readPeople(tx, ctx.orgId),
        rows: (await readForecasts(tx, ctx.orgId)).filter(
          (row) => !row.snapshot && row.to < calendar.today,
        ),
      };
    });
    if (!due) return;
    const [deals, currency] = await Promise.all([
      count(ctx, due.rows, due.settings, due.calendar),
      source.currency(ctx),
    ]);
    await withOrg(ctx, async (tx) => {
      for (const row of due.rows) {
        const own = deals.get(row.id) ?? [];
        // Territories that were switched off meanwhile leave everything without one.
        const people = peopleOf(due.people, row.hierarchy) ?? {
          ...{ territories: true, roles: [], users: [] },
          names: due.people.users.map(({ id, name }) => ({ id, name })),
        };
        const snapshot: Snapshot = {
          currency,
          categories: due.settings.categories,
          people: {
            ...people,
            roles: people.roles.map(({ id, name, parentId }) => ({ id, name, parentId })),
          },
          figures: ownerFigures(own, dealRow(people)),
        };
        await tx.execute(sql`
          UPDATE forecasts SET frozen_at = ${now().toISOString()}::timestamptz,
            snapshot = ${json(snapshot)}, snapshot_deals = ${json(own)}
          WHERE organization_id = ${ctx.orgId} AND id = ${row.id} AND frozen_at IS NULL`);
      }
    });
  }

  async function load(ctx: OrgContext, id?: string) {
    await freezeDue(ctx);
    return withOrg(ctx, async (tx) => ({
      calendar: await readCalendar(tx, ctx.orgId, now()),
      settings: await readSettings(tx, ctx.orgId),
      people: await readPeople(tx, ctx.orgId),
      rows: await readForecasts(tx, ctx.orgId, id),
      targets: await readTargets(tx, ctx.orgId),
    }));
  }

  async function overview(ctx: OrgContext, id?: string): Promise<ForecastOverview> {
    const { calendar, settings, people, rows, targets } = await load(ctx, id);
    const { viewer, seesForecast } = await viewerOf(ctx, people);
    const shown = settings
      ? rows.filter((row) => seesForecast(row) && peopleOf(people, row.hierarchy) !== null)
      : [];
    const live = shown.filter((row) => !row.snapshot);
    const [deals, currency, splits] = await Promise.all([
      settings ? count(ctx, live, settings, calendar) : new Map<string, ForecastDeal[]>(),
      source.currency(ctx),
      source.fields(ctx).then(splitsIn),
    ]);
    const forecasts = shown.map(({ snapshot, archived, ...row }): Forecast => {
      const current = peopleOf(people, row.hierarchy) ?? people;
      const tree = forecastTree({
        people: snapshot?.people ?? current,
        figures: snapshot?.figures ?? ownerFigures(deals.get(row.id) ?? [], dealRow(current)),
        targets: targets.get(row.id) ?? {},
        model: row.model,
      });
      const visible = visibleForecast(tree, viewer(row.hierarchy, snapshot?.people), row.model);
      return {
        ...row,
        state: archived
          ? "archived"
          : snapshot
            ? "completed"
            : row.from > calendar.today
              ? "upcoming"
              : "active",
        currency: snapshot?.currency ?? currency,
        categories: snapshot?.categories ?? settings?.categories ?? {},
        // Numbers of a closed period stay, and so do its targets.
        tree: shownTree(snapshot ? readOnly(visible) : visible),
      };
    });
    const model = settings?.model ?? "top_down";
    const hierarchy = people.byTerritory ? settings?.hierarchy : "roles";
    return {
      settings: settings && { ...settings, hierarchy: hierarchy ?? "roles" },
      forecasts,
      byManager: people.reporting === true,
      byTerritory: people.byTerritory !== null,
      splits,
      manages: viewer(hierarchy).company,
      currency,
      hierarchy: visibleForecast(
        forecastTree({
          people: peopleOf(people, hierarchy) ?? people,
          ...{ figures: {}, targets: {}, model },
        }),
        viewer(hierarchy),
        model,
      ),
      today: calendar.today,
      fiscalYear: calendar.fiscalYear,
    };
  }

  async function get(
    ctx: OrgContext,
    id: string,
  ): Promise<ForecastOverview & { forecast: Forecast }> {
    if (!uuid.safeParse(id).success) throw missing();
    const found = await overview(ctx, id);
    const [forecast] = found.forecasts;
    if (!forecast) throw missing();
    return { ...found, forecast };
  }

  /** The deals behind the numbers of one row, or of one category of it. */
  async function deals(
    ctx: OrgContext,
    id: string,
    query: { node: string; category?: ForecastCategory | "open"; page: number; pageSize: number },
  ): Promise<ForecastDealPage> {
    const { forecast } = await get(ctx, id);
    const node = findNode(forecast.tree, query.node);
    if (!node) throw missing();
    const { calendar, settings, people, rows } = await load(ctx, id);
    const [row] = rows;
    if (!row || !settings) throw missing();
    const { sees } = await viewerOf(ctx, people);
    const all = row.snapshot
      ? await withOrg(ctx, async (tx) => {
          const { rows: stored } = await tx.execute(sql`
            SELECT snapshot_deals FROM forecasts
            WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
          return (stored[0]?.snapshot_deals ?? []) as ForecastDeal[];
        })
      : ((await count(ctx, [row], settings, calendar)).get(row.id) ?? []);
    const counted = row.snapshot?.people ?? peopleOf(people, row.hierarchy) ?? people;
    const names = new Map((counted.names ?? counted.users).map((user) => [user.id, user.name]));
    const rowOf = dealRow(counted);
    const below = [...forecastNodes(node)];
    const shownRows = new Set(
      below.map((item) => (item.kind === "user" ? item.id.slice("user:".length) : item.id)),
    );
    const former = shownRows.has(FORMER_NODE);
    const matching = all.filter(
      (deal) =>
        (shownRows.has(rowOf(deal)) || (former && !names.has(deal.owner))) &&
        (query.category === undefined ||
          (query.category === "open"
            ? (OPEN_CATEGORIES as readonly string[]).includes(deal.category)
            : deal.category === query.category)),
    );
    // The shares of one deal that count in this row are one line, with the owner of the deal.
    const byDeal = new Map<string, ForecastDeal>();
    for (const { dealOwner, ...share } of matching) {
      const known = byDeal.get(share.id);
      byDeal.set(share.id, {
        ...share,
        owner: dealOwner ?? share.owner,
        value:
          known && (known.value !== null || share.value !== null)
            ? addUp([known.value ?? 0, share.value ?? 0])
            : share.value,
      });
    }
    const chosen = [...byDeal.values()];
    chosen.sort(
      (a, b) =>
        (b.value ?? -1) - (a.value ?? -1) ||
        a.closingDate.localeCompare(b.closingDate) ||
        a.id.localeCompare(b.id),
    );
    const hidden = DEAL_FIELDS.filter((field) => !sees(field));
    const start = Math.max(0, query.page - 1) * query.pageSize;
    const onPage = chosen.slice(start, start + query.pageSize);
    // A share brings in deals of others, which not everybody above its holder may open.
    const open =
      row.split === "none"
        ? null
        : await source.readable(
            ctx,
            onPage.map((deal) => deal.id),
          );
    return {
      hidden,
      count: chosen.length,
      value: addUp(chosen.map((deal) => deal.value ?? 0)),
      deals: onPage.map((deal) =>
        open && !open.has(deal.id)
          ? {
              ...{ id: "", name: "", owner: "", stage: "", stageValue: "", closingDate: "" },
              ...{ category: deal.category, value: deal.value, ownerName: null, closed: true },
            }
          : {
              ...deal,
              name: hidden.includes("Deal_Name") ? "" : deal.name,
              stage: hidden.includes("Stage") ? "" : deal.stage,
              stageValue: hidden.includes("Stage") ? "" : deal.stageValue,
              closingDate: hidden.includes("Closing_Date") ? "" : deal.closingDate,
              ownerName: names.get(deal.owner) ?? null,
            },
      ),
    };
  }

  const effectOf = async (tx: Transaction, ctx: OrgContext, input: ForecastSettingsInput) =>
    settingsEffect(await readSettings(tx, ctx.orgId), input, await readForecasts(tx, ctx.orgId));

  /** Checks a configuration and says what it would do to the forecasts there are. */
  async function previewSettings(
    ctx: OrgContext,
    value: ForecastSettingsInput,
  ): Promise<ForecastEffect> {
    const input = await checkSettings(ctx, value);
    await freezeDue(ctx);
    return withOrg(ctx, async (tx) => {
      await requireCurrentAdmin(tx, ctx);
      const effect = await effectOf(tx, ctx, input);
      return { deleted: effect.deleted.length, archived: effect.archived.length };
    });
  }

  async function checkSettings(
    ctx: OrgContext,
    value: ForecastSettingsInput,
  ): Promise<ForecastSettingsInput> {
    const input = parseInput(settingsInput, value);
    if (
      input.hierarchy === "territories" &&
      !(await withOrg(ctx, (tx) => loadTerritories(tx, ctx.orgId))).length
    )
      throw noTerritories();
    // Quantities count deals, and a deal is its owner's.
    if (!input.revenueField) input.split = "none";
    if (input.split && input.split !== "none") {
      const splits = splitsIn(await source.fields(ctx));
      if (!splits.some((split) => split === input.split))
        throw new ValidationError({
          split: [errorText("forecastSplit", "Switch this deal split on first.")],
        });
    }
    if (!input.revenueField && !input.quantity)
      throw new ValidationError({
        measure: [errorText("forecastMeasure", "Choose at least one forecast type.")],
      });
    const available = openCategories(input.categories);
    const names = available.map((id) => input.categories[id]?.toLowerCase() ?? id);
    if (new Set(names).size !== names.length)
      throw new ValidationError({
        categories: [errorText("forecastCategories", "Give every category its own name.")],
      });
    const stages = (await source.fields(ctx)).find((field) => field.apiName === "Stage");
    const open = new Set(
      stages?.picklist
        ?.filter((option) => (option.stage?.category ?? "Open") === "Open")
        .map((option) => option.storedValue),
    );
    for (const [stage, category] of Object.entries(input.stages)) {
      if (!available.includes(category))
        throw new ValidationError({
          stages: [errorText("forecastStage", "Choose a category that exists.")],
        });
      // Won, lost and removed stages have nothing to choose.
      if (!open.has(stage)) delete input.stages[stage];
    }
    for (const id of OPEN_CATEGORIES)
      if (isCustomCategory(id) && !input.categories[id]) delete input.categories[id];
    return input;
  }

  /** Saves the configuration; `agreed` is the effect the administrator was shown. */
  async function saveSettings(
    ctx: OrgContext,
    value: ForecastSettingsInput,
    agreed: ForecastEffect = NO_EFFECT,
  ): Promise<void> {
    const input = await checkSettings(ctx, value);
    await freezeDue(ctx);
    await withOrg(ctx, async (tx) => {
      await requireCurrentAdmin(tx, ctx);
      // Forecasts are made while this row is held, so none can slip in after the count.
      await tx.execute(sql`SELECT 1 FROM organizations WHERE id = ${ctx.orgId} FOR UPDATE`);
      const { deleted, archived } = await effectOf(tx, ctx, input);
      if (!sameEffect(agreed, { deleted: deleted.length, archived: archived.length }))
        throw changedMeanwhile();
      if (deleted.length)
        await tx.execute(sql`DELETE FROM forecasts
          WHERE organization_id = ${ctx.orgId} AND id IN (${listOf(deleted)})`);
      if (archived.length)
        await tx.execute(sql`UPDATE forecasts SET archived_at = now()
          WHERE organization_id = ${ctx.orgId} AND id IN (${listOf(archived)})`);
      await tx.execute(sql`
        INSERT INTO forecast_settings
          (organization_id, model, hierarchy, split, revenue_field, quantity, categories, stages, updated_by)
        VALUES (${ctx.orgId}, ${input.model}, ${input.hierarchy}, ${input.split}, ${input.revenueField},
          ${input.quantity},
          ${json(input.categories)}, '{}'::jsonb, ${ctx.userId})
        ON CONFLICT (organization_id) DO UPDATE SET model = excluded.model,
          hierarchy = excluded.hierarchy, split = excluded.split, revenue_field = excluded.revenue_field, quantity = excluded.quantity,
          categories = excluded.categories, stages = excluded.stages,
          updated_by = excluded.updated_by, updated_at = now()`);
    });
    await source.setStageCategories(ctx, stageNames(input.stages));
  }

  async function manage<T>(
    ctx: OrgContext,
    work: (tx: Transaction, people: Hierarchy) => Promise<T>,
  ): Promise<T> {
    await freezeDue(ctx);
    const people = await withOrg(ctx, (tx) => readPeople(tx, ctx.orgId));
    const { viewer } = await viewerOf(ctx, people);
    const settings = await withOrg(ctx, (tx) => readSettings(tx, ctx.orgId));
    if (!viewer(people.byTerritory ? settings?.hierarchy : "roles").company) throw denied();
    return withOrg(ctx, (tx) => work(tx, people));
  }

  /** Conditions name fields the person sees, and never "the current user": there is none. */
  async function checkCriteria(ctx: OrgContext, criteria: Criteria | null): Promise<void> {
    if (!criteria) return;
    const refuse = (key: string, text: string) =>
      new ValidationError({ criteria: [errorText(key, text)] });
    const people = await withOrg(ctx, (tx) => readPeople(tx, ctx.orgId));
    const { sees } = await viewerOf(ctx, people);
    const fields = new Map(
      (await source.fields(ctx))
        .filter((field) => sees(field.apiName))
        .map((field) => [field.apiName, field]),
    );
    try {
      validateCriteria(criteria, fields);
    } catch {
      throw refuse("forecastCriteria", "Check the conditions.");
    }
    if (JSON.stringify(criteria).includes('"CURRENTUSER"'))
      throw refuse("forecastCurrentUser", "A forecast is the same for everyone: choose people.");
  }

  function checkTargets(
    targets: Record<string, number | null>,
    allowed: (node: string) => boolean,
    measure: ForecastMeasure,
  ): void {
    const refused = Object.entries(targets).some(([node]) => !allowed(node));
    if (refused) throw denied();
    if (
      measure === "quantity" &&
      Object.values(targets).some((value) => value !== null && !Number.isInteger(value))
    )
      throw new ValidationError({
        targets: [errorText("forecastWhole", "Enter a whole number of deals.")],
      });
  }

  async function create(ctx: OrgContext, value: ForecastInput): Promise<string> {
    const input = parseInput(forecastInput, value);
    await checkCriteria(ctx, input.criteria);
    const id = await manage(ctx, async (tx, people) => {
      const calendar = await readCalendar(tx, ctx.orgId, now());
      // One at a time, so that the limit holds.
      await tx.execute(sql`SELECT 1 FROM forecast_settings
        WHERE organization_id = ${ctx.orgId} FOR UPDATE`);
      const settings = await readSettings(tx, ctx.orgId);
      if (!settings) throw missing();
      const revenueField = input.measure === "revenue" ? settings.revenueField : null;
      const split = input.measure === "revenue" ? settings.split : "none";
      if (input.measure === "revenue" ? !revenueField : !settings.quantity)
        throw new ValidationError({
          measure: [errorText("forecastMeasureOff", "This forecast type is not enabled.")],
        });
      const current = fiscalSpanOf(calendar.fiscalYear, "year", calendar.today).year;
      const last = input.unit === "quarter" ? 4 : periodsPerYear(calendar.fiscalYear);
      if (
        input.year < current - YEARS_BACK ||
        input.year > current + YEARS_AHEAD ||
        input.number > last
      )
        throw new ValidationError({
          number: [
            errorText("forecastPeriod", "Choose a period of the last two years or the next."),
          ],
        });
      const { from, to } = fiscalSpan(calendar.fiscalYear, input.unit, input.year, input.number);
      const { rows } = await tx.execute(sql`SELECT count(*)::int AS open FROM forecasts
        WHERE organization_id = ${ctx.orgId} AND frozen_at IS NULL`);
      if (to >= calendar.today && Number(rows[0]?.open) >= MAX_ACTIVE_FORECASTS)
        throw new ValidationError(
          {
            name: [
              errorText("forecastLimit", `At most ${MAX_ACTIVE_FORECASTS} forecasts can be open.`, {
                max: MAX_ACTIVE_FORECASTS,
              }),
            ],
          },
          undefined,
          "limit",
        );
      const counted = peopleOf(people, settings.hierarchy);
      if (!counted) throw noTerritories();
      const nodes = targetNodes(counted, settings.model);
      checkTargets(input.targets, (node) => nodes.has(node), input.measure);
      const created = newId();
      try {
        await tx.execute(sql`
          INSERT INTO forecasts (organization_id, id, name, model, hierarchy, split, measure, revenue_field,
            unit, fiscal_year, number, from_day, to_day, criteria, created_by)
          VALUES (${ctx.orgId}, ${created}, ${input.name}, ${settings.model}, ${settings.hierarchy},
            ${split}, ${input.measure}, ${revenueField}, ${input.unit}, ${input.year}, ${input.number}, ${from}::date,
            ${to}::date, ${input.criteria ? json(input.criteria) : null}, ${ctx.userId})`);
      } catch (error) {
        throw isUnique(error) ? nameTaken() : error;
      }
      await setAll(tx, ctx, created, settings.model, input.targets);
      return created;
    });
    // A period that is over is closed at once, with the targets it was given.
    await freezeDue(ctx);
    return id;
  }

  /** Renames a forecast that is not over, or gives it other conditions. */
  async function update(
    ctx: OrgContext,
    id: string,
    value: Pick<ForecastInput, "name" | "criteria">,
  ): Promise<void> {
    const input = parseInput(forecastInput.pick({ name: true, criteria: true }), value);
    await checkCriteria(ctx, input.criteria);
    await manage(ctx, async (tx) => {
      await openForecast(tx, ctx, id);
      try {
        await tx.execute(sql`
          UPDATE forecasts SET name = ${input.name}, updated_at = now(),
            criteria = ${input.criteria ? json(input.criteria) : null}
          WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      } catch (error) {
        throw isUnique(error) ? nameTaken() : error;
      }
    });
  }

  async function remove(ctx: OrgContext, id: string): Promise<void> {
    if (!uuid.safeParse(id).success) throw missing();
    await manage(ctx, async (tx) => {
      const { rowCount } = await tx.execute(
        sql`DELETE FROM forecasts WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
      );
      if (!rowCount) throw missing();
    });
  }

  async function setLocked(ctx: OrgContext, id: string, locked: boolean): Promise<void> {
    await manage(ctx, async (tx) => {
      await openForecast(tx, ctx, id);
      await tx.execute(sql`UPDATE forecasts SET targets_locked = ${locked === true}
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
    });
  }

  /** The row a target change needs: not closed, held until the change is stored. */
  async function openForecast(tx: Transaction, ctx: OrgContext, id: string): Promise<Row> {
    if (!uuid.safeParse(id).success) throw missing();
    await tx.execute(sql`SELECT 1 FROM forecasts
      WHERE organization_id = ${ctx.orgId} AND id = ${id} FOR UPDATE`);
    const [row] = await readForecasts(tx, ctx.orgId, id);
    if (!row) throw missing();
    if (row.snapshot)
      throw new ConflictError(
        errorText("forecastClosed", "The period is over, so this forecast cannot be changed."),
      );
    return row;
  }

  const unlocked = (row: Row) => {
    if (row.locked)
      throw new ConflictError(
        errorText("forecastLocked", "The targets of this forecast are locked."),
      );
  };

  const setAll = async (
    tx: Transaction,
    ctx: OrgContext,
    id: string,
    model: ForecastModel,
    targets: Record<string, number | null>,
  ) => {
    for (const [node, value] of Object.entries(targets)) {
      const { rows } = await tx.execute(sql`SELECT proposed FROM forecast_targets
        WHERE organization_id = ${ctx.orgId} AND forecast_id = ${id} AND node = ${node}`);
      await writeTarget(tx, ctx, id, node, {
        amount: value,
        proposed: rows[0]?.proposed === undefined ? null : (rows[0].proposed as number | null),
        status: model === "bottom_up" && value !== null ? "approved" : null,
      });
    }
  };

  /** Sets targets of rows below the viewer; the others are refused. */
  async function setTargets(
    ctx: OrgContext,
    id: string,
    value: Record<string, number | null>,
  ): Promise<void> {
    const targets = parseInput(targetInput, value);
    const { forecast } = await get(ctx, id);
    checkTargets(
      targets,
      (node) => findNode(forecast.tree, node)?.editable === true || forecast.state === "completed",
      forecast.measure,
    );
    await withOrg(ctx, async (tx) => {
      const row = await openForecast(tx, ctx, id);
      unlocked(row);
      await setAll(tx, ctx, id, row.model, targets);
    });
  }

  /** Bottom-up: a person proposes their own target; it counts once somebody above approves it. */
  async function proposeTarget(
    ctx: OrgContext,
    id: string,
    value: number,
    /** Which of their own rows, where they have one per territory. */
    own: string = userNode(ctx.userId),
  ): Promise<void> {
    const proposed = parseInput(z.number().min(0).max(MAX_TARGET), value);
    const { forecast } = await get(ctx, id);
    if (forecast.model !== "bottom_up" || !findNode(forecast.tree, own)?.own) throw denied();
    checkTargets({ [own]: proposed }, () => true, forecast.measure);
    await withOrg(ctx, async (tx) => {
      const row = await openForecast(tx, ctx, id);
      unlocked(row);
      const amount = (await readTargets(tx, ctx.orgId)).get(id)?.[own]?.amount ?? null;
      await writeTarget(tx, ctx, id, own, { amount, proposed, status: "submitted" });
    });
  }

  /** Approves or rejects a proposal; `proposed` is the number the superior looked at. */
  async function decideTarget(
    ctx: OrgContext,
    id: string,
    input: { node: string; approve: boolean; proposed: number },
  ): Promise<void> {
    const { forecast } = await get(ctx, id);
    const node = findNode(forecast.tree, input.node);
    if (forecast.model !== "bottom_up" || !node?.editable) throw denied();
    await withOrg(ctx, async (tx) => {
      const row = await openForecast(tx, ctx, id);
      unlocked(row);
      const target = (await readTargets(tx, ctx.orgId)).get(id)?.[input.node];
      if (target?.status !== "submitted" || target.proposed !== input.proposed)
        throw new ConflictError(
          errorText("forecastProposal", "The proposal has changed in the meantime."),
        );
      await writeTarget(tx, ctx, id, input.node, {
        ...target,
        amount: input.approve ? target.proposed : target.amount,
        status: input.approve ? "approved" : "rejected",
      });
    });
  }

  /** What is left when territory management is switched off: forecasts by role. */
  async function endTerritories(ctx: OrgContext): Promise<void> {
    await withOrg(ctx, async (tx) => {
      await tx.execute(sql`DELETE FROM forecasts
        WHERE organization_id = ${ctx.orgId} AND hierarchy = 'territories'`);
      await tx.execute(sql`UPDATE forecast_settings SET hierarchy = 'roles'
        WHERE organization_id = ${ctx.orgId} AND hierarchy = 'territories'`);
    });
  }

  /** The split the forecasts are made of; it cannot be switched off meanwhile. */
  async function splitInUse(ctx: OrgContext): Promise<SplitKind | null> {
    const split = await withOrg(ctx, async (tx) => (await readSettings(tx, ctx.orgId))?.split);
    return !split || split === "none" ? null : split;
  }

  /** Open deal stages with the category each has of its own. */
  async function stages(
    ctx: OrgContext,
  ): Promise<{ value: string; label: string; category: OpenCategory }[]> {
    const field = (await source.fields(ctx)).find((item) => item.apiName === "Stage");
    return (field?.picklist ?? []).flatMap((option) => {
      const category = stageCategory({ categories: EVERY_CATEGORY }, option);
      return category === "closed" || category === "omitted"
        ? []
        : [{ value: option.storedValue, label: option.displayValue, category }];
    });
  }

  /** Names the organization gave to categories; a custom one exists once it is here. */
  async function categories(ctx: OrgContext): Promise<ForecastSettingsInput["categories"]> {
    await adoptStages(ctx);
    return withOrg(ctx, async (tx) => (await readSettings(tx, ctx.orgId))?.categories ?? {});
  }

  return {
    overview: (ctx: OrgContext) => overview(ctx),
    stages,
    categories,
    get,
    deals,
    previewSettings,
    saveSettings,
    create,
    update,
    remove,
    setTargets,
    setLocked,
    proposeTarget,
    decideTarget,
    endTerritories,
    splitInUse,
    freezeDue,
  };
}
export type ForecastService = ReturnType<typeof createForecastService>;

const ownerId = (value: unknown): string =>
  value && typeof value === "object" && "id" in value ? String(value.id) : String(value ?? "");

const territoryOf = (value: unknown): string | null =>
  Array.isArray(value) && value.length ? String(value[0]) : null;

const shownTree = (node: ForecastNode): ForecastNode => ({
  ...node,
  figures: shownFigures(node.figures),
  children: node.children.map(shownTree),
});

const readOnly = (node: ForecastNode): ForecastNode => ({
  ...node,
  editable: false,
  own: false,
  children: node.children.map(readOnly),
});

/** Rows that can have a target of their own today. */
function targetNodes(people: ForecastPeople, model: ForecastModel): Set<string> {
  const users = people.users.map((user) => userNode(user.id));
  if (model === "bottom_up") return new Set(users);
  const roots = people.roles.filter((role) => !role.parentId);
  // The only top role is the company itself.
  const roles =
    roots.length === 1 && !people.territories && !people.reporting
      ? people.roles.filter((role) => role.parentId)
      : people.roles;
  return new Set([COMPANY_NODE, ...roles.map((role) => groupNode(people, role.id)), ...users]);
}
