import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { AccessLoader } from "../../access-gate";
import { closesFeature, closesModule } from "../../apps/model";
import { criteriaProblem } from "../../automation/validate";
import {
  ConflictError,
  type ErrorText,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../errors";
import { addDays, DEFAULT_ORGANIZATION_TIME_ZONE, zonedDay } from "../../format";
import type { OrgContext } from "../../tenancy/types";
import { containsText, foldCase } from "../../text";
import { turnTaker } from "../../turns";
import {
  ABM_FIELDS,
  ABM_LIMITS,
  type AbmChoices,
  type AbmFigures,
  type AbmInput,
  type AbmLabels,
  type AbmMember,
  type AbmOverview,
  type AbmSegment,
  type AbmSegmentPage,
  type AbmSettings,
  type AbmShare,
  abmSegmentSchema,
  abmSettingsSchema,
  isMember,
  type StoredAbm,
  TECHNIQUES,
  type Technique,
  techniqueLabels,
} from "../abm";
import { createRecordAccessChecker, type RecordAccessChecker } from "../access-policy";
import type { FieldDefinition, RecordData, RecordScanner } from "../contract";
import { homeAmount } from "../currencies";
import { AmountSum } from "../decimal";
import { isJsonObject } from "../json";
import { linkRelation } from "../record-links";
import { sameValue } from "../same-value";
import { isScorable, isStored } from "../scoring";
import {
  abmSettings,
  countAbm,
  dayOf,
  labelName,
  labelsNow,
  type MailTouch,
  outcomes,
  storedAbm,
  withAbm,
} from "./abm";
import {
  allFields,
  areDistinct,
  givenField,
  isDue,
  isUnfinished,
  moduleFields,
  offerFields,
  oneAtATime,
  scoringProblems,
  segmentChoices,
  startedRun,
  storeInParts,
  withoutUnusedBounds,
} from "./counting";
import { bundleOf } from "./made/store";
import { openRecordStore, readyStore } from "./open-store";
import type { FixtureStore } from "./store";

type Problems = Record<string, ErrorText[]>;
const TEXTS = {
  abmMapping: "Choose modules and fields that belong together.",
  abmEntry: "Complete the conditions for the accounts that enter.",
  abmTechnique: "Switch on at least one technique.",
  abmBounds: "Enter a value for every score, each easier to reach than the one above it.",
  abmRfmLabels:
    "Give every label a name of its own and ranges from the lower to the higher; at most {max} labels.",
  abmFirmLabels:
    "Enter {min} to {max} labels, each with a name of its own and complete conditions.",
  abmEngagementLabels:
    "Enter {min} to {max} labels, each with a name of its own and a starting score of its own; the lowest starts at 0.",
  abmPoints:
    "Enter whole numbers from 0 to {max}, more than 0 for at least one channel, and 1 to {days} days.",
  abmLabelUsed:
    "The label {label} is used in these segments: {segments}. It can be renamed, but not changed or removed.",
  abmFieldTaken: "The module already has a field named {field}.",
  abmStale: "Somebody else changed this. Open it again.",
  abmNotSetUp: "Account-based marketing is not set up yet.",
  abmSegmentName: "Enter a name of at most {max} characters.",
  abmSegmentNameTaken: "Another segment already has this name.",
  abmSegmentLabels: "Choose at least one label of a technique that is switched on.",
  abmSegmentsFull: "You can have at most {max} segments.",
  abmSegmentMissing: "Segment not found.",
  invalidChange: "This change is not possible.",
} as const;
const text = (key: keyof typeof TEXTS, values?: Record<string, string | number>) =>
  errorText(
    key,
    TEXTS[key].replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? "")),
    values,
  );

const LABELS: Readonly<Record<(typeof ABM_FIELDS)[number], string>> = {
  ABM_RFM__s: "ABM RFM Label",
  ABM_Firmographics__s: "ABM Firmographics Label",
  ABM_Engagement__s: "ABM Engagement Label",
  ABM_Engagement_Score__s: "ABM Engagement Score",
  ABM_Segments__s: "ABM Segments",
};
const abmFields = ABM_FIELDS.map((name) =>
  givenField(name, LABELS[name], name === "ABM_Engagement_Score__s" ? "integer" : "text"),
);

