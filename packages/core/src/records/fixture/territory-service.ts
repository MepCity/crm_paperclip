import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { AccessLoader } from "../../access-gate";
import { criteriaProblem } from "../../automation/validate";
import type { InMemorySchemaCoordinator } from "../../customization/coordinator";
import {
  ConflictError,
  type ErrorText,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../errors";
import { systemOrgContext } from "../../tenancy";
import type { OrgContext } from "../../tenancy/types";
import { foldCase } from "../../text";
import type { FieldDefinition } from "../contract";
import { sameValue } from "../same-value";
import { isScorable } from "../scoring";
import {
  TERRITORY_LIMITS,
  TERRITORY_MODULES,
  TERRITORY_RULE_MODULES,
  type Territory,
  type TerritoryInput,
  type TerritoryRun,
  type TerritorySettings,
  type TerritorySwitches,
  territoriesAbove,
  territoryBranch,
  territorySchema,
} from "../territories";
import { createFixtureRecordService } from "./index";
import { fixtureSchemaCoordinator } from "./metadata-projection";
import { openRecordStore, readyStore } from "./open-store";
import type { FixtureStore } from "./store";
import { activeTerritories, RUN, SETTINGS } from "./territories";

type Problems = Record<string, ErrorText[]>;
const TEXTS = {
  territoryName: "Enter a name of at most {max} characters.",
  territoryNameTaken: "Another territory already has this name.",
  territoryDescription: "Enter a description of at most {max} characters.",
  territoryParent: "Choose a parent that is not the territory itself or one below it.",
  territoryPeople: "Choose members of this organization.",
  territoryRule: "Complete the conditions.",
  territoryCount: "You can have at most {max} territories.",
  territoryMissing: "Territory not found.",
  territoryStale: "Somebody else changed this territory. Open it again.",
  territoryUsed: "The territory is a member of these groups: {groups}. Remove it there first.",
  territoriesOff: "Territory management is not switched on.",
  territoriesStarted: "Territory management is already set up.",
  invalidChange: "This change is not possible.",
} as const;
const text = (key: keyof typeof TEXTS, values?: Record<string, string | number>) =>
  errorText(
    key,
    TEXTS[key].replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? "")),
    values,
  );

const CHUNK = 500;
const pause = () => new Promise<void>((resolve) => setImmediate(resolve));
const runningKey = Symbol.for("mepcity.records.territories.running");
const shared = globalThis as typeof globalThis & { [runningKey]?: Set<string> };
shared[runningKey] ??= new Set();
/** Organizations this process is running the rules for; its module copies share them. */
const running = shared[runningKey];

function schemaProblems(issues: readonly z.core.$ZodIssue[]): Problems {
  const problems: Problems = {};
  for (const { path } of issues) {
    const [part, module] = path.map(String);
    if (part === "name") problems.name = [text("territoryName", { max: TERRITORY_LIMITS.name })];
    else if (part === "description")
      problems.description = [text("territoryDescription", { max: TERRITORY_LIMITS.description })];
    else if (part === "parentId") problems.parentId = [text("territoryParent")];
    else if (part === "managerId" || part === "memberIds")
      problems[part] = [text("territoryPeople")];
    else if (part === "rules") problems[`rules.${module ?? ""}`] = [text("territoryRule")];
    else problems.territory = [text("invalidChange")];
  }
  return problems;
}

export interface TerritoryPeople {
  members: readonly { userId: string; roleId: string }[];
  roles: readonly { id: string; name: string; parentRoleId: string | null }[];
}
export interface TerritoryOverview {
  settings: TerritorySettings | null;
  territories: readonly Territory[];
  run: TerritoryRun | null;
}

/**
 * The territories of one organization, for people who manage users (like roles and sharing). What
 * is saved here decides who sees which records: the database raises the organization's access
 * version in the same commit (migration 0218), so every right follows at once.
 */
export class TerritoryService {
  constructor(
    private readonly context: OrgContext,
    private readonly options: {
      access?: AccessLoader;
      schema?: InMemorySchemaCoordinator;
      people?: () => Promise<TerritoryPeople>;
      /** Throws when a change gives somebody more rights than the caller has. */
      guard?: (change: {
        before: readonly Territory[];
        after: readonly Territory[];
        moved: ReadonlySet<string>;
      }) => Promise<void>;
      /** Names of the groups a territory belongs to. */
      groupsWith?: (id: string) => Promise<readonly string[]>;
      /** The zone the organization counts its days in. */
      timeZone?: () => Promise<string>;
      now?: () => Date;
    } = {},
  ) {}

