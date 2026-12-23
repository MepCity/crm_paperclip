import { sql } from "drizzle-orm";
import { getAccessSnapshot } from "../access";
import { catalogueNameOf } from "../access/catalogue";
import { can, fieldAccess, visibleOwnerIds } from "../access/evaluate";
import type { AccessSnapshot } from "../access/types";
import { adminPermitted } from "../access-gate";
import { rowsOf } from "../approvals/shared";
import { isReportDate, isReportNumber } from "../definitions/report-fields";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  parseInput,
  ValidationError,
} from "../errors";
import { CALENDAR_FISCAL_YEAR, type FiscalYearSettings, zonedDay } from "../format";
import type { FieldDefinition } from "../records/contract";
import { CURRENCY_FIELD, EXCHANGE_RATE_FIELD } from "../records/currencies";
import { createFixtureRecordService } from "../records/fixture";
import { bundleOf } from "../records/fixture/made/store";
import { fixtureSchemaCoordinator } from "../records/fixture/metadata-projection";
import { recordStoreOf } from "../records/fixture/people";
import { validateCriteria } from "../records/fixture/query";
import { userNameMap, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  addDays,
  type Badge,
  type Channel,
  type ChannelInput,
  channelInputSchema,
  type Game,
  type GameInput,
  type GameState,
  gameInputSchema,
  gameState,
  isRecipientField,
  type Kpi,
  type KpiInput,
  kpiInputSchema,
  kpiMeasure,
  type Measure,
  MOTIVATOR_LIMITS,
  periodOf,
  ranked,
  roundsFit,
  roundsOf,
  type SlideInput,
  type Span,
  type Target,
  type TargetInput,
  type TargetState,
  type TargetUnit,
  type Team,
  type TeamInput,
  targetInputSchema,
  targetState,
  teamInputSchema,
} from "./model";
import { addUp, kpiFields, pointsOf, type Tally, tallyOf } from "./tally";

export type NodeKind = "company" | "role" | "team" | "user";

/** The measure as it was when a result was kept; it also says who may see the numbers. */
export interface KpiFacts {
  id: string;
  name: string;
  module: string;
  recipient: string;
  fields: string[];
  measure: Measure;
}
interface GameResult {
  name: string;
  game: "users" | "teams";
  round: number;
  kpis: KpiFacts[];
  viewers: string[];
  rows: { id: string; name: string; members: string[]; lead: string | null; byKpi: number[] }[];
}
interface TargetResult {
  name: string;
  badge: Badge;
  unit: TargetUnit;
  kpi: KpiFacts;
  rows: { node: string; name: string; members: string[]; goal: number; achieved: number }[];
}
interface KeptResult extends Span {
  kind: "game" | "target";
  sourceId: string;
  data: GameResult | TargetResult;
}

export interface TargetRow {
  node: string;
  kind: NodeKind;
  /** Empty for the company. */
  name: string;
  goal: number;
  /** Null when the viewer may not see the records behind it. */
  achieved: number | null;
  state: TargetState | null;
}
export interface TargetView extends Span {
  id: string;
  name: string;
  kpi: string;
  measure: Measure;
  unit: TargetUnit;
  badge: Badge;
  rows: TargetRow[];
}
export interface Standing {
  id: string;
  name: string;
  rank: number;
  /** Null when the viewer may not see a field the points are made of. */
  points: number | null;
  /** Null for people whose records the viewer may not see. */
  byKpi: number[] | null;
  /** The viewer, or a team of theirs. */
  own: boolean;
}
export interface GameLine {
  id: string;
  name: string;
  description: string;
  kind: "users" | "teams";
  state: GameState;
  from: string;
  to: string;
  rounds: number;
}
export interface GameView extends GameLine {
  kpis: { id: string; name: string; measure: Measure }[];
  rounds: number;
  /** Rounds that have started, the newest first. */
  played: (Span & { round: number; running: boolean; rows: Standing[] })[];
  /** All rounds together; empty when the game has only one. */
  overall: Standing[];
}
export interface Achievement extends Span {
  kind: "badge" | "trophy";
  /** The target or the game. */
  name: string;
  badge: Badge | null;
  round: number | null;
  node: string;
  holder: string;
  points: number | null;
  measure: Measure;
}
export interface KpiView {
  measure: Measure;
  /** Periods in order, the running one last. */
  trend: (Span & { points: number })[];
  /** Change against the period before, in percent; null without a number to compare with. */
  change: number | null;
  users: { id: string; name: string; points: number; change: number | null }[];
  /** Only the people whose records the viewer may see are added up. */
  partial: boolean;
}
interface SlideBase {
  seconds: number;
  name: string;
}
/** A part that is null stays hidden: who shared the channel may not see the numbers. */
export type SlideView = SlideBase &
  (
    | { kind: "kpi" | "leaderboard"; unit: TargetUnit; view: KpiView | null }
    | { kind: "target"; target: TargetView }
    | {
        kind: "game";
        game: Pick<GameView, "kind" | "state" | "from" | "to" | "rounds"> & {
          /** The running round, or the last one that was played; null before the start. */
          round: (Span & { number: number }) | null;
          measure: Measure;
          rows: Pick<Standing, "id" | "name" | "rank" | "points">[];
        };
      }
  );
export interface ChannelLine {
  id: string;
  name: string;
}
export interface ChannelView extends ChannelLine {
  currency: string;
  /** When the numbers were read. */
  at: string;
  slides: SlideView[];
}
export interface KpiModule {
  module: string;
  fields: FieldDefinition[];
}
export interface MotivatorHome {
  enabled: boolean;
  manages: boolean;
  today: string;
  currency: string;
  targets: TargetView[];
  games: GameLine[];
  /** Channels that are shared with the person. */
  channels: ChannelLine[];
}
export interface MotivatorSetup extends MotivatorHome {
  kpis: (Kpi & { measure: Measure; broken: boolean })[];
  goals: Target[];
  teams: Team[];
  plans: (Game & { state: GameState })[];
  screens: Channel[];
  people: { id: string; name: string; roleId: string }[];
  roles: { id: string; name: string }[];
}

const KEPT = 200;
/** A target that nobody looked at for long is caught up in steps. */
const CATCH_UP = 60;
const TREND = 6;

const denied = () => new ForbiddenError(undefined, "permission_denied");
const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;
const problem = (path: string, code: string) => new ValidationError({ [path]: [code] });
const isUnique = (error: unknown) => {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
};
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const requireId = (id: string) => {
  if (!uuid.test(id)) throw new NotFoundError();
  return id;
};
const listOf = (values: readonly string[]) =>
  sql`(${sql.join(
    values.map((value) => sql`${value}::uuid`),
    sql`, `,
  )})`;