const PROBLEM_OF: Readonly<Record<string, Problems>> = {
  mapping: { mapping: [text("abmMapping")] },
  entry: { entry: [text("abmEntry")] },
  rfm: { rfm: [text("abmRfmLabels", { max: 8 })] },
  bounds: { rfm: [text("abmBounds")] },
  firmographics: { firmographics: [text("abmFirmLabels", ABM_LIMITS.firmographics)] },
  engagement: { engagement: [text("abmEngagementLabels", ABM_LIMITS.engagement)] },
  points: {
    engagement: [text("abmPoints", { max: ABM_LIMITS.maxPoints, days: ABM_LIMITS.maxDays })],
  },
};
const schemaProblems = (issues: readonly z.core.$ZodIssue[]): Problems =>
  Object.assign(
    {},
    ...issues.map(({ path: [part, detail] }) => {
      if (part === "rfm" && detail === "bounds") return PROBLEM_OF.bounds;
      if (part === "engagement" && detail !== "labels") return PROBLEM_OF.points;
      return PROBLEM_OF[String(part)] ?? { abm: [text("invalidChange")] };
    }),
  );

const runningKey = Symbol.for("mepcity.records.abm.running");
const shared = globalThis as typeof globalThis & { [runningKey]?: Set<string> };
shared[runningKey] ??= new Set();
/** Organizations this process is calculating for; its module copies share them. */
const running = shared[runningKey];

const TREND_DAYS = 90;
const TREND_MONTHS = 12;
/** How many members a list action takes at once, like the selection of a list. */
const ACTION_MEMBERS = 500;
const TOP = 5;

export interface AbmRights {
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
  manage: boolean;
}
export interface MemberQuery {
  page: number;
  search: string;
  labels: Partial<Record<Technique, string>>;
}

interface DealSums {
  revenue: AmountSum;
  pipeline: AmountSum;
  won: number;
  lost: number;
  open: number;
}
interface Surveyed {
  record: RecordData;
  stored: StoredAbm;
  /** Undefined for an account that left. */
  labels: AbmLabels | undefined;
}
/** What the reader may know about deals. */
interface Sight {
  deals: boolean;
  amount: boolean;
  date: boolean;
}

/** Account-based marketing of one organization. */
export class AbmService {
  constructor(
    private readonly context: OrgContext,
    private readonly options: {
      access?: AccessLoader;
      timeZone?: () => Promise<string>;
      now?: () => Date;
      /** Messages since a moment, with the records they are linked to. */
      mails?: (since: Date) => Promise<readonly MailTouch[]>;
      /** Smaller in tests. */
      top?: number;
    } = {},
  ) {}

  private now = () => this.options.now?.() ?? new Date();
  private zone = async () => (await this.options.timeZone?.()) ?? DEFAULT_ORGANIZATION_TIME_ZONE;

  private async open(): Promise<FixtureStore> {
    await openRecordStore(this.context, this.now);
    const store = readyStore(this.context, this.now);
    if (!store) throw new Error("Organization records are not open.");
    return store;
  }

  async rights(): Promise<AbmRights> {
    const access = await this.options.access?.(this.context);
    if (closesFeature(access?.closedApps, "abm"))
      return { view: false, create: false, edit: false, delete: false, manage: false };
    if (this.context.role === "admin" || access?.profileKind === "administrator")
      return { view: true, create: true, edit: true, delete: true, manage: true };
    const segments = access?.permissions.features.abm;
    const manage = access?.permissions.admin.manageAbm === true;
    const view = segments?.view === true || manage;
    return {
      view,
      create: view && segments?.create === true,
      edit: view && segments?.edit === true,
      delete: view && segments?.delete === true,
      manage,
    };
  }
  private async allowed(right: keyof AbmRights): Promise<FixtureStore> {
    if (!(await this.rights())[right]) throw new ForbiddenError(undefined, "permission_denied");
    return this.open();
  }

  private fieldMap = (store: FixtureStore) => (module: string) => {
    try {
      return new Map(
        moduleFields(store, this.context.orgId, module).map((field) => [field.apiName, field]),
      );
    } catch (error) {
      if (error instanceof NotFoundError) return new Map<string, FieldDefinition>();
      throw error;
    }
  };

  // Setup

  async settings(): Promise<AbmSettings | null> {
    return (await this.allowed("view")).abm.get("settings") ?? null;
  }

  async choices(): Promise<AbmChoices> {
    const { accounts } = this.choicesOf(await this.allowed("manage"));
    // Modules of an app that is not installed are not offered (ADR 0059).
    const closed = (await this.options.access?.(this.context))?.closedApps;
    return {
      accounts: accounts.map((choice) => ({
        ...choice,
        deals: choice.deals.filter(({ module }) => !closesModule(closed, module)),
      })),
    };
  }