  private now = () => this.options.now?.() ?? new Date();

  private async open(): Promise<FixtureStore> {
    await openRecordStore(this.context, this.now);
    const store = readyStore(this.context, this.now);
    if (!store) throw new Error("Organization records are not open.");
    return store;
  }

  private async managed(): Promise<FixtureStore> {
    const { access } = this.options;
    if (access) {
      const snapshot = await access(this.context);
      if (snapshot.profileKind !== "administrator" && !snapshot.permissions.admin.userManagement)
        throw new ForbiddenError(undefined, "permission_denied");
    } else if (this.context.role !== "admin")
      throw new ForbiddenError(undefined, "permission_denied");
    return this.open();
  }

  private fields(store: FixtureStore, module: string): readonly FieldDefinition[] {
    const { metadata } = store.schema ?? this.options.schema ?? fixtureSchemaCoordinator();
    return metadata.readEffectiveSync(this.context.orgId, module).fields;
  }

  async overview(): Promise<TerritoryOverview> {
    const store = await this.managed();
    return {
      settings: store.territorySettings.get(SETTINGS) ?? null,
      territories: [...store.territories.values()],
      run: store.territoryRun.get(RUN) ?? null,
    };
  }

  /** What a rule of this module can ask about. */
  async ruleFields(module: string): Promise<readonly FieldDefinition[]> {
    return this.fields(await this.managed(), module).filter(isScorable);
  }

  /** Names for lists and filters, while territories are on. Everybody of the organization reads them. */
  async names(): Promise<{ id: string; name: string; parentId: string | null }[]> {
    const store = await this.open();
    return activeTerritories(store)
      ? [...store.territories.values()].map(({ id, name, parentId }) => ({ id, name, parentId }))
      : [];
  }

  /** First use: with nothing, or with one territory for every role. The choice stays. */
  async start(basis: "scratch" | "roles"): Promise<TerritorySettings> {
    const store = await this.managed();
    const people = basis === "roles" ? await this.options.people?.() : undefined;
    const settings = await this.change(store, async () => {
      if (store.territorySettings.has(SETTINGS))
        throw new ConflictError(text("territoriesStarted"));
      if (people) store.territories = fromRoles(people, this.stamp());
      return this.configure(store, {
        active: true,
        basis,
        leadRules: false,
        dealRules: false,
        rulesRevision: 1,
        leadsChangedAt: 1,
        dealsChangedAt: 1,
        former: {},
      });
    });
    this.go();
    return settings;
  }

  /**
   * Off hides the territories and ends every right they gave; the structure stays for later. On
   * again, records are worked out anew, because they changed meanwhile.
   */
  async activate(active: boolean): Promise<TerritorySettings> {
    const store = await this.managed();
    const settings = await this.change(store, async () => {
      const current = started(store);
      if (current.active === active) return current;
      const revision = current.rulesRevision + 1;
      if (active)
        store.territories = new Map(
          [...store.territories].map(([id, item]) => [id, { ...item, changedAt: revision }]),
        );
      return this.configure(store, {
        ...current,
        active,
        ...(active
          ? { rulesRevision: revision, leadsChangedAt: revision, dealsChangedAt: revision }
          : {}),
      });
    });
    this.go();
    return settings;
  }

  /** Whether leads and deals have rules of their own. */
  async switchRules(input: TerritorySwitches): Promise<TerritorySettings> {
    const store = await this.managed();
    const settings = await this.change(store, async () => {
      const current = active(store);
      const leads = current.leadRules !== (input.leadRules === true);
      const deals = current.dealRules !== (input.dealRules === true);
      if (!leads && !deals) return current;
      const revision = current.rulesRevision + 1;
      return this.configure(store, {
        ...current,
        leadRules: input.leadRules === true,
        dealRules: input.dealRules === true,
        rulesRevision: revision,
        ...(leads ? { leadsChangedAt: revision } : {}),
        ...(deals ? { dealsChangedAt: revision } : {}),
      });
    });
    this.go();
    return settings;
  }

