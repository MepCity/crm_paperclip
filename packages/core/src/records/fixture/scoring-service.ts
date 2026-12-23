import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { type AccessLoader, adminPermitted } from "../../access-gate";
import { criteriaProblem } from "../../automation/validate";
import type { CustomizationField, LayoutDefinition } from "../../customization/types";
import {
  ConflictError,
  type ErrorText,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../errors";
import { DEFAULT_ORGANIZATION_TIME_ZONE } from "../../format";
import type { OrgContext } from "../../tenancy/types";
import { foldCase } from "../../text";
import type { RecordData } from "../contract";
import { SYSTEM_FIELD_PREFIX } from "../currencies";
import { canonicalJson } from "../same-value";
import {
  isScorable,
  isStored,
  MAX_ACTIVE_RULES_PER_MODULE,
  MAX_RULES_PER_MODULE,
  PEOPLE_MODULES,
  SCORE_FIELDS,
  type ScoringModule,
  type ScoringRule,
  type ScoringRuleInput,
  scoringRuleSchema,
  TOUCH_POINT_FIELDS,
} from "../scoring";
import { fixtureSchemaCoordinator } from "./metadata-projection";
import { openRecordStore, readyStore } from "./open-store";
import {
  SIGNAL_MODULES,
  scored,
  settleScores,
  signalCounts,
  submissionsOf,
  withRaisedSignals,
} from "./scoring";
import type { FixtureStore } from "./store";

type Problems = Record<string, ErrorText[]>;

const TEXTS = {
  scoringName: "Enter a name of at most 25 characters.",
  scoringNameTaken: "Another scoring rule already has this name.",
  scoringPoints: "Enter whole points from -100 to 100, but not 0.",
  scoringRulesMissing: "Add at least one field rule or signal rule.",
  scoringCriteria: "Complete the conditions of this rule.",
  scoringCalculated:
    "Formula and rollup fields and scores cannot give points: they can change without the record.",
  scoringCriteriaLimit: "A scoring rule can have at most 30 conditions.",
  scoringRepeated: "The same conditions are already used in this scoring rule.",
  scoringSignalsPeople: "Only leads and contacts have signals.",
  scoringLimit: "A module can have at most 50 scoring rules.",
  scoringActiveLimit: "A module can have at most 25 active scoring rules.",
  scoringFieldTaken:
    'The module has a field called "{field}" of its own. Rename its API name before you add scoring rules.',
  scoringModuleFixed: "The module of a scoring rule cannot be changed.",
  scoringInactive: "Switch the rule on before you run it.",
  scoringRunning: "The rule is already running.",
  scoringMissing: "This scoring rule no longer exists.",
  scoringStale: "Somebody else changed this rule. Reload the page.",
  invalidChange: "This change is not possible.",
} as const;
const text = (key: keyof typeof TEXTS, values?: Record<string, string>) =>
  errorText(
    key,
    TEXTS[key].replace(/\{(\w+)\}/g, (_, name) => values?.[name] ?? ""),
    values,
  );

const CHUNK = 500;

const LABELS: Readonly<Record<string, string>> = {
  Score: "Score",
  Positive_Score: "Positive Score",
  Negative_Score: "Negative Score",
  Touch_Point_Score: "Touch Point Score",
  Touch_Point_Positive_Score: "Positive Touch Point Score",
  Touch_Point_Negative_Score: "Negative Touch Point Score",
};

const scoreField = (apiName: string): CustomizationField => ({
  id: `${SYSTEM_FIELD_PREFIX}${apiName}`,
  lifecycle: "active",
  apiName,
  label: LABELS[apiName] ?? apiName,
  dataType: "integer",
  required: false,
  readOnly: true,
  unique: false,
  massUpdate: false,
  views: { view: true, create: false, edit: false, quickCreate: false },
});

/** The scores close the section with the owner; the record page leaves out one that holds a picture. */
function placed(
  layout: LayoutDefinition,
  ids: readonly string[],
  ownerId: string | undefined,
): LayoutDefinition {
  const home =
    layout.sections.find(({ fields }) => fields.some((id) => id === ownerId)) ??
    layout.sections.find(({ columns }) => columns.length > 1) ??
    layout.sections[0];
  if (!home) return layout;
  const columns = home.columns.map((column) => [...column]);
  for (const id of ids)
    columns.reduce((best, column) => (column.length < best.length ? column : best)).push(id);
  return {
    ...layout,
    sections: layout.sections.map((section) =>
      section === home ? { ...home, fields: [...home.fields, ...ids], columns } : section,
    ),
  };
}

function schemaProblems(issues: readonly z.core.$ZodIssue[]): Problems {
  const problems: Problems = {};
  for (const issue of issues) {
    const path = issue.path.map(String);
    const key =
      path[0] === "name"
        ? "scoringName"
        : path.at(-1) === "points"
          ? "scoringPoints"
          : path.includes("criteria")
            ? "scoringCriteria"
            : path[0] === "fieldRules" && path.length === 1
              ? "scoringCriteriaLimit"
              : "invalidChange";
    const at = path.includes("criteria")
      ? path.slice(0, path.indexOf("criteria") + 1).join(".")
      : path.join(".") || "rule";
    problems[at] = [text(key)];
  }
  return problems;
}

const runningKey = Symbol.for("mepcity.records.scoring.running");
const shared = globalThis as typeof globalThis & { [runningKey]?: Set<string> };
shared[runningKey] ??= new Set();
/** Runs that this process is working on, by rule id; its module copies share them. */
const running = shared[runningKey];
const pause = () => new Promise<void>((resolve) => setImmediate(resolve));
/** Ids are whole numbers, so shorter ones come first. */
const inIdOrder = (a: string, b: string) => a.length - b.length || (a < b ? -1 : Number(a > b));

/** Scoring rules of one organization (`admin.manageAutomation`). */
export class ScoringService {
  constructor(
    private readonly context: OrgContext,
    private readonly options: {
      access?: AccessLoader;
      /** Zone of the organization, for conditions on days. */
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
    if (!(await adminPermitted(this.context, "manageAutomation", this.options.access)))
      throw new ForbiddenError(undefined, "permission_denied");
    return this.open();
  }

  private fields(store: FixtureStore, module: string) {
    const { metadata } = store.schema ?? fixtureSchemaCoordinator();
    return metadata.readEffectiveSync(this.context.orgId, module);
  }

  /** The newest change first. */
  async list(): Promise<readonly ScoringRule[]> {
    const store = await this.managed();
    return [...store.scoringRules.values()].sort((a, b) =>
      a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : inIdOrder(a.id, b.id),
    );
  }

  async get(id: string): Promise<ScoringRule> {
    return existing(await this.managed(), id);
  }

  private parse(store: FixtureStore, input: unknown): ScoringRuleInput {
    const result = scoringRuleSchema.safeParse(input);
    if (!result.success) throw new ValidationError(schemaProblems(result.error.issues));
    const rule = result.data;
    const problems: Problems = {};
    const known = this.fields(store, rule.module).fields;
    const fields = new Map(known.filter(isScorable).map((field) => [field.apiName, field]));
    const calculated = new Set(
      known.filter((field) => !isStored(field)).map(({ apiName }) => apiName),
    );
    if (!rule.fieldRules.length && !rule.signalRules.length)
      problems.rules = [text("scoringRulesMissing")];
    const seen = new Set<string>();
    rule.fieldRules.forEach(({ criteria }, index) => {
      const at = `fieldRules.${index}.criteria`;
      const key = canonicalJson(criteria);
      if (criteria.rows.some((row) => calculated.has(row.field)))
        problems[at] = [text("scoringCalculated")];
      else if (
        criteriaProblem(criteria, fields) ||
        criteria.rows.some((row) => !fields.has(row.field))
      )
        problems[at] = [text("scoringCriteria")];
      else if (seen.has(key)) problems[at] = [text("scoringRepeated")];
      seen.add(key);
    });
    if (rule.fieldRules.reduce((sum, { criteria }) => sum + criteria.rows.length, 0) > 30)
      problems.fieldRules = [text("scoringCriteriaLimit")];
    if (rule.signalRules.length && !PEOPLE_MODULES.has(rule.module))
      problems.signalRules = [text("scoringSignalsPeople")];
    if (new Set(rule.signalRules.map(({ signal }) => signal)).size !== rule.signalRules.length)
      problems.signalRules = [text("scoringRepeated")];
    for (const list of [rule.fieldRules, rule.signalRules])
      if (new Set(list.map((item) => item.id)).size !== list.length)
        problems.rules = [text("invalidChange")];
    if (Object.keys(problems).length) throw new ValidationError(problems);
    return rule;
  }

  private assertRoom(store: FixtureStore, rule: ScoringRuleInput, id?: string): void {
    const others = [...store.scoringRules.values()].filter((other) => other.id !== id);
    if (others.some((other) => foldCase(other.name) === foldCase(rule.name)))
      throw new ValidationError({ name: [text("scoringNameTaken")] });
    const mine = others.filter((other) => other.module === rule.module);
    if (mine.length >= MAX_RULES_PER_MODULE)
      throw new ValidationError({ module: [text("scoringLimit")] });
    if (rule.active && mine.filter((other) => other.active).length >= MAX_ACTIVE_RULES_PER_MODULE)
      throw new ValidationError({ active: [text("scoringActiveLimit")] });
  }

  /** Creates a rule, or replaces `existingRule` while it still has that revision. */
  async save(
    input: unknown,
    existingRule?: { id: string; revision: number },
  ): Promise<ScoringRule> {
    const store = await this.managed();
    const timeZone = (await this.options.timeZone?.()) ?? DEFAULT_ORGANIZATION_TIME_ZONE;
    return this.unit(store, async () => {
      const rule = this.parse(store, input);
      const current = existingRule && existing(store, existingRule.id);
      if (current && current.revision !== existingRule.revision)
        throw new ConflictError(text("scoringStale"));
      if (current && current.module !== rule.module)
        throw new ValidationError({ module: [text("scoringModuleFixed")] });
      this.assertRoom(store, rule, current?.id);
      await this.offer(store, rule.module);
      const stamp = this.now().toISOString();
      return put(store, {
        ...rule,
        id: current?.id ?? randomUUID(),
        timeZone,
        revision: (current?.revision ?? 0) + 1,
        createdBy: current?.createdBy ?? this.context.userId,
        createdAt: current?.createdAt ?? stamp,
        updatedBy: this.context.userId,
        updatedAt: stamp,
        // A pass over the records begins again with the changed rule, and ends with one that is off.
        run: !current?.run
          ? null
          : current.run.finishedAt
            ? current.run
            : rule.active
              ? { ...current.run, done: 0, cursor: null }
              : { ...current.run, finishedAt: stamp },
      });
    });
  }

  async setActive(id: string, active: boolean): Promise<ScoringRule> {
    const store = await this.managed();
    return this.unit(store, async () => {
      const rule = existing(store, id);
      if (rule.active === active) return rule;
      this.assertRoom(store, { ...rule, active }, id);
      const stamp = this.now().toISOString();
      return put(store, {
        ...rule,
        active,
        revision: rule.revision + 1,
        updatedBy: this.context.userId,
        updatedAt: stamp,
        run:
          rule.run && !rule.run.finishedAt && !active
            ? { ...rule.run, finishedAt: stamp }
            : rule.run,
      });
    });
  }

  /** A switched-off copy under a free name, so it can be changed before it counts. */
  async clone(id: string): Promise<ScoringRule> {
    const store = await this.managed();
    return this.unit(store, async () => {
      const rule = existing(store, id);
      const taken = new Set([...store.scoringRules.values()].map(({ name }) => foldCase(name)));
      let name = rule.name;
      for (let count = 2; taken.has(foldCase(name)); count++) {
        const suffix = ` ${count}`;
        name = `${rule.name.slice(0, 25 - suffix.length).trimEnd()}${suffix}`;
      }
      const copy = { ...rule, name, active: false };
      this.assertRoom(store, copy);
      const stamp = this.now().toISOString();
      return put(store, {
        ...copy,
        id: randomUUID(),
        revision: 1,
        createdBy: this.context.userId,
        createdAt: stamp,
        updatedBy: this.context.userId,
        updatedAt: stamp,
        run: null,
      });
    });
  }

  /** Its points leave every record at once. */
  async remove(id: string): Promise<void> {
    const store = await this.managed();
    await this.unit(store, async () => {
      existing(store, id);
      const rules = new Map(store.scoringRules);
      rules.delete(id);
      store.scoringRules = rules;
    });
  }

  /** Scores the records that are already there. Returns at once; the work goes on by itself. */
  async run(id: string): Promise<ScoringRule> {
    const store = await this.managed();
    const started = await this.unit(store, async () => {
      const rule = existing(store, id);
      if (!rule.active) throw new ConflictError(text("scoringInactive"));
      if (rule.run && !rule.run.finishedAt) throw new ConflictError(text("scoringRunning"));
      return put(store, {
        ...rule,
        run: {
          id: randomUUID(),
          startedBy: this.context.userId,
          startedAt: this.now().toISOString(),
          done: 0,
          total: store.modules.get(rule.module)?.records.size ?? 0,
          cursor: null,
          finishedAt: null,
        },
      });
    });
    void this.resume().catch((error) => console.error("Scoring run stopped", error));
    return started;
  }

  /**
   * Finishes started runs, also those a restart interrupted. For the server itself, which calls it
   * after a start and from time to time; it needs no right because it starts nothing new.
   */
  async resume(): Promise<void> {
    const store = await this.open();
    for (const { id, run } of [...store.scoringRules.values()]) {
      if (!run || run.finishedAt || running.has(id)) continue;
      running.add(id);
      try {
        await this.finish(store, id);
      } finally {
        running.delete(id);
      }
    }
  }

  /**
   * Counts signals an administrator made for the people they were raised for, and renews their
   * scores. For the server itself; the same signal may be told again.
   */
  async countSignals(
    signals: readonly { id: string; source: string; module: string; recordId: string }[],
  ): Promise<void> {
    const people = signals.filter(({ module }) => PEOPLE_MODULES.has(module));
    if (!people.length) return;
    const store = await this.open();
    await store.transact(() => {
      const before = store.modules;
      const modules = new Map(before);
      for (const module of new Set(people.map((signal) => signal.module))) {
        const state = before.get(module);
        if (!state) continue;
        const records = new Map(state.records);
        for (const signal of people) {
          const record = signal.module === module ? records.get(signal.recordId) : undefined;
          if (record) records.set(record.id, withRaisedSignals(record, [signal]));
        }
        modules.set(module, { ...state, records });
      }
      settleScores({
        before,
        after: modules,
        history: (people) => submissionsOf(store.history, people),
        rules: store.scoringRules,
        fieldsOf: (module) => this.fields(store, module).fields,
        writable: (module) => modules.get(module)?.records as Map<string, RecordData>,
      });
      store.modules = modules;
    });
  }

  /** Small commits with a pause after each, so other people's requests go in between. */
  private async finish(store: FixtureStore, id: string): Promise<void> {
    const module = store.scoringRules.get(id)?.module;
    // Records written after this moment score themselves.
    const ids = [...(store.modules.get(module ?? "")?.records.keys() ?? [])].sort(inIdOrder);
    const index: { basis: readonly unknown[]; counts: ReturnType<typeof signalCounts> } = {
      basis: [],
      counts: new Map(),
    };
    for (;;) {
      const more = await store.transact(() => this.step(store, id, ids, index));
      if (!more) return;
      await pause();
    }
  }

  private step(
    store: FixtureStore,
    id: string,
    ids: readonly string[],
    index: { basis: readonly unknown[]; counts: ReturnType<typeof signalCounts> },
  ): boolean {
    const rule = store.scoringRules.get(id);
    const { run } = rule ?? {};
    if (!rule || !run || run.finishedAt) return false;
    const { cursor } = run;
    const from = cursor === null ? 0 : firstAfter(ids, cursor);
    const part = ids.slice(from, from + CHUNK);
    const moduleState = store.modules.get(rule.module);
    if (moduleState && part.length) {
      const fields = new Map(
        this.fields(store, rule.module).fields.map((field) => [field.apiName, field]),
      );
      if (rule.signalRules.length) {
        const basis = [
          ...[...SIGNAL_MODULES, rule.module].map((name) => store.modules.get(name)?.records),
          store.history,
        ];
        if (!index.basis.length || basis.some((value, at) => value !== index.basis[at])) {
          index.counts = signalCounts(rule.module, store.modules, store.history.values());
          index.basis = basis;
        }
      }
      const changed = part.flatMap((recordId): RecordData[] => {
        const record = moduleState.records.get(recordId);
        if (!record) return [];
        const next = scored(record, [rule], store.scoringRules, fields, index.counts.get(recordId));
        return next === record ? [] : [next];
      });
      if (changed.length) {
        const records = new Map(moduleState.records);
        for (const record of changed) records.set(record.id, record);
        store.modules = new Map(store.modules).set(rule.module, { ...moduleState, records });
      }
    }
    const done = from + part.length;
    const finished = done >= ids.length;
    put(store, {
      ...rule,
      run: {
        ...run,
        done,
        total: ids.length,
        cursor: part.at(-1) ?? cursor,
        finishedAt: finished ? this.now().toISOString() : null,
      },
    });
    return !finished;
  }

  private unit<T>(store: FixtureStore, work: () => Promise<T>): Promise<T> {
    return store.startUnit(work) ?? work();
  }

  /** The module gets its score fields with its first rule. */
  private async offer(store: FixtureStore, module: ScoringModule): Promise<void> {
    const { orgId } = this.context;
    const { metadata } = store.schema ?? fixtureSchemaCoordinator();
    const effective = metadata.readEffectiveSync(orgId, module);
    const names = [...SCORE_FIELDS, ...(PEOPLE_MODULES.has(module) ? TOUCH_POINT_FIELDS : [])];
    const ids = names.map((name) => `${SYSTEM_FIELD_PREFIX}${name}`);
    if (effective.fields.some((field) => field.id === ids[0])) return;
    const taken = [...effective.fields, ...metadata.retiredFields(orgId, module)].find((field) =>
      names.some((name) => foldCase(name) === foldCase(field.apiName)),
    );
    if (taken)
      throw new ValidationError({ module: [text("scoringFieldTaken", { field: taken.apiName })] });
    const layout = effective.layouts[0];
    const ownerId = effective.fields.find(({ apiName }) => apiName === "Owner")?.id;
    await metadata.applyPatch(
      orgId,
      module,
      effective.revision,
      {
        addFields: names.map(scoreField),
        ...(layout ? { layouts: [placed(layout, ids, ownerId)] } : {}),
      },
      {
        actorId: this.context.userId,
        operation: "scoring.add",
        targetIds: ids,
        timestamp: this.now().toISOString(),
      },
    );
  }
}

function firstAfter(ids: readonly string[], cursor: string): number {
  let low = 0;
  let high = ids.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (inIdOrder(ids[middle] as string, cursor) <= 0) low = middle + 1;
    else high = middle;
  }
  return low;
}

function existing(store: FixtureStore, id: string): ScoringRule {
  const rule = store.scoringRules.get(id);
  if (!rule) throw new NotFoundError(text("scoringMissing"));
  return rule;
}

function put(store: FixtureStore, rule: ScoringRule): ScoringRule {
  store.scoringRules = new Map(store.scoringRules).set(rule.id, rule);
  return rule;
}