  /**
   * Labels and totals are for everybody with the right to this page, so nothing is counted from a
   * team module (ADR 0046).
   */
  private choicesOf(store: FixtureStore): AbmChoices {
    const { orgId } = this.context;
    const isTeams = (module: string) => store.made.get(module)?.team === true;
    const modules = new Map([...allFields(store, orgId)].filter(([name]) => !isTeams(name)));
    const lookups = (module: string) =>
      (modules.get(module) ?? []).flatMap(({ apiName, dataType, lookup }) =>
        dataType === "lookup" && lookup && lookup.module !== module && modules.has(lookup.module)
          ? [{ module: lookup.module as string, link: apiName }]
          : [],
      );
    return {
      accounts: segmentChoices(store, orgId)
        // People are not accounts; everything else that is bought for can be one.
        .filter(
          ({ module }) =>
            module === "Accounts" || (module.startsWith("CustomModule") && !isTeams(module)),
        )
        .map(({ module, sources }) => ({
          module,
          texts: (modules.get(module) ?? [])
            .filter((field) => ["text", "picklist"].includes(field.dataType) && isStored(field))
            .map(({ apiName }) => apiName),
          contacts: [...modules.keys()].flatMap((name) => {
            const links = lookups(name).flatMap((found) =>
              found.module === module ? [found.link] : [],
            );
            const isPerson =
              name === "Contacts" ||
              (name.startsWith("CustomModule") &&
                modules.get(name)?.some(({ dataType }) => dataType === "email"));
            return links.length && isPerson ? [{ module: name, links }] : [];
          }),
          deals: sources
            .filter((source) => !isTeams(source.module))
            .map((source) => ({
              ...source,
              products: [
                ...(linkRelation(source.module, "Products") && source.module !== "Products"
                  ? [{ module: "Products", link: null }]
                  : []),
                ...lookups(source.module).filter(
                  (item) =>
                    item.module === "Products" ||
                    (item.module.startsWith("CustomModule") && item.module !== module),
                ),
              ],
            })),
        })),
    };
  }

  private parse(store: FixtureStore, input: unknown): AbmInput {
    const result = abmSettingsSchema.safeParse(input);
    if (!result.success) throw new ValidationError(schemaProblems(result.error.issues));
    const { data } = result;
    const { mapping, entry, rfm, firmographics, engagement } = data;
    const problems: Problems = {};
    const choice = this.choicesOf(store).accounts.find(
      ({ module }) => module === mapping.accounts.module,
    );
    const deals = choice?.deals.find(({ module }) => module === mapping.deals.module);
    const contacts = choice?.contacts.find(({ module }) => module === mapping.contacts?.module);
    const { industry, location } = mapping.accounts;
    if (
      !choice ||
      !deals?.links.includes(mapping.deals.link) ||
      !deals.dates.includes(mapping.deals.date) ||
      !deals.amounts.includes(mapping.deals.amount) ||
      (mapping.contacts && !contacts?.links.includes(mapping.contacts.link)) ||
      (mapping.products &&
        !deals.products.some(
          ({ module, link }) =>
            module === mapping.products?.module && link === mapping.products.link,
        )) ||
      [industry, location].some((name) => name !== null && !choice.texts.includes(name))
    )
      throw new ValidationError(PROBLEM_OF.mapping ?? {});
    const fields = new Map(
      moduleFields(store, this.context.orgId, mapping.accounts.module)
        .filter(isScorable)
        .map((field) => [field.apiName, field]),
    );
    const isWrong = (criteria: AbmInput["entry"]["criteria"]) =>
      !criteria ||
      criteria.rows.some(({ field }) => !fields.has(field)) ||
      Boolean(criteriaProblem(criteria, fields));
    if (entry.mode === "criteria" && isWrong(entry.criteria))
      Object.assign(problems, PROBLEM_OF.entry);
    if (!rfm && !firmographics && !engagement) problems.techniques = [text("abmTechnique")];
    if (rfm) {
      const wrong = scoringProblems(rfm);
      if (wrong.bounds) Object.assign(problems, PROBLEM_OF.bounds);
      else if (wrong.labels) Object.assign(problems, PROBLEM_OF.rfm);
    }
    if (
      firmographics &&
      (!areDistinct(firmographics.labels) ||
        firmographics.labels.some(({ criteria }) => isWrong(criteria)))
    )
      Object.assign(problems, PROBLEM_OF.firmographics);
    if (engagement) {
      const starts = engagement.labels.map(({ from }) => from);
      if (
        !areDistinct(engagement.labels) ||
        new Set(starts).size !== starts.length ||
        !starts.includes(0)
      )
        Object.assign(problems, PROBLEM_OF.engagement);
      else if (!Object.values(engagement.points).some((value) => value > 0))
        Object.assign(problems, PROBLEM_OF.points);
    }
    if (Object.keys(problems).length) throw new ValidationError(problems);
    return {
      ...data,
      entry: entry.mode === "criteria" ? entry : { ...entry, criteria: null },
      rfm: rfm && withoutUnusedBounds(rfm),
      engagement: engagement && {
        ...engagement,
        labels: [...engagement.labels].sort((a, b) => b.from - a.from),
      },
    };
  }