  private async parse(store: FixtureStore, input: unknown, id?: string): Promise<TerritoryInput> {
    const result = territorySchema.safeParse(input);
    if (!result.success) throw new ValidationError(schemaProblems(result.error.issues));
    const { data } = result;
    const problems: Problems = {};
    if (
      data.parentId !== null &&
      (!store.territories.has(data.parentId) ||
        (id !== undefined && territoryBranch(store.territories.values(), id).has(data.parentId)))
    )
      problems.parentId = [text("territoryParent")];
    if (
      [...store.territories.values()].some(
        (other) => other.id !== id && foldCase(other.name) === foldCase(data.name),
      )
    )
      problems.name = [text("territoryNameTaken")];
    const current = id === undefined ? undefined : store.territories.get(id);
    const known =
      this.options.people && new Set((await this.options.people()).members.map((m) => m.userId));
    if (known) {
      if (data.managerId && !known.has(data.managerId) && data.managerId !== current?.managerId)
        problems.managerId = [text("territoryPeople")];
      // Somebody who left the organization gets nothing; saving leaves them out.
      if (data.memberIds.some((user) => !known.has(user) && !current?.memberIds.includes(user)))
        problems.memberIds = [text("territoryPeople")];
      data.memberIds = data.memberIds.filter((user) => known.has(user));
      if (data.managerId && !known.has(data.managerId)) data.managerId = null;
    }
    for (const module of TERRITORY_RULE_MODULES) {
      const criteria = data.rules[module];
      if (!criteria) continue;
      if (!criteria.rows.length) {
        data.rules[module] = null;
        continue;
      }
      const fields = new Map(
        this.fields(store, module)
          .filter(isScorable)
          .map((field) => [field.apiName, field]),
      );
      if (
        criteria.rows.some(({ field }) => !fields.has(field)) ||
        criteriaProblem(criteria, fields)
      )
        problems[`rules.${module}`] = [text("territoryRule")];
    }
    if (Object.keys(problems).length) throw new ValidationError(problems);
    return { ...data, memberIds: [...new Set(data.memberIds)] };
  }

  /** Creates a territory, or replaces `before` while it still has that revision. */
  async save(input: unknown, before?: { id: string; revision: number }): Promise<Territory> {
    const store = await this.managed();
    const saved = await this.change(store, async () => {
      const settings = active(store);
      const next = await this.parse(store, input, before?.id);
      const current = before && existing(store, before.id);
      if (current && current.revision !== before.revision)
        throw new ConflictError(text("territoryStale"));
      if (!current && store.territories.size >= TERRITORY_LIMITS.territories)
        throw new ValidationError({
          name: [text("territoryCount", { max: TERRITORY_LIMITS.territories })],
        });
      const stamp = this.stamp();
      const moved =
        !current || current.parentId !== next.parentId || !sameValue(current.rules, next.rules);
      const revision = settings.rulesRevision + (moved ? 1 : 0);
      const territory: Territory = {
        ...next,
        id: current?.id ?? randomUUID(),
        changedAt: moved ? revision : (current?.changedAt ?? revision),
        revision: (current?.revision ?? 0) + 1,
        createdBy: current?.createdBy ?? stamp.by,
        createdAt: current?.createdAt ?? stamp.at,
        updatedBy: stamp.by,
        updatedAt: stamp.at,
      };
      const territories = new Map(store.territories).set(territory.id, territory);
      store.territories = moved ? touched(territories, territory.id, revision) : territories;
      if (moved) this.configure(store, { ...settings, rulesRevision: revision });
      return territory;
    });
    this.go();
    return saved;
  }

  /** The territories below move to `parentId`, by default the parent of the deleted one. */
  async remove(id: string, parentId?: string | null): Promise<Territory> {
    const store = await this.managed();
    const groups = (await this.options.groupsWith?.(id)) ?? [];
    if (groups.length)
      throw new ConflictError(text("territoryUsed", { groups: groups.join(", ") }));
    const removed = await this.change(store, async () => {
      const settings = active(store);
      const territory = existing(store, id);
      const target = parentId === undefined ? territory.parentId : parentId;
      if (
        target !== null &&
        (!store.territories.has(target) ||
          territoryBranch(store.territories.values(), id).has(target))
      )
        throw new ValidationError({ parentId: [text("territoryParent")] });
      const revision = settings.rulesRevision + 1;
      let rest: ReadonlyMap<string, Territory> = new Map(store.territories);
      (rest as Map<string, Territory>).delete(id);
      for (const child of [...rest.values()].filter((item) => item.parentId === id))
        rest = touched(
          new Map(rest).set(child.id, { ...child, parentId: target }),
          child.id,
          revision,
        );
      store.territories = rest;
      this.configure(store, {
        ...settings,
        rulesRevision: revision,
        former: { ...settings.former, [id]: territory.name },
      });
      return territory;
    });
    this.go();
    return removed;
  }