/** Against the period before, in percent; null without a number to compare with. */
const changeOf = (before: number, now: number): number | null =>
  before ? ((now - before) / Math.abs(before)) * 100 : null;

/** Who left the organization sees nothing any more, and neither do channels they shared. */
const BLIND = { seesFields: () => false, seesPeople: () => false };

const system = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, { system: true, schema: fixtureSchemaCoordinator() });

interface State {
  enabled: boolean;
  today: string;
  timeZone: string;
  fiscalYear: FiscalYearSettings;
  kpis: Map<string, Kpi>;
  targets: (Target & { nextFrom: string })[];
  teams: Map<string, Team>;
  games: Game[];
  channels: Channel[];
  people: { id: string; name: string; roleId: string }[];
  roles: { id: string; name: string; parentId: string | null }[];
}

async function read(tx: Transaction, orgId: string, now: Date): Promise<State> {
  const all = async (query: ReturnType<typeof sql>) => rowsOf(await tx.execute(query));
  const [organization] = await all(
    sql`SELECT o.time_zone, o.fiscal_year, s.enabled FROM organizations o
      LEFT JOIN motivator_settings s ON s.organization_id = o.id WHERE o.id = ${orgId}`,
  );
  if (!organization) throw new NotFoundError();
  const timeZone = String(organization.time_zone);
  const kpis = await all(
    sql`SELECT * FROM motivator_kpis WHERE organization_id = ${orgId} ORDER BY lower(name)`,
  );
  const targets = await all(
    sql`SELECT *, next_from::text AS next_day FROM motivator_targets
      WHERE organization_id = ${orgId} ORDER BY lower(name)`,
  );
  const teams = await all(
    sql`SELECT * FROM motivator_teams WHERE organization_id = ${orgId} ORDER BY lower(name)`,
  );
  const games = await all(
    sql`SELECT *, from_day::text AS first_day, to_day::text AS last_day, ended_on::text AS end_day
      FROM motivator_games WHERE organization_id = ${orgId} ORDER BY from_day DESC, lower(name)`,
  );
  const channels = await all(
    sql`SELECT * FROM motivator_channels WHERE organization_id = ${orgId} ORDER BY lower(name)`,
  );
  const people = await all(
    sql`SELECT u.id, u.name, a.role_id FROM member_access a JOIN users u ON u.id = a.user_id
      WHERE a.organization_id = ${orgId} ORDER BY lower(u.name), u.id`,
  );
  const roles = await all(
    sql`SELECT id, name, parent_role_id FROM access_roles
      WHERE organization_id = ${orgId} ORDER BY lower(name), id`,
  );
  return {
    enabled: organization.enabled === true,
    today: zonedDay(now, timeZone),
    timeZone,
    fiscalYear: (organization.fiscal_year as FiscalYearSettings | null) ?? CALENDAR_FISCAL_YEAR,
    kpis: new Map(
      kpis.map((row) => [
        String(row.id),
        {
          id: String(row.id),
          name: String(row.name),
          module: String(row.module),
          timeField: String(row.time_field),
          recipient: String(row.recipient),
          criteria: row.criteria as Kpi["criteria"],
          points: row.points as Kpi["points"],
        },
      ]),
    ),
    targets: targets.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      kpiId: String(row.kpi_id),
      unit: row.unit as TargetUnit,
      badge: row.badge as Badge,
      entries: row.entries as Target["entries"],
      nextFrom: String(row.next_day),
    })),
    teams: new Map(
      teams.map((row) => [
        String(row.id),
        {
          id: String(row.id),
          name: String(row.name),
          leadId: row.lead_id === null ? null : String(row.lead_id),
          members: row.members as string[],
        },
      ]),
    ),
    games: games.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      description: String(row.description),
      kind: row.kind as Game["kind"],
      kpis: row.kpis as string[],
      participants: row.participants as string[],
      viewers: row.viewers as string[],
      from: String(row.first_day),
      to: String(row.last_day),
      repeat: row.repeat_unit
        ? { unit: row.repeat_unit as "day", rounds: Number(row.rounds) }
        : null,
      endedOn: row.end_day === null ? null : String(row.end_day),
    })),
    channels: channels.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      slides: row.slides as SlideInput[],
      everyone: row.everyone === true,
      viewers: row.viewers as string[],
      sharedBy: String(row.updated_by),
    })),
    people: people.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      roleId: String(row.role_id),
    })),
    roles: roles.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      parentId: row.parent_role_id === null ? null : String(row.parent_role_id),
    })),
  };
}

async function readResults(
  tx: Transaction,
  orgId: string,
  filter = sql``,
  limit = KEPT,
): Promise<KeptResult[]> {
  const found = await tx.execute(sql`
    SELECT kind, source_id, from_day::text AS first_day, to_day::text AS last_day, data
    FROM motivator_results WHERE organization_id = ${orgId} ${filter}
    ORDER BY to_day DESC, id DESC LIMIT ${limit}`);
  return rowsOf(found).map((row) => ({
    kind: row.kind as KeptResult["kind"],
    sourceId: String(row.source_id),
    from: String(row.first_day),
    to: String(row.last_day),
    data: row.data as GameResult | TargetResult,
  }));
}

/** The users an entry of a target or a participant stands for. */
function membersOf(state: State, node: string): string[] {
  const [kind, id = ""] = node.split(":");
  if (kind === "user") return [id];
  if (kind === "team") return state.teams.get(id)?.members ?? [];
  if (kind === "company") return state.people.map((person) => person.id);
  const roles = new Set([id]);
  for (let size = 0; size !== roles.size; ) {
    size = roles.size;
    for (const role of state.roles)
      if (role.parentId && roles.has(role.parentId)) roles.add(role.id);
  }
  return state.people.filter((person) => roles.has(person.roleId)).map((person) => person.id);
}
const nameOf = (state: State, names: ReadonlyMap<string, string>, node: string): string => {
  const [kind, id = ""] = node.split(":");
  if (kind === "company") return "";
  if (kind === "role") return state.roles.find((role) => role.id === id)?.name ?? "";
  if (kind === "team") return state.teams.get(id)?.name ?? "";
  return names.get(id) ?? "";
};

/** Tallies by the rows they were made from: a write to the module replaces those rows. */
const tallies = new WeakMap<object, Map<string, Promise<Tally>>>();
const TALLIES_KEPT = 60;