  /** A label that a segment asks for keeps its meaning; only its name may change. */
  private checkUsed(store: FixtureStore, before: AbmSettings, next: AbmInput): void {
    const problems: Problems = {};
    const reach = (settings: AbmInput, technique: Technique, id: string) => {
      const labels: readonly { id: string; from?: number }[] = techniqueLabels(settings, technique);
      const at = labels.findIndex((label) => label.id === id);
      const { name: _name, ...rest } = (labels[at] ?? {}) as { name?: string };
      // Engagement labels end where the one above begins.
      return at < 0 ? null : { ...rest, until: labels[at - 1]?.from ?? null };
    };
    for (const technique of TECHNIQUES)
      for (const { id, name } of techniqueLabels(before, technique)) {
        const users = [...store.abmSegments.values()].filter((segment) =>
          segment.labels[technique].includes(id),
        );
        if (!users.length) continue;
        if (!sameValue(reach(before, technique, id), reach(next, technique, id)))
          problems[technique] = [
            text("abmLabelUsed", {
              label: name,
              segments: users.map((segment) => segment.name).join(", "),
            }),
          ];
      }
    if (Object.keys(problems).length) throw new ValidationError(problems);
  }

  /** Stores the setup, switches it on and calculates everything in the background. */
  async save(input: unknown, revision: number | null): Promise<AbmSettings> {
    const store = await this.allowed("manage");
    const timeZone = await this.zone();
    const saved = await this.unit(store, async () => {
      const before = store.abm.get("settings");
      if ((before?.revision ?? null) !== revision) throw new ConflictError(text("abmStale"));
      const next = this.parse(store, input);
      if (before) this.checkUsed(store, before, next);
      await offerFields(store, this.context, next.mapping.accounts.module, abmFields, {
        operation: "abm.add",
        now: this.now(),
        taken: (field) => new ValidationError({ mapping: [text("abmFieldTaken", { field })] }),
      });
      return this.put(store, {
        ...next,
        active: true,
        timeZone,
        revision: (before?.revision ?? 0) + 1,
        updatedBy: this.context.userId,
        updatedAt: this.now().toISOString(),
        run: startedRun(store, next.mapping.accounts.module, this.now()),
      });
    });
    this.go();
    return saved;
  }

  /** Labels disappear from every record at once; the setup and the segments stay. */
  async switchOff(): Promise<AbmSettings> {
    const store = await this.allowed("manage");
    return this.unit(store, async () => {
      const settings = this.existing(store);
      const stamp = this.now().toISOString();
      return this.put(store, {
        ...settings,
        active: false,
        revision: settings.revision + 1,
        updatedBy: this.context.userId,
        updatedAt: stamp,
        run:
          isUnfinished(settings.run) && settings.run
            ? { ...settings.run, finishedAt: stamp }
            : settings.run,
      });
    });
  }

  /** Calculates again without waiting for the daily calculation. Returns at once. */
  async recalculate(): Promise<AbmSettings> {
    const store = await this.allowed("manage");
    const started = await this.unit(store, async () => {
      const settings = this.existing(store);
      if (!settings.active) throw new ConflictError(text("abmNotSetUp"));
      if (isUnfinished(settings.run)) return settings;
      const { module } = settings.mapping.accounts;
      return this.put(store, { ...settings, run: startedRun(store, module, this.now()) });
    });
    this.go();
    return started;
  }

  private go(): void {
    void this.resume().catch((error) => console.error("Account-based marketing stopped", error));
  }

  /**
   * Finishes a started calculation, also one that a restart interrupted, and starts the daily one
   * when it is due. For the server itself, which calls it after a start and from time to time.
   */
  async resume(): Promise<void> {
    await oneAtATime(running, this.context.orgId, async () => {
      const store = await this.open();
      for (;;) {
        const settings = abmSettings(store.abm);
        if (!settings) return;
        if (!isUnfinished(settings.run)) {
          if (!isDue(settings.run, this.now())) return;
          await store.transact(() => {
            const now = abmSettings(store.abm);
            if (now)
              this.put(store, {
                ...now,
                run: startedRun(store, now.mapping.accounts.module, this.now()),
              });
          });
        }
        await this.count(store);
      }
    });
  }