  /** Runs the rules over the stored records again. Returns at once. */
  async run(): Promise<TerritoryRun> {
    const store = await this.managed();
    const run = await this.unit(store, async () => {
      active(store);
      const current = store.territoryRun.get(RUN);
      return current && !current.finishedAt ? current : this.started(store);
    });
    this.go();
    return run;
  }

  /** Resolves when the rules have run over all records; for tests and scripts. */
  async settled(): Promise<void> {
    await this.resume();
    while (running.has(this.context.orgId)) await pause();
  }

  private go(): void {
    void this.resume().catch((error) => console.error("Territory rules stopped", error));
  }

  /**
   * Runs changed rules over the stored records, also a run that a restart interrupted. For the
   * server itself, which calls it after a start and from time to time.
   */
  async resume(): Promise<void> {
    const { orgId } = this.context;
    if (running.has(orgId)) return;
    running.add(orgId);
    try {
      const store = await this.open();
      await this.followZone(store);
      for (;;) {
        const settings = activeTerritories(store);
        if (!settings) return;
        const run = store.territoryRun.get(RUN);
        if ((!run || run.finishedAt) && settings.rulesRevision <= (run?.settled ?? 0)) return;
        if (!run || run.finishedAt || run.rulesRevision !== settings.rulesRevision)
          await store.transact(() => {
            if (activeTerritories(store)) this.started(store);
          });
        await this.work(store);
      }
    } finally {
      running.delete(orgId);
    }
  }

  /** The rules read days in the organization's zone; with another one they can fit other records. */
  private async followZone(store: FixtureStore): Promise<void> {
    if (!activeTerritories(store)) return;
    const timeZone = await this.options.timeZone?.();
    if (!timeZone || activeTerritories(store)?.timeZone === timeZone) return;
    await this.unit(store, async () => {
      const settings = activeTerritories(store);
      if (!settings) return;
      const ruled = [...store.territories.values()].some(({ rules }) =>
        TERRITORY_RULE_MODULES.some((module) => rules[module]),
      );
      const revision = settings.rulesRevision + 1;
      if (ruled)
        store.territories = new Map(
          [...store.territories].map(([id, item]) => [id, { ...item, changedAt: revision }]),
        );
      this.configure(store, {
        ...settings,
        timeZone,
        ...(ruled
          ? { rulesRevision: revision, leadsChangedAt: revision, dealsChangedAt: revision }
          : {}),
      });
    });
  }

  /** In small commits with a pause after each: other people save and read in between. */
  private async work(store: FixtureStore): Promise<void> {
    const run = store.territoryRun.get(RUN);
    if (!run || run.finishedAt) return;
    const { orgId, fiscalYear } = this.context;
    const schema = store.schema ?? this.options.schema;
    // Locks and calculated fields of the records read days in the same zone as the rules.
    const timeZone = activeTerritories(store)?.timeZone;
    const system = {
      ...systemOrgContext(orgId),
      ...(timeZone ? { timeZone } : {}),
      ...(fiscalYear ? { fiscalYear } : {}),
    };
    const records = createFixtureRecordService(system, {
      system: true,
      source: "automation",
      actorName: "Territories",
      now: this.now,
      ...(schema ? { schema } : {}),
    });
    // Accounts first: contacts and deals follow them.
    const parts = TERRITORY_MODULES.flatMap((module) => {
      const ids = [...(store.modules.get(module)?.records.keys() ?? [])];
      return Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, index) => ({
        module,
        ids: ids.slice(index * CHUNK, (index + 1) * CHUNK),
      }));
    });
    const progress = (add: number, finished: boolean): boolean => {
      const now = store.territoryRun.get(RUN);
      // Changed rules or a switch-off meanwhile: `resume` looks what there is to do now.
      if (now?.id !== run.id || activeTerritories(store)?.rulesRevision !== run.rulesRevision)
        return false;
      putRun(store, {
        ...now,
        done: now.done + add,
        ...(finished ? { finishedAt: this.now().toISOString(), settled: run.rulesRevision } : {}),
      });
      return true;
    };
    for (const { module, ids } of parts) {
      const more = await this.unit(store, async () => {
        if (!progress(ids.length, false)) return false;
        await records.territories.settle(module, ids);
        return true;
      });
      if (!more) return;
      await pause();
    }
    await store.transact(() => progress(0, true));
  }

  private started(store: FixtureStore): TerritoryRun {
    const settled = store.territoryRun.get(RUN)?.settled ?? 0;
    return putRun(store, {
      id: randomUUID(),
      rulesRevision: active(store).rulesRevision,
      startedBy: this.context.userId,
      startedAt: this.now().toISOString(),
      done: 0,
      total: TERRITORY_MODULES.reduce(
        (sum, module) => sum + (store.modules.get(module)?.records.size ?? 0),
        0,
      ),
      finishedAt: null,
      settled,
    });
  }

  private stamp = () => ({ by: this.context.userId, at: this.now().toISOString() });
  private configure(store: FixtureStore, settings: TerritorySettings): TerritorySettings {
    store.territorySettings = new Map([[SETTINGS, settings]]);
    return settings;
  }
  /** A change of an administrator or a manager of users, whose own rights are its limit. */
  private change<T>(store: FixtureStore, work: () => Promise<T>): Promise<T> {
    return this.unit(store, async () => {
      const old = activeTerritories(store);
      const before = old ? store.territories : new Map<string, Territory>();
      const result = await work();
      const now = activeTerritories(store);
      if (now && this.options.guard)
        await this.options.guard({
          before: [...before.values()],
          after: [...store.territories.values()],
          moved: movedTerritories(before, store.territories, old, now),
        });
      return result;
    });
  }
  private unit<T>(store: FixtureStore, work: () => Promise<T>): Promise<T> {
    return store.startUnit(work) ?? work();
  }
}