export function createMotivatorService({ now = () => new Date() }: { now?: () => Date } = {}) {
  const load = (ctx: OrgContext) => withOrg(ctx, (tx) => read(tx, ctx.orgId, now()));

  async function fieldsOf(ctx: OrgContext, module: string): Promise<readonly FieldDefinition[]> {
    const store = await recordStoreOf(ctx);
    if (!store.modules.has(module) || store.made.get(module)?.deletedTime) return [];
    return (await system(ctx).getModule(module)).fields;
  }

  /** What a measure needs for its numbers; null when a field of it is gone. */
  async function facts(ctx: OrgContext, kpi: Kpi) {
    const fields = await fieldsOf(ctx, kpi.module);
    const known = new Set(fields.map((field) => field.apiName));
    const needed = kpiFields(kpi);
    const usable = needed.every((name) => known.has(name));
    const { id, name, module, recipient } = kpi;
    const about: KpiFacts = {
      id,
      name,
      module,
      recipient,
      fields: needed,
      measure: kpiMeasure(kpi.points, fields),
    };
    return { about, fields, needed, usable };
  }

  /** Points of everybody by day. The same records are added up once. */
  async function tally(ctx: OrgContext, kpi: Kpi, state: State): Promise<Tally> {
    const { fields, needed, usable } = await facts(ctx, kpi);
    // A measure on a field that is gone counts nothing instead of failing the page.
    if (!usable) return new Map();
    const rows = (await recordStoreOf(ctx)).modules.get(kpi.module)?.records;
    if (!rows) return new Map();
    const { name: _name, id: _id, ...rule } = kpi;
    const key = JSON.stringify([
      rule,
      state.today,
      state.timeZone,
      state.fiscalYear,
      fields.filter((field) => needed.includes(field.apiName)),
    ]);
    const own = tallies.get(rows) ?? new Map<string, Promise<Tally>>();
    tallies.set(rows, own);
    const kept = own.get(key);
    if (kept) return kept;
    const extra = [CURRENCY_FIELD, EXCHANGE_RATE_FIELD].filter((field) =>
      fields.some((one) => one.apiName === field),
    );
    const made = system(ctx)
      .readAll(kpi.module, {
        fields: [...new Set([...needed, ...extra])],
        ...(kpi.criteria ? { filters: kpi.criteria } : {}),
      })
      .then((records) => tallyOf(records, kpi, fields, state.timeZone));
    if (own.size >= TALLIES_KEPT) own.clear();
    own.set(key, made);
    made.catch(() => own.delete(key));
    return made;
  }

  /** What the signed-in person may see of the numbers. */
  function eyes(ctx: OrgContext, access: AccessSnapshot) {
    const seesFields = (kpi: KpiFacts) => {
      const module = catalogueNameOf(kpi.module);
      return (
        can(access, module, "view") &&
        kpi.fields.every((field) => fieldAccess(access, module, field) !== "hidden")
      );
    };
    return {
      seesFields,
      /**
       * Whether the number tells no more than the records the person can open: their own, or those
       * of owners they see. By another user field the records can belong to anybody.
       */
      seesPeople: (kpi: KpiFacts, users: readonly string[]) => {
        if (!seesFields(kpi)) return false;
        const visible = visibleOwnerIds(access, catalogueNameOf(kpi.module));
        if (visible.all) return true;
        const owners = new Set(kpi.recipient === "Owner" ? visible.owners : []);
        owners.add(ctx.userId);
        return users.length > 0 && users.every((user) => owners.has(user));
      },
    };
  }
  type Eyes = ReturnType<typeof eyes>;
  const manages = (ctx: OrgContext) => adminPermitted(ctx, "manageMotivator", getAccessSnapshot);

  // ---- Keeping results

  async function gameResult(
    ctx: OrgContext,
    state: State,
    names: ReadonlyMap<string, string>,
    game: Game,
    span: Span,
    round: number,
  ): Promise<GameResult> {
    const kpis = game.kpis.flatMap((id) => state.kpis.get(id) ?? []);
    const sums = await Promise.all(kpis.map((kpi) => tally(ctx, kpi, state)));
    return {
      name: game.name,
      game: game.kind,
      round,
      kpis: await Promise.all(kpis.map(async (kpi) => (await facts(ctx, kpi)).about)),
      viewers: game.viewers,
      rows: game.participants.map((id) => {
        const team = game.kind === "teams" ? state.teams.get(id) : undefined;
        const members = game.kind === "teams" ? (team?.members ?? []) : [id];
        return {
          id,
          name: team?.name ?? names.get(id) ?? "",
          members,
          lead: team?.leadId ?? null,
          byKpi: sums.map((sum) => pointsOf(sum, members, span)),
        };
      }),
    };
  }

  async function targetResult(
    ctx: OrgContext,
    state: State,
    names: ReadonlyMap<string, string>,
    target: Target,
    kpi: Kpi,
    span: Span,
  ): Promise<TargetResult> {
    const sum = await tally(ctx, kpi, state);
    return {
      name: target.name,
      badge: target.badge,
      unit: target.unit,
      kpi: (await facts(ctx, kpi)).about,
      rows: target.entries.map(({ node, amount }) => {
        // The company counts everything, also of people who left it.
        const members =
          node === "company"
            ? [...new Set([...membersOf(state, node), ...sum.keys()])]
            : membersOf(state, node);
        return {
          node,
          name: nameOf(state, names, node),
          members,
          goal: amount,
          achieved: pointsOf(sum, members, span),
        };
      }),
    };
  }

  const keep = (
    tx: Transaction,
    ctx: OrgContext,
    kind: KeptResult["kind"],
    sourceId: string,
    span: Span,
    data: GameResult | TargetResult,
  ) =>
    tx.execute(sql`INSERT INTO motivator_results
        (organization_id, kind, source_id, from_day, to_day, data)
      VALUES (${ctx.orgId}, ${kind}, ${sourceId}, ${span.from}, ${span.to}, ${json(data)})
      ON CONFLICT (organization_id, source_id, from_day) DO NOTHING`);

  /** Keeps the numbers of every round and period that is over. Can be repeated safely. */
  async function freezeDue(ctx: OrgContext): Promise<void> {
    const state = await load(ctx);
    if (!state.enabled) return;
    const over = state.games.flatMap((game) =>
      roundsOf(game).flatMap((span, index) =>
        span.to < state.today || game.endedOn ? [{ game, span, round: index + 1 }] : [],
      ),
    );
    const kept = over.length
      ? await withOrg(ctx, async (tx) =>
          rowsOf(
            await tx.execute(sql`SELECT source_id, from_day::text AS first_day
              FROM motivator_results WHERE organization_id = ${ctx.orgId} AND source_id IN ${listOf(
                over.map(({ game }) => game.id),
              )}`),
          ),
        )
      : [];
    const known = new Set(kept.map((row) => `${row.source_id} ${row.first_day}`));
    const games = over.filter(({ game, span }) => !known.has(`${game.id} ${span.from}`));
    const targets = state.targets.flatMap((target) => {
      const kpi = state.kpis.get(target.kpiId);
      const spans: Span[] = [];
      for (let from = target.nextFrom; spans.length < CATCH_UP; ) {
        const span = periodOf(target.unit, from, state.fiscalYear);
        if (span.to >= state.today) break;
        spans.push(span);
        from = addDays(span.to, 1);
      }
      return kpi && spans.length ? [{ target, kpi, spans }] : [];
    });
    if (!games.length && !targets.length) return;
    const names = await userNameMap(ctx);
    for (const { game, span, round } of games) {
      const data = await gameResult(ctx, state, names, game, span, round);
      await withOrg(ctx, (tx) => keep(tx, ctx, "game", game.id, span, data));
    }
    for (const { target, kpi, spans } of targets) {
      const results = await Promise.all(
        spans.map((span) => targetResult(ctx, state, names, target, kpi, span)),
      );
      await withOrg(ctx, async (tx) => {
        for (const [index, span] of spans.entries())
          await keep(tx, ctx, "target", target.id, span, results[index] as TargetResult);
        await tx.execute(sql`UPDATE motivator_targets
          SET next_from = greatest(next_from, ${addDays(spans.at(-1)?.to ?? "", 1)}::date)
          WHERE organization_id = ${ctx.orgId} AND id = ${target.id}`);
      });
    }
  }

  // ---- Reading

  /** Whether an entry is about the person: themselves, a team of theirs or their own role. */
  const isAbout = (state: State, userId: string, node: string): boolean => {
    const [kind, id = ""] = node.split(":");
    if (kind === "user") return id === userId;
    if (kind === "team") {
      const team = state.teams.get(id);
      return team?.leadId === userId || Boolean(team?.members.includes(userId));
    }
    return kind === "company" || state.people.some((p) => p.id === userId && p.roleId === id);
  };
  /** A team shares its numbers with its members and its lead, like a game does. */
  const seesNode = (sight: Eyes, kpi: KpiFacts, node: string, members: string[], about: boolean) =>
    node.startsWith("team:") && about ? sight.seesFields(kpi) : sight.seesPeople(kpi, members);

  async function targetViews(
    ctx: OrgContext,
    state: State,
    sight: Eyes,
    manager: boolean,
    targets = state.targets,
  ): Promise<TargetView[]> {
    const names = await userNameMap(ctx);
    const views = await Promise.all(
      targets.map(async (target): Promise<TargetView[]> => {
        const kpi = state.kpis.get(target.kpiId);
        if (!kpi) return [];
        const span = periodOf(target.unit, state.today, state.fiscalYear);
        const result = await targetResult(ctx, state, names, target, kpi, span);
        const rows = result.rows.flatMap(({ node, name, members, goal, achieved }) => {
          const about = isAbout(state, ctx.userId, node);
          const seen = seesNode(sight, result.kpi, node, members, about);
          if (!manager && !about && !seen) return [];
          return [
            {
              node,
              kind: node.split(":")[0] as NodeKind,
              name,
              goal,
              achieved: seen ? achieved : null,
              state: seen ? targetState(achieved, goal, span, state.today) : null,
            },
          ];
        });
        if (!rows.length) return [];
        const { name, id, unit, badge } = target;
        const { measure } = result.kpi;
        return [{ id, name, kpi: kpi.name, measure, unit, badge, ...span, rows }];
      }),
    );
    return views.flat();
  }

  const mayOpen = (
    state: State,
    userId: string,
    game: Pick<Game, "kind" | "participants" | "viewers">,
  ) =>
    game.viewers.includes(userId) ||
    (game.kind === "users"
      ? game.participants.includes(userId)
      : game.participants.some((id) => isAbout(state, userId, `team:${id}`)));

  /**
   * Whom a channel is shared with. Managers can change every channel but open only those: it shows
   * what its author may see, which can be more than they may.
   */
  const mayWatch = (channel: Channel, userId: string) =>
    channel.everyone || channel.sharedBy === userId || channel.viewers.includes(userId);

  const line = (game: Game, today: string): GameLine => ({
    id: game.id,
    name: game.name,
    description: game.description,
    kind: game.kind,
    state: gameState(game, today),
    from: game.from,
    to: roundsOf(game).at(-1)?.to ?? game.to,
    rounds: roundsOf(game).length,
  });

  async function opened(ctx: OrgContext) {
    const [state, access, manager] = await Promise.all([
      load(ctx),
      getAccessSnapshot(ctx),
      manages(ctx),
    ]);
    return { state, manager, sight: eyes(ctx, access) };
  }

  async function homeOf(
    ctx: OrgContext,
    { state, manager, sight }: Awaited<ReturnType<typeof opened>>,
  ) {
    if (!state.enabled)
      return {
        enabled: false,
        manages: manager,
        today: state.today,
        currency: "",
        targets: [],
        games: [],
        channels: [],
      };
    return {
      enabled: true,
      manages: manager,
      today: state.today,
      currency: (await system(ctx).getHomeCurrency()).isoCode,
      targets: await targetViews(ctx, state, sight, manager),
      games: state.games
        .filter((game) => manager || mayOpen(state, ctx.userId, game))
        .map((game) => line(game, state.today)),
      channels: state.channels
        .filter((channel) => mayWatch(channel, ctx.userId))
        .map(({ id, name }) => ({ id, name })),
    };
  }

  /** Targets and games of the signed-in person. */
  const home = async (ctx: OrgContext): Promise<MotivatorHome> => homeOf(ctx, await opened(ctx));

  /** Everything the administrators' page shows. */
  async function setup(ctx: OrgContext): Promise<MotivatorSetup> {
    const found = await opened(ctx);
    if (!found.manager) throw denied();
    const { state } = found;
    return {
      ...(await homeOf(ctx, found)),
      kpis: await Promise.all(
        [...state.kpis.values()].map(async (kpi) => {
          const { about, usable } = await facts(ctx, kpi);
          return { ...kpi, measure: about.measure, broken: !usable };
        }),
      ),
      goals: state.targets.map(({ nextFrom: _nextFrom, ...target }) => target),
      teams: [...state.teams.values()],
      plans: state.games.map((game) => ({ ...game, state: gameState(game, state.today) })),
      screens: state.channels,
      people: state.people,
      roles: state.roles.map(({ id, name }) => ({ id, name })),
    };
  }

  function standings(
    data: Pick<GameResult, "kpis" | "game" | "rows">,
    userId: string,
    sight: Eyes,
  ): Standing[] {
    const open = data.kpis.every(sight.seesFields);
    return ranked(data.rows.map((row) => ({ ...row, points: addUp(row.byKpi) }))).map((row) => {
      const own = row.lead === userId || row.members.includes(userId);
      return {
        id: row.id,
        name: row.name,
        rank: row.rank,
        points: open ? row.points : null,
        byKpi:
          open && (own || data.kpis.every((kpi) => sight.seesPeople(kpi, row.members)))
            ? row.byKpi
            : null,
        own,
      };
    });
  }

  /** One game with the standings of every round that has started. */
  async function game(ctx: OrgContext, id: string): Promise<GameView> {
    requireId(id);
    const { state, manager, sight } = await opened(ctx);
    const found = state.games.find((one) => one.id === id);
    if (!state.enabled || !found || !(manager || mayOpen(state, ctx.userId, found)))
      throw new NotFoundError();
    return gameView(ctx, state, sight, found);
  }

  async function gameView(
    ctx: OrgContext,
    state: State,
    sight: Eyes,
    found: Game,
  ): Promise<GameView> {
    const kept = new Map(
      (
        await withOrg(ctx, (tx) =>
          readResults(tx, ctx.orgId, sql`AND source_id = ${found.id}::uuid`),
        )
      ).map((result) => [result.from, result]),
    );
    const names = await userNameMap(ctx);
    const rounds: { span: Span; data: GameResult; running: boolean }[] = [];
    for (const [index, span] of roundsOf(found).entries()) {
      if (span.from > state.today) break;
      const result = kept.get(span.from);
      rounds.push({
        span: result ? { from: result.from, to: result.to } : span,
        running: !result && span.to >= state.today,
        data: result
          ? (result.data as GameResult)
          : await gameResult(ctx, state, names, found, span, index + 1),
      });
    }
    const last = rounds.at(-1)?.data;
    const kpis =
      last?.kpis ??
      (
        await Promise.all(
          found.kpis.flatMap((one) => state.kpis.get(one) ?? []).map((kpi) => facts(ctx, kpi)),
        )
      ).map(({ about }) => about);
    const total = last && {
      ...last,
      // A measure whose name or number changed between rounds adds up by its place in the points.
      rows: last.rows.map((row) => ({
        ...row,
        byKpi: kpis.map((kpi) =>
          addUp(
            rounds.map(({ data }) => {
              const place = data.kpis.findIndex((one) => one.id === kpi.id);
              return data.rows.find((one) => one.id === row.id)?.byKpi[place] ?? 0;
            }),
          ),
        ),
      })),
    };
    return {
      ...line(found, state.today),
      kpis: kpis.map(({ id: kpiId, name, measure }) => ({ id: kpiId, name, measure })),
      played: rounds
        .map(({ span, data, running }) => ({
          ...span,
          round: data.round,
          running,
          rows: standings(data, ctx.userId, sight),
        }))
        .reverse(),
      overall: total && rounds.length > 1 ? standings(total, ctx.userId, sight) : [],
    };
  }

  /** Badges and trophies the viewer may know about, the newest first. */
  async function achievements(ctx: OrgContext): Promise<Achievement[]> {
    const { state, manager, sight } = await opened(ctx);
    if (!state.enabled) return [];
    const results = await withOrg(ctx, (tx) => readResults(tx, ctx.orgId));
    return results.flatMap(({ kind, from, to, data }): Achievement[] => {
      if (kind === "target") {
        const result = data as TargetResult;
        return result.rows.flatMap((row) => {
          const about = isAbout(state, ctx.userId, row.node);
          const seen = seesNode(sight, result.kpi, row.node, row.members, about);
          if (row.achieved < row.goal || !(manager || about || seen)) return [];
          return [
            {
              kind: "badge",
              name: result.name,
              badge: result.badge,
              round: null,
              node: row.node,
              holder: row.name,
              points: seen ? row.achieved : null,
              measure: result.kpi.measure,
              from,
              to,
            },
          ];
        });
      }
      const result = data as GameResult;
      const took = result.rows.some(
        (row) => row.lead === ctx.userId || row.members.includes(ctx.userId),
      );
      if (!(manager || took || result.viewers.includes(ctx.userId))) return [];
      return standings(result, ctx.userId, sight).flatMap((row, index) => {
        const points = addUp(result.rows.find((one) => one.id === row.id)?.byKpi ?? []);
        // A round without points has no winner.
        if (row.rank !== 1 || points <= 0 || index >= result.rows.length) return [];
        return [
          {
            kind: "trophy",
            name: result.name,
            badge: null,
            round: result.round,
            node: `${result.game === "teams" ? "team" : "user"}:${row.id}`,
            holder: row.name,
            points: row.points,
            measure: result.kpis.length === 1 ? (result.kpis[0]?.measure ?? "points") : "points",
            from,
            to,
          },
        ];
      });
    });
  }

  /** A measure over the last periods and by person, for administrators of the area. */
  async function kpiView(ctx: OrgContext, id: string, unit: TargetUnit): Promise<KpiView> {
    requireId(id);
    const { state, manager, sight } = await opened(ctx);
    if (!manager) throw denied();
    const kpi = state.kpis.get(id);
    if (!kpi) throw new NotFoundError();
    const { about } = await facts(ctx, kpi);
    if (!sight.seesFields(about)) throw new ForbiddenError(undefined, "field_forbidden");
    return measured(ctx, state, sight, kpi, about, unit);
  }

  async function measured(
    ctx: OrgContext,
    state: State,
    sight: Eyes,
    kpi: Kpi,
    about: KpiFacts,
    unit: TargetUnit,
  ): Promise<KpiView> {
    const [sum, names] = await Promise.all([tally(ctx, kpi, state), userNameMap(ctx)]);
    const users = [...sum.keys()].filter((user) => sight.seesPeople(about, [user]));
    const spans: Span[] = [];
    for (let day = state.today; spans.length < TREND; ) {
      const span = periodOf(unit, day, state.fiscalYear);
      spans.unshift(span);
      day = addDays(span.from, -1);
    }
    const trend = spans.map((span) => ({ ...span, points: pointsOf(sum, users, span) }));
    const [last, span] = spans.slice(-2) as [Span, Span];
    return {
      measure: about.measure,
      trend,
      change: changeOf(trend.at(-2)?.points ?? 0, trend.at(-1)?.points ?? 0),
      users: ranked(
        users.map((user) => ({
          id: user,
          name: names.get(user) ?? "",
          points: pointsOf(sum, [user], span),
        })),
      )
        .filter((row) => row.points !== 0)
        .map(({ rank: _rank, ...row }) => ({
          ...row,
          change: changeOf(pointsOf(sum, [row.id], last), row.points),
        })),
      partial: users.length < sum.size,
    };
  }

  /**
   * A channel as the people it is shared with see it: the same for all of them, with the numbers
   * that its author may see now. A source that was deleted leaves the channel.
   */
  async function channel(ctx: OrgContext, id: string): Promise<ChannelView> {
    requireId(id);
    const state = await load(ctx);
    const found = state.channels.find((one) => one.id === id);
    if (!state.enabled || !found || !mayWatch(found, ctx.userId)) throw new NotFoundError();
    const author: OrgContext = {
      ...ctx,
      userId: found.sharedBy,
      role: "member",
      accessVersion: undefined,
    };
    const here = state.people.some((person) => person.id === found.sharedBy);
    const sight = here ? eyes(author, await getAccessSnapshot(author)) : BLIND;
    const slides = await Promise.all(
      found.slides.map(({ kind, id: source, unit, seconds }) =>
        slideView(author, state, sight, { kind, id: source, unit, seconds }),
      ),
    );
    return {
      id: found.id,
      name: found.name,
      currency: (await system(ctx).getHomeCurrency()).isoCode,
      at: now().toISOString(),
      slides: slides.filter((slide) => slide !== null),
    };
  }

  async function slideView(
    author: OrgContext,
    state: State,
    sight: Eyes,
    { kind, id, unit, seconds }: SlideInput,
  ): Promise<SlideView | null> {
    if (kind === "target") {
      const targets = state.targets.filter((one) => one.id === id);
      const [target] = await targetViews(author, state, sight, true, targets);
      return target ? { kind, seconds, name: target.name, target } : null;
    }
    if (kind === "game") {
      const found = state.games.find((one) => one.id === id);
      if (!found) return null;
      const view = await gameView(author, state, sight, found);
      const [played] = view.played;
      return {
        ...{ kind, seconds, name: view.name },
        game: {
          ...{ kind: view.kind, state: view.state, from: view.from, to: view.to },
          rounds: view.rounds,
          round: played ? { number: played.round, from: played.from, to: played.to } : null,
          measure: view.kpis.length === 1 ? (view.kpis[0]?.measure ?? "points") : "points",
          rows: (played?.rows ?? []).map((row) => ({
            ...{ id: row.id, name: row.name, rank: row.rank, points: row.points },
          })),
        },
      };
    }
    const kpi = state.kpis.get(id);
    if (!kpi || !unit) return null;
    const { about } = await facts(author, kpi);
    const view = sight.seesFields(about)
      ? await measured(author, state, sight, kpi, about, unit)
      : null;
    return { kind, seconds, name: kpi.name, unit, view };
  }

  /** Modules a measure can count, with the fields the person may use. */
  async function modules(ctx: OrgContext): Promise<KpiModule[]> {
    if (!(await manages(ctx))) throw denied();
    const access = await getAccessSnapshot(ctx);
    const store = await recordStoreOf(ctx);
    const found: KpiModule[] = [];
    for (const module of store.modules.keys()) {
      const catalogue = catalogueNameOf(module);
      if (!bundleOf(module) || !can(access, catalogue, "view")) continue;
      const fields = (await fieldsOf(ctx, module)).filter(
        (field) => fieldAccess(access, catalogue, field.apiName) !== "hidden",
      );
      if (fields.some((one) => one.apiName === "Owner") && fields.some(isReportDate))
        found.push({ module, fields });
    }
    return found;
  }

  // ---- Changing

  async function setEnabled(ctx: OrgContext, enabled: boolean): Promise<void> {
    if (!(await manages(ctx))) throw denied();
    const { today } = await load(ctx);
    await withOrg(ctx, async (tx) => {
      const { rows } = await tx.execute(sql`
        INSERT INTO motivator_settings (organization_id, enabled, updated_by)
        VALUES (${ctx.orgId}, ${enabled}, ${ctx.userId})
        ON CONFLICT (organization_id) DO UPDATE SET enabled = excluded.enabled,
          updated_by = excluded.updated_by, updated_at = now()
        WHERE motivator_settings.enabled <> excluded.enabled RETURNING enabled`);
      // Nothing was counted while the area was off, so no badges are given for that time.
      if (rows.length && enabled)
        await tx.execute(sql`UPDATE motivator_targets SET next_from = greatest(next_from, ${today}::date)
          WHERE organization_id = ${ctx.orgId}`);
    });
  }

  /**
   * One change at a time in an organization, checked against what is stored. What was over before
   * the change is kept first, so new rules never touch old results.
   */
  async function change<T>(
    ctx: OrgContext,
    work: (tx: Transaction, state: State) => Promise<T>,
  ): Promise<T> {
    if (!(await manages(ctx))) throw denied();
    await freezeDue(ctx);
    try {
      return await withOrg(ctx, async (tx) => {
        const locked = await tx.execute(sql`SELECT enabled FROM motivator_settings
          WHERE organization_id = ${ctx.orgId} FOR UPDATE`);
        if (rowsOf(locked)[0]?.enabled !== true)
          throw new ConflictError(errorText("motivatorOff", "Motivator is switched off."));
        return work(tx, await read(tx, ctx.orgId, now()));
      });
    } catch (error) {
      if (isUnique(error)) throw problem("name", "taken");
      throw error;
    }
  }
  const unfinished = (state: State) =>
    state.games.filter((one) => gameState(one, state.today) !== "completed");
  const requireRoom = (count: number, most: number) => {
    if (count >= most) throw problem("limit", "limit");
  };
  const existing = <T extends { id: string }>(rows: Iterable<T>, id: string): T => {
    for (const row of rows) if (row.id === id) return row;
    throw new NotFoundError();
  };
  const inUse = (names: readonly string[]) =>
    new ConflictError(
      errorText("motivatorInUse", `Still in use: ${names.join(", ")}.`, {
        names: names.slice(0, 5).join(", "),
      }),
    );

  async function saveKpi(ctx: OrgContext, id: string | null, raw: KpiInput): Promise<string> {
    const input: KpiInput = parseInput(kpiInputSchema, raw);
    const own = (await modules(ctx)).find((one) => one.module === input.module);
    if (!own) throw problem("module", "required");
    const fields = new Map(own.fields.map((field) => [field.apiName, field]));
    const fits = (name: string, test: (field: FieldDefinition) => boolean) => {
      const field = fields.get(name);
      return field !== undefined && test(field);
    };
    if (!fits(input.timeField, isReportDate)) throw problem("timeField", "required");
    if (!fits(input.recipient, isRecipientField)) throw problem("recipient", "required");
    if (input.points.kind === "field" && !fits(input.points.field, isReportNumber))
      throw problem("points", "required");
    if (input.criteria) {
      try {
        validateCriteria(input.criteria, fields);
      } catch {
        throw problem("criteria", "invalid");
      }
      // The numbers are the same for everyone, so nobody is "the current user".
      if (JSON.stringify(input.criteria).includes('"CURRENTUSER"'))
        throw problem("criteria", "current_user");
    }
    return change(ctx, async (tx, state) => {
      if (!id) requireRoom(state.kpis.size, MOTIVATOR_LIMITS.kpis);
      else {
        const { name: _name, id: _id, ...before } = existing(state.kpis.values(), id);
        const { name: _next, ...after } = input;
        const same = (["module", "timeField", "recipient", "criteria", "points"] as const).every(
          (key) => canonical(before[key]) === canonical(after[key]),
        );
        const busy = unfinished(state).filter(
          (one) => one.kpis.includes(id) && gameState(one, state.today) === "running",
        );
        // Points of a running game must not change their meaning under the players.
        if (!same && busy.length) throw inUse(busy.map((one) => one.name));
      }
      const { rows } = await tx.execute(
        id
          ? sql`UPDATE motivator_kpis SET name = ${input.name}, module = ${input.module},
              time_field = ${input.timeField}, recipient = ${input.recipient},
              criteria = ${json(input.criteria)}, points = ${json(input.points)},
              updated_by = ${ctx.userId}
            WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING id`
          : sql`INSERT INTO motivator_kpis (organization_id, name, module, time_field, recipient,
              criteria, points, updated_by)
            VALUES (${ctx.orgId}, ${input.name}, ${input.module}, ${input.timeField},
              ${input.recipient}, ${json(input.criteria)}, ${json(input.points)}, ${ctx.userId})
            RETURNING id`,
      );
      return String(rows[0]?.id);
    });
  }

  /** Takes its targets along and leaves the games; a game cannot lose its only measure. */
  const removeKpi = (ctx: OrgContext, id: string) =>
    change(ctx, async (tx, state) => {
      const kpi = existing(state.kpis.values(), id);
      const games = unfinished(state).filter((one) => one.kpis.includes(id));
      const only = games.filter((one) => one.kpis.length === 1);
      if (only.length) throw inUse(only.map((one) => one.name));
      for (const one of games)
        await tx.execute(sql`UPDATE motivator_games
          SET kpis = ${json(one.kpis.filter((kpiId) => kpiId !== id))}
          WHERE organization_id = ${ctx.orgId} AND id = ${one.id}`);
      await tx.execute(sql`DELETE FROM motivator_kpis
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return kpi.name;
    });

  async function saveTarget(ctx: OrgContext, id: string | null, raw: TargetInput): Promise<string> {
    const input: TargetInput = parseInput(targetInputSchema, raw);
    return change(ctx, async (tx, state) => {
      if (!id) requireRoom(state.targets.length, MOTIVATOR_LIMITS.targets);
      const before = id ? existing(state.targets, id) : null;
      if (!state.kpis.has(input.kpiId)) throw problem("kpiId", "required");
      const nodes = input.entries.map((entry) => entry.node);
      if (new Set(nodes).size < nodes.length) throw problem("entries", "twice");
      const known = new Set([
        "company",
        ...state.people.map((person) => `user:${person.id}`),
        ...state.roles.map((role) => `role:${role.id}`),
        ...[...state.teams.keys()].map((team) => `team:${team}`),
      ]);
      if (nodes.some((node) => !known.has(node))) throw problem("entries", "required");
      // Another length starts its own series; the running period counts from its first day.
      const from =
        before?.unit === input.unit
          ? before.nextFrom
          : periodOf(input.unit, state.today, state.fiscalYear).from;
      const { rows } = await tx.execute(
        id
          ? sql`UPDATE motivator_targets SET name = ${input.name}, kpi_id = ${input.kpiId},
              unit = ${input.unit}, badge = ${input.badge}, entries = ${json(input.entries)},
              next_from = ${from}, updated_by = ${ctx.userId}
            WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING id`
          : sql`INSERT INTO motivator_targets
              (organization_id, name, kpi_id, unit, badge, entries, next_from, updated_by)
            VALUES (${ctx.orgId}, ${input.name}, ${input.kpiId}, ${input.unit}, ${input.badge},
              ${json(input.entries)}, ${from}, ${ctx.userId}) RETURNING id`,
      );
      return String(rows[0]?.id);
    });
  }
  const removeTarget = (ctx: OrgContext, id: string) =>
    change(ctx, async (tx, state) => {
      const target = existing(state.targets, id);
      await tx.execute(sql`DELETE FROM motivator_targets
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return target.name;
    });

  /** Nobody plays for two teams of one game. */
  const requireOneTeamEach = (teams: readonly Team[], path: string) => {
    const seen = new Set<string>();
    for (const member of teams.flatMap((team) => team.members)) {
      if (seen.has(member)) throw problem(path, "two_teams");
      seen.add(member);
    }
  };

  async function saveTeam(ctx: OrgContext, id: string | null, raw: TeamInput): Promise<string> {
    const input: TeamInput = parseInput(teamInputSchema, raw);
    return change(ctx, async (tx, state) => {
      if (!id) requireRoom(state.teams.size, MOTIVATOR_LIMITS.teams);
      const before = id ? existing(state.teams.values(), id) : null;
      const people = new Set(state.people.map((person) => person.id));
      const { leadId, members } = input;
      // Who left the organization can stay in a team they were in, so it can still be saved.
      if (members.some((user) => !people.has(user) && !before?.members.includes(user)))
        throw problem("members", "required");
      if (leadId && !people.has(leadId) && before?.leadId !== leadId)
        throw problem("leadId", "required");
      if (leadId && members.includes(leadId)) throw problem("leadId", "lead_member");
      if (id) {
        const games = unfinished(state).filter(
          (one) => one.kind === "teams" && one.participants.includes(id),
        );
        const next = new Map(state.teams).set(id, { id, ...input });
        for (const one of games)
          requireOneTeamEach(
            one.participants.flatMap((team) => next.get(team) ?? []),
            "members",
          );
      }
      const { rows } = await tx.execute(
        id
          ? sql`UPDATE motivator_teams SET name = ${input.name}, lead_id = ${leadId},
              members = ${json(members)}, updated_by = ${ctx.userId}
            WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING id`
          : sql`INSERT INTO motivator_teams (organization_id, name, lead_id, members, updated_by)
            VALUES (${ctx.orgId}, ${input.name}, ${leadId}, ${json(members)}, ${ctx.userId})
            RETURNING id`,
      );
      return String(rows[0]?.id);
    });
  }
  const removeTeam = (ctx: OrgContext, id: string) =>
    change(ctx, async (tx, state) => {
      const team = existing(state.teams.values(), id);
      const users = [
        ...unfinished(state).filter((one) => one.kind === "teams" && one.participants.includes(id)),
        ...state.targets.filter((target) =>
          target.entries.some((entry) => entry.node === `team:${id}`),
        ),
      ];
      if (users.length) throw inUse(users.map((one) => one.name));
      await tx.execute(sql`DELETE FROM motivator_teams
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return team.name;
    });

  /** A game can be changed until it starts. */
  async function saveGame(ctx: OrgContext, id: string | null, raw: GameInput): Promise<string> {
    const input: GameInput = parseInput(gameInputSchema, raw);
    return change(ctx, async (tx, state) => {
      const before = id ? existing(state.games, id) : null;
      if (before && gameState(before, state.today) !== "upcoming") throw started();
      if (input.to < input.from) throw problem("to", "before_start");
      if (input.from < state.today) throw problem("from", "past");
      if (!roundsFit(input)) throw problem("repeat", "overlap");
      if (input.kpis.some((kpi) => !state.kpis.has(kpi))) throw problem("kpis", "required");
      if (!before) requireRoom(unfinished(state).length, MOTIVATOR_LIMITS.runningGames);
      const people = new Set(state.people.map((person) => person.id));
      if (input.viewers.some((user) => !people.has(user))) throw problem("viewers", "required");
      if (input.kind === "users") {
        if (input.participants.some((user) => !people.has(user)))
          throw problem("participants", "required");
      } else {
        const teams = input.participants.flatMap((team) => state.teams.get(team) ?? []);
        if (teams.length < input.participants.length) throw problem("participants", "required");
        if (teams.length > MOTIVATOR_LIMITS.gameTeams) throw problem("participants", "limit");
        requireOneTeamEach(teams, "participants");
      }
      const { rows } = await tx.execute(
        id
          ? sql`UPDATE motivator_games SET name = ${input.name}, description = ${input.description},
              kind = ${input.kind}, kpis = ${json(input.kpis)},
              participants = ${json(input.participants)}, viewers = ${json(input.viewers)},
              from_day = ${input.from}, to_day = ${input.to},
              repeat_unit = ${input.repeat?.unit ?? null}, rounds = ${input.repeat?.rounds ?? 1},
              updated_by = ${ctx.userId}
            WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING id`
          : sql`INSERT INTO motivator_games (organization_id, name, description, kind, kpis,
              participants, viewers, from_day, to_day, repeat_unit, rounds, updated_by)
            VALUES (${ctx.orgId}, ${input.name}, ${input.description}, ${input.kind},
              ${json(input.kpis)}, ${json(input.participants)}, ${json(input.viewers)},
              ${input.from}, ${input.to}, ${input.repeat?.unit ?? null},
              ${input.repeat?.rounds ?? 1}, ${ctx.userId}) RETURNING id`,
      );
      return String(rows[0]?.id);
    });
  }
  const started = () =>
    new ConflictError(
      errorText("motivatorStarted", "The game has started or is over, so this is not possible."),
    );
  /** Today is the last day that counts; the standings are kept at once. */
  async function endGame(ctx: OrgContext, id: string): Promise<string> {
    const name = await change(ctx, async (tx, state) => {
      const found = existing(state.games, id);
      if (gameState(found, state.today) !== "running")
        throw new ConflictError(errorText("motivatorNotRunning", "The game is not running."));
      await tx.execute(sql`UPDATE motivator_games SET ended_on = ${state.today}
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return found.name;
    });
    await freezeDue(ctx);
    return name;
  }
  const removeGame = (ctx: OrgContext, id: string) =>
    change(ctx, async (tx, state) => {
      const found = existing(state.games, id);
      if (gameState(found, state.today) !== "upcoming") throw started();
      await tx.execute(sql`DELETE FROM motivator_games
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return found.name;
    });

  async function saveChannel(
    ctx: OrgContext,
    id: string | null,
    raw: ChannelInput,
  ): Promise<string> {
    const input: ChannelInput = parseInput(channelInputSchema, raw);
    return change(ctx, async (tx, state) => {
      if (!id) requireRoom(state.channels.length, MOTIVATOR_LIMITS.channels);
      const before = id ? existing(state.channels, id) : null;
      const known: Record<SlideInput["kind"], (source: string) => boolean> = {
        kpi: (source) => state.kpis.has(source),
        leaderboard: (source) => state.kpis.has(source),
        target: (source) => state.targets.some((one) => one.id === source),
        game: (source) => state.games.some((one) => one.id === source),
      };
      if (input.slides.some((slide) => !known[slide.kind](slide.id)))
        throw problem("slides", "required");
      const people = new Set(state.people.map((person) => person.id));
      // Who left the organization can stay in the list, so the channel can still be saved.
      if (input.viewers.some((user) => !people.has(user) && !before?.viewers.includes(user)))
        throw problem("viewers", "required");
      const { rows } = await tx.execute(
        id
          ? sql`UPDATE motivator_channels SET name = ${input.name}, slides = ${json(input.slides)},
              everyone = ${input.everyone}, viewers = ${json(input.viewers)},
              updated_by = ${ctx.userId}
            WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING id`
          : sql`INSERT INTO motivator_channels
              (organization_id, name, slides, everyone, viewers, updated_by)
            VALUES (${ctx.orgId}, ${input.name}, ${json(input.slides)}, ${input.everyone},
              ${json(input.viewers)}, ${ctx.userId}) RETURNING id`,
      );
      return String(rows[0]?.id);
    });
  }
  const removeChannel = (ctx: OrgContext, id: string) =>
    change(ctx, async (tx, state) => {
      const found = existing(state.channels, id);
      await tx.execute(sql`DELETE FROM motivator_channels
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return found.name;
    });

  return {
    home,
    channel,
    saveChannel,
    removeChannel,
    setup,
    game,
    achievements,
    kpiView,
    modules,
    freezeDue,
    setEnabled,
    saveKpi,
    removeKpi,
    saveTarget,
    removeTarget,
    saveTeam,
    removeTeam,
    saveGame,
    endGame,
    removeGame,
  };
}

/** JSON with sorted keys: the database gives them back in another order. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, part) =>
    part && typeof part === "object" && !Array.isArray(part)
      ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)))
      : part,
  );

export type MotivatorService = ReturnType<typeof createMotivatorService>;

/** Whether the area is switched on, for the menu. */
export async function motivatorEnabled(ctx: OrgContext): Promise<boolean> {
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute(sql`SELECT enabled FROM motivator_settings WHERE organization_id = ${ctx.orgId}`),
  );
  return rows[0]?.enabled === true;
}