  private async count(store: FixtureStore): Promise<void> {
    const settings = abmSettings(store.abm);
    const run = settings?.run;
    if (!settings || !run || run.finishedAt) return;
    const now = new Date(run.startedAt);
    const { engagement, mapping, timeZone } = settings;
    const wantsMail =
      engagement && (engagement.points.email_received || engagement.points.email_sent);
    const mails = wantsMail
      ? ((await this.options.mails?.(new Date(now.getTime() - engagement.days * 86_400_000))) ?? [])
      : [];
    const { modules } = store;
    const top = this.options.top ?? ABM_LIMITS.top;
    const results = await countAbm(settings, modules, this.fieldMap(store), mails, now, top);
    const day = zonedDay(now, timeZone);
    await storeInParts(store, mapping.accounts.module, run, this.now, {
      running: () => abmSettings(store.abm)?.run ?? null,
      result: (record) => withAbm(record, results.get(record.id), day),
      progress: (next) => {
        const current = store.abm.get("settings");
        if (current) this.put(store, { ...current, run: next });
      },
    });
  }

  // Segments

  async saveSegment(
    input: unknown,
    before?: { id: string; revision: number },
  ): Promise<AbmSegment> {
    const store = await this.allowed(before ? "edit" : "create");
    return this.unit(store, async () => {
      const settings = this.existing(store);
      const result = abmSegmentSchema.safeParse(input);
      if (!result.success)
        throw new ValidationError(
          result.error.issues.some(({ path }) => path[0] === "name")
            ? { name: [text("abmSegmentName", { max: ABM_LIMITS.name })] }
            : { labels: [text("abmSegmentLabels")] },
        );
      const { data } = result;
      const current = before && this.segmentOf(store, before.id);
      if (current && current.revision !== before.revision)
        throw new ConflictError(text("abmStale"));
      const others = [...store.abmSegments.values()].filter(({ id }) => id !== current?.id);
      if (others.some(({ name }) => foldCase(name) === foldCase(data.name)))
        throw new ValidationError({ name: [text("abmSegmentNameTaken")] });
      if (!current && others.length >= ABM_LIMITS.segments)
        throw new ValidationError({
          name: [text("abmSegmentsFull", { max: ABM_LIMITS.segments })],
        });
      const known = TECHNIQUES.every((technique) =>
        data.labels[technique].every((id) => labelName(settings, technique, id) !== null),
      );
      if (!known || TECHNIQUES.every((technique) => !data.labels[technique].length))
        throw new ValidationError({ labels: [text("abmSegmentLabels")] });
      const stamp = this.now().toISOString();
      const segment: AbmSegment = {
        ...data,
        id: current?.id ?? randomUUID(),
        revision: (current?.revision ?? 0) + 1,
        createdBy: current?.createdBy ?? this.context.userId,
        createdAt: current?.createdAt ?? stamp,
        updatedBy: this.context.userId,
        updatedAt: stamp,
      };
      store.abmSegments = new Map(store.abmSegments).set(segment.id, segment);
      return segment;
    });
  }

  async removeSegment(id: string): Promise<AbmSegment> {
    const store = await this.allowed("delete");
    return this.unit(store, async () => {
      const segment = this.segmentOf(store, id);
      const rest = new Map(store.abmSegments);
      rest.delete(id);
      store.abmSegments = rest;
      return segment;
    });
  }

  async segment(id: string): Promise<AbmSegment> {
    return this.segmentOf(await this.allowed("view"), id);
  }

  // What a reader sees. Every number is made of the accounts and deals this reader may open.

  private async checker(settings: AbmSettings): Promise<RecordAccessChecker | undefined> {
    const snapshot = await this.options.access?.(this.context);
    const checker = snapshot && createRecordAccessChecker(snapshot);
    const { module } = settings.mapping.accounts;
    if (
      checker &&
      (!checker.canView(module) ||
        ABM_FIELDS.some((name) => checker.hiddenFields(module).has(name)))
    )
      throw new ForbiddenError(undefined, "permission_denied");
    return checker;
  }