/** Territories that can get other records by a change: those whose rules moved, and all above. */
function movedTerritories(
  before: ReadonlyMap<string, Territory>,
  after: ReadonlyMap<string, Territory>,
  old: TerritorySettings | undefined,
  now: TerritorySettings,
): ReadonlySet<string> {
  if (old?.leadsChangedAt !== now.leadsChangedAt || old.dealsChangedAt !== now.dealsChangedAt)
    return new Set([...before.keys(), ...after.keys()]);
  const moved = new Set<string>();
  for (const id of new Set([...before.keys(), ...after.keys()]))
    if (before.get(id)?.changedAt !== after.get(id)?.changedAt)
      for (const nodes of [before, after])
        for (const one of [id, ...territoriesAbove(nodes, id).map((node) => node.id)])
          moved.add(one);
  return moved;
}

/** Everything below `id` depends on its rule too. */
function touched(
  territories: ReadonlyMap<string, Territory>,
  id: string,
  revision: number,
): ReadonlyMap<string, Territory> {
  const branch = territoryBranch(territories.values(), id);
  return new Map(
    [...territories].map(([key, item]) => [
      key,
      branch.has(key) ? { ...item, changedAt: revision } : item,
    ]),
  );
}

/** A territory for every role, with its people; the only holder of a role with others manages. */
function fromRoles(
  { roles, members }: TerritoryPeople,
  { by, at }: { by: string; at: string },
): ReadonlyMap<string, Territory> {
  const ids = new Map(roles.map(({ id }) => [id, randomUUID()]));
  const taken = new Set<string>();
  return new Map(
    roles.slice(0, TERRITORY_LIMITS.territories).map((role) => {
      const holders = members.filter(({ roleId }) => roleId === role.id).map((m) => m.userId);
      const leads = roles.some(({ parentRoleId }) => parentRoleId === role.id);
      const id = ids.get(role.id) as string;
      let name = role.name.slice(0, TERRITORY_LIMITS.name - 5);
      for (let count = 2; taken.has(foldCase(name)); count++) name = `${role.name} ${count}`;
      taken.add(foldCase(name));
      return [
        id,
        {
          id,
          name,
          description: "",
          parentId: (role.parentRoleId && ids.get(role.parentRoleId)) || null,
          managerId: leads && holders.length === 1 ? (holders[0] ?? null) : null,
          memberIds: holders,
          permission: "read",
          rules: { Accounts: null, Leads: null, Deals: null },
          changedAt: 1,
          revision: 1,
          createdBy: by,
          createdAt: at,
          updatedBy: by,
          updatedAt: at,
        },
      ];
    }),
  );
}

function started(store: FixtureStore): TerritorySettings {
  const settings = store.territorySettings.get(SETTINGS);
  if (!settings) throw new ConflictError(text("territoriesOff"));
  return settings;
}
function active(store: FixtureStore): TerritorySettings {
  const settings = started(store);
  if (!settings.active) throw new ConflictError(text("territoriesOff"));
  return settings;
}
function existing(store: FixtureStore, id: string): Territory {
  const territory = store.territories.get(id);
  if (!territory) throw new NotFoundError(text("territoryMissing"));
  return territory;
}
function putRun(store: FixtureStore, run: TerritoryRun): TerritoryRun {
  store.territoryRun = new Map([[RUN, run]]);
  return run;
}