  private async survey(store: FixtureStore, settings: AbmSettings, records: RecordScanner) {
    const { accounts, deals } = settings.mapping;
    const checker = await this.checker(settings);
    const hidden = checker?.hiddenFields(deals.module);
    const sight: Sight = {
      deals:
        (!checker || checker.canView(deals.module)) &&
        ![deals.link, ...(deals.module === "Deals" ? ["Stage"] : [])].some((name) =>
          hidden?.has(name),
        ),
      amount: !hidden?.has(deals.amount),
      date: !hidden?.has(deals.date),
    };
    const turn = turnTaker();
    const found = new Map<string, Surveyed>();
    const raw = store.modules.get(accounts.module)?.records;
    for (const record of await records.scan(accounts.module)) {
      const wait = turn();
      if (wait) await wait;
      const stored = record && storedAbm(raw?.get(record.id));
      if (record && stored) found.set(record.id, { record, stored, labels: labelsNow(stored) });
    }
    const outcome = outcomes(deals.module, this.fieldMap(store)(deals.module));
    const sums = new Map<string, DealSums>();
    const rows: { account: string; row: RecordData; won: boolean; lost: boolean }[] = [];
    for (const row of sight.deals ? await records.scan(deals.module) : []) {
      const wait = turn();
      if (wait) await wait;
      const ref = row?.fields[deals.link];
      if (!row || !isJsonObject(ref) || typeof ref.id !== "string" || !found.has(ref.id)) continue;
      const sum = sums.get(ref.id) ?? { ...newMoney(), won: 0, lost: 0, open: 0 };
      sums.set(ref.id, sum);
      const amount = row.fields[deals.amount];
      const value = typeof amount === "number" ? homeAmount(row.fields, amount) : 0;
      const end = outcome(row);
      if (end === "Closed Won") {
        sum.won++;
        sum.revenue.add(value);
      } else if (end === "Closed Lost") sum.lost++;
      else {
        sum.open++;
        sum.pipeline.add(value);
      }
      if (end !== "Open")
        rows.push({ account: ref.id, row, won: end === "Closed Won", lost: end === "Closed Lost" });
    }
    const figures = (ids: Iterable<string>): AbmFigures => {
      const total = { accounts: 0, ...newMoney(), won: 0, lost: 0, open: 0 };
      for (const id of ids) {
        total.accounts++;
        const sum = sums.get(id);
        if (!sum) continue;
        for (const key of ["revenue", "pipeline"] as const) total[key].add(sum[key].total());
        for (const key of ["won", "lost", "open"] as const) total[key] += sum[key];
      }
      const money = (sum: AmountSum) => (sight.deals && sight.amount ? sum.total().round(2) : null);
      const number = (value: number) => (sight.deals ? value : null);
      return {
        accounts: total.accounts,
        revenue: money(total.revenue),
        pipeline: money(total.pipeline),
        won: number(total.won),
        lost: number(total.lost),
        open: number(total.open),
      };
    };
    return { found, figures, rows, sight, checker };
  }

  /** All segments with the results of their members, and how many accounts have each label. */
  async overview(records: RecordScanner): Promise<AbmOverview> {
    const store = await this.allowed("view");
    const settings = store.abm.get("settings") ?? null;
    const segments = [...store.abmSegments.values()].sort((a, b) =>
      a.createdAt < b.createdAt ? 1 : -1,
    );
    const nothing = {
      ...{ accounts: 0, revenue: null, pipeline: null },
      ...{ won: null, lost: null, open: null },
    };
    if (!settings?.active)
      return {
        settings,
        figures: nothing,
        labels: { rfm: [], firmographics: [], engagement: [] },
        segments: segments.map((segment) => ({ ...segment, figures: nothing })),
      };
    const { found, figures } = await this.survey(store, settings, records);
    const members = segments.map((): string[] => []);
    const all: string[] = [];
    for (const [id, { labels }] of found) {
      if (!labels) continue;
      all.push(id);
      segments.forEach((segment, index) => {
        if (isMember(segment, labels)) members[index]?.push(id);
      });
    }
    return {
      settings,
      figures: figures(all),
      labels: shares(settings, [...found.values()]),
      segments: segments.map((segment, index) => ({
        ...segment,
        figures: figures(members[index] ?? []),
      })),
    };
  }

  async segmentPage(
    id: string,
    records: RecordScanner,
    { page, search, labels: wanted }: MemberQuery,
  ): Promise<AbmSegmentPage> {
    const store = await this.allowed("view");
    const settings = this.existing(store);
    if (!settings.active) throw new ConflictError(text("abmNotSetUp"));
    const segment = this.segmentOf(store, id);
    const { found, figures, rows, sight, checker } = await this.survey(store, settings, records);
    const { accounts, deals, products } = settings.mapping;
    const nameField = bundleOf(accounts.module)?.displayNameField ?? "Name";
    const members = new Map([...found].filter(([, { labels }]) => isMember(segment, labels)));
    const nameOf = ({ record }: Surveyed) => String(record.fields[nameField] ?? "");
    const list = [...members]
      .filter(
        ([, item]) =>
          (!search || containsText(nameOf(item), search)) &&
          TECHNIQUES.every(
            (technique, index) => !wanted[technique] || item.labels?.[index] === wanted[technique],
          ),
      )
      .map(([key, item]): AbmMember => {
        const owner = item.record.fields.Owner;
        return {
          id: key,
          name: nameOf(item),
          owner:
            typeof owner === "string"
              ? owner
              : isJsonObject(owner) && typeof owner.id === "string"
                ? owner.id
                : null,
          labels: item.labels as AbmLabels,
          points: item.stored.points,
          figures: figures([key]),
        };
      })
      .sort(
        (a, b) =>
          (b.figures.revenue ?? 0) - (a.figures.revenue ?? 0) ||
          a.name.localeCompare(b.name) ||
          a.id.localeCompare(b.id),
      );
    const of = (field: string | null): AbmShare[] | null => {
      if (!field || checker?.hiddenFields(accounts.module).has(field)) return null;
      const counts = new Map<string, number>();
      for (const { record } of members.values()) {
        const value = record.fields[field];
        if (typeof value === "string" && value) counts.set(value, (counts.get(value) ?? 0) + 1);
      }
      return ranked(counts).map(([value, count]) => ({ id: value, name: value, count }));
    };
    const today = zonedDay(this.now(), settings.timeZone);
    const closed = rows.filter(({ account }) => members.has(account));
    return {
      settings,
      segment,
      figures: figures(members.keys()),
      members: list.slice((page - 1) * ABM_LIMITS.page, page * ABM_LIMITS.page),
      found: list.length,
      memberIds: list.slice(0, ACTION_MEMBERS).map((member) => member.id),
      distribution: {
        ...shares(settings, [...members.values()]),
        industries: of(accounts.industry),
        locations: of(accounts.location),
        products:
          products && sight.deals && (!checker || checker.canView(products.module))
            ? await productShares(
                store,
                records,
                products,
                deals.module,
                closed.flatMap(({ row, won }) => (won ? [row] : [])),
              )
            : null,
      },
      trend: {
        accounts: membersByDay(segment, found.values(), today),
        deals:
          sight.deals && sight.date
            ? dealsByMonth(closed, deals, sight.amount, today, settings.timeZone)
            : null,
      },
    };
  }

  /** Contacts of these accounts that the reader may open, for a campaign. */
  async contactsOf(
    records: RecordScanner,
    accountIds: readonly string[],
  ): Promise<{ ids: string[]; found: number }> {
    const store = await this.allowed("view");
    const { contacts } = this.existing(store).mapping;
    if (contacts?.module !== "Contacts") return { ids: [], found: 0 };
    const wanted = new Set(accountIds.slice(0, ACTION_MEMBERS));
    const ids: string[] = [];
    const turn = turnTaker();
    for (const record of await records.scan("Contacts")) {
      const ref = record?.fields[contacts.link];
      if (record && isJsonObject(ref) && typeof ref.id === "string" && wanted.has(ref.id))
        ids.push(record.id);
      const wait = turn();
      if (wait) await wait;
    }
    return { ids: ids.slice(0, ACTION_MEMBERS), found: ids.length };
  }

  private existing(store: FixtureStore): AbmSettings {
    const settings = store.abm.get("settings");
    if (!settings) throw new ConflictError(text("abmNotSetUp"));
    return settings;
  }
  private segmentOf(store: FixtureStore, id: string): AbmSegment {
    const segment = store.abmSegments.get(id);
    if (!segment) throw new NotFoundError(text("abmSegmentMissing"));
    return segment;
  }
  private put(store: FixtureStore, settings: AbmSettings): AbmSettings {
    store.abm = new Map(store.abm).set("settings", settings);
    return settings;
  }
  private unit<T>(store: FixtureStore, work: () => Promise<T>): Promise<T> {
    return store.startUnit(work) ?? work();
  }
}

/** The most frequent values first, equal ones by name. */
const ranked = (counts: ReadonlyMap<string, number>, top = TOP) =>
  [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top);

/** Accounts per label, in the order of the setup, with those that have none at the end. */
function shares(
  settings: AbmSettings,
  items: readonly Pick<Surveyed, "labels">[],
): Record<Technique, AbmShare[]> {
  const of = (technique: Technique, index: 0 | 1 | 2): AbmShare[] => {
    if (!settings[technique]) return [];
    const labels = techniqueLabels(settings, technique);
    const counts = new Map<string, number>();
    let none = 0;
    for (const item of items) {
      if (!item.labels) continue;
      const id = item.labels[index];
      if (id !== null && labels.some((label) => label.id === id))
        counts.set(id, (counts.get(id) ?? 0) + 1);
      else none++;
    }
    return [
      ...labels.map(({ id, name }) => ({ id, name, count: counts.get(id) ?? 0 })),
      ...(none ? [{ id: "", name: null, count: none }] : []),
    ];
  };
  return {
    rfm: of("rfm", 0),
    firmographics: of("firmographics", 1),
    engagement: of("engagement", 2),
  };
}

/** What the members bought most often, by won deals. */
async function productShares(
  store: FixtureStore,
  records: RecordScanner,
  { module, link }: NonNullable<AbmInput["mapping"]["products"]>,
  dealsModule: string,
  won: readonly RecordData[],
): Promise<AbmShare[]> {
  const counts = new Map<string, number>();
  const add = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
  if (link)
    for (const row of won) {
      const ref = row.fields[link];
      if (isJsonObject(ref) && typeof ref.id === "string") add(ref.id);
    }
  else {
    const ids = new Set(won.map(({ id }) => id));
    for (const { holder, item } of store.links.values())
      if (holder.module === dealsModule && item.module === module && ids.has(holder.id))
        add(item.id);
  }
  const nameField = bundleOf(module)?.displayNameField ?? "Name";
  const names = new Map<string, string>();
  if (counts.size)
    for (const record of await records.scan(module, { ids: new Set(counts.keys()) }))
      if (record) names.set(record.id, String(record.fields[nameField] ?? ""));
  // A product the reader may not open is left out.
  for (const id of counts.keys()) if (!names.has(id)) counts.delete(id);
  return ranked(counts).map(([id, count]) => ({ id, name: names.get(id) ?? null, count }));
}

/** Members per day, from what each account remembers of its labels. */
function membersByDay(
  segment: AbmSegment,
  accounts: Iterable<Surveyed>,
  today: string,
): { day: string; count: number }[] {
  const start = addDays(today, 1 - TREND_DAYS);
  const steps = new Map<string, number>();
  const step = (day: string, by: number) => {
    const at = day < start ? start : day;
    steps.set(at, (steps.get(at) ?? 0) + by);
  };
  let first = today;
  for (const { stored } of accounts) {
    const [begin] = stored.path[0] ?? [today];
    if (begin < first) first = begin;
    let inside = false;
    for (const [day, labels] of stored.path) {
      const now = isMember(segment, labels);
      if (now !== inside) step(day, now ? 1 : -1);
      inside = now;
    }
  }
  const days: { day: string; count: number }[] = [];
  let count = 0;
  for (let day = first < start ? start : first; day <= today; day = addDays(day, 1)) {
    count += steps.get(day) ?? 0;
    days.push({ day, count });
  }
  return days;
}

const newMoney = () => ({ revenue: new AmountSum(), pipeline: new AmountSum() });

function dealsByMonth(
  closed: readonly { row: RecordData; won: boolean; lost: boolean }[],
  { date, amount }: AbmInput["mapping"]["deals"],
  seesAmount: boolean,
  today: string,
  timeZone: string,
) {
  const months = new Map<string, { won: number; lost: number; revenue: AmountSum }>();
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7)) - 1;
  for (let back = TREND_MONTHS - 1; back >= 0; back--)
    months.set(new Date(Date.UTC(year, month - back, 1)).toISOString().slice(0, 7), {
      ...{ won: 0, lost: 0, revenue: new AmountSum() },
    });
  for (const { row, won, lost } of closed) {
    const value = row.fields[date];
    const found =
      typeof value === "string" ? months.get(dayOf(value, timeZone).slice(0, 7)) : undefined;
    if (!found) continue;
    if (lost) found.lost++;
    if (!won) continue;
    found.won++;
    const money = row.fields[amount];
    if (typeof money === "number") found.revenue.add(homeAmount(row.fields, money));
  }
  return [...months].map(([name, { won, lost, revenue }]) => ({
    month: name,
    won,
    lost,
    revenue: seesAmount ? revenue.total().round(2) : null,
  }));
}
