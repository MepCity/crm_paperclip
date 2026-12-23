import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { AccessLoader } from "../../access-gate";
import { criteriaProblem } from "../../automation/validate";
import type { CustomizationField } from "../../customization/types";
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
import type { FieldDefinition, RecordData } from "../contract";
import { SYSTEM_FIELD_PREFIX } from "../currencies";
import { sameValue } from "../same-value";
import { isScorable, isStored } from "../scoring";
import {
  MEASURES,
  RECOUNT_HOURS,
  SEGMENT_FIELDS,
  SEGMENTATION_LIMITS,
  type Segmentation,
  type SegmentationInput,
  type SegmentationRun,
  type SegmentChoice,
  segmentationSchema,
} from "../segmentation";
import { fixtureSchemaCoordinator } from "./metadata-projection";
import { openRecordStore, readyStore } from "./open-store";
import { countSegments, withSegment } from "./segmentation";
import type { FixtureStore } from "./store";

type Problems = Record<string, ErrorText[]>;
const TEXTS = {
  segmentationName: "Enter a name of at most {max} characters.",
  segmentationNameTaken: "Another segmentation already has this name.",
  segmentationField: "Choose a field.",
  segmentationModule: "Choose two modules that are linked, with a date and an amount.",
  segmentationCriteria: "Complete the conditions.",
  segmentationBounds: "Enter a value for every score, each easier to reach than the one above it.",
  segmentationLabel:
    "Give every segment a name of its own and ranges from the lower to the higher.",
  segmentationDrafts: "You can have at most {max} drafts.",
  segmentationUsed: "You can have at most {max} published and unpublished segmentations.",
  segmentationFixed: "The modules of a segmentation cannot be changed.",
  segmentationFieldTaken: "The module already has a field named {field}.",
  segmentationMissing: "Segmentation not found.",
  segmentationStale: "Somebody else changed this segmentation. Open it again.",
  segmentationNotPublished: "Publish the segmentation first.",
  invalidChange: "This change is not possible.",
} as const;
const text = (key: keyof typeof TEXTS, values?: Record<string, string | number>) =>
  errorText(
    key,
    TEXTS[key].replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? "")),
    values,
  );

const CHUNK = 500;
const DAY_MS = RECOUNT_HOURS * 3_600_000;

const NAMES: Readonly<Record<string, string>> = {
  Segment__s: "Segment",
  Recency_Score__s: "Recency Score",
  Frequency_Score__s: "Frequency Score",
  Monetary_Score__s: "Monetary Score",
};
const segmentField = (apiName: string): CustomizationField => ({
  id: `${SYSTEM_FIELD_PREFIX}${apiName}`,
  lifecycle: "active",
  apiName,
  label: NAMES[apiName] ?? apiName,
  dataType: apiName === "Segment__s" ? "text" : "integer",
  required: false,
  readOnly: true,
  unique: false,
  massUpdate: false,
  views: { view: true, create: false, edit: false, quickCreate: false },
});

function schemaProblems(issues: readonly z.core.$ZodIssue[]): Problems {
  const problems: Problems = {};
  for (const { path } of issues) {
    const [part] = path.map(String);
    if (part === "name")
      problems.name = [text("segmentationName", { max: SEGMENTATION_LIMITS.name })];
    else if (part === "labels") problems.labels = [text("segmentationLabel")];
    else if (part === "bounds") problems.bounds = [text("segmentationBounds")];
    else if (part === "criteria" || part === "sourceCriteria")
      problems[part] = [text("segmentationCriteria")];
    else if (part?.endsWith("Field")) problems[part] = [text("segmentationField")];
    else if (part === "module" || part === "source" || part === "link")
      problems.module = [text("segmentationModule")];
    else problems.segmentation = [text("invalidChange")];
  }
  return problems;
}

const runningKey = Symbol.for("mepcity.records.segmentation.running");
const shared = globalThis as typeof globalThis & { [runningKey]?: Set<string> };
shared[runningKey] ??= new Set();
/** Organizations this process is counting for; its module copies share them. */
const running = shared[runningKey];
const pause = () => new Promise<void>((resolve) => setImmediate(resolve));

const isNumber = (field: FieldDefinition) =>
  ["integer", "bigint", "double", "currency"].includes(field.dataType) && isStored(field);
const isDate = (field: FieldDefinition) =>
  (field.dataType === "date" || field.dataType === "datetime") && isStored(field);

/** Segmentations of one organization; for administrators alone. */
export class SegmentationService {
  constructor(
    private readonly context: OrgContext,
    private readonly options: {
      access?: AccessLoader;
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
    const allowed =
      this.context.role === "admin" ||
      (access && (await access(this.context)).profileKind === "administrator");
    if (!allowed) throw new ForbiddenError(undefined, "permission_denied");
    return this.open();
  }

  private fields(store: FixtureStore, module: string): readonly FieldDefinition[] {
    const { metadata } = store.schema ?? fixtureSchemaCoordinator();
    return metadata.readEffectiveSync(this.context.orgId, module).fields;
  }
  private fieldMap(store: FixtureStore, module: string): ReadonlyMap<string, FieldDefinition> {
    return new Map(this.fields(store, module).map((field) => [field.apiName, field]));
  }

  /** The newest change first. */
  async list(): Promise<readonly Segmentation[]> {
    const store = await this.managed();
    return [...store.segmentations.values()].sort((a, b) =>
      a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0,
    );
  }

  async get(id: string): Promise<Segmentation> {
    return existing(await this.managed(), id);
  }

  /** The modules that can be segmented, each with the modules that can be counted for it. */
  async choices(): Promise<SegmentChoice[]> {
    return this.choicesOf(await this.managed());
  }

  private choicesOf(store: FixtureStore): SegmentChoice[] {
    const modules = new Map<string, readonly FieldDefinition[]>();
    for (const name of store.modules.keys()) {
      try {
        modules.set(name, this.fields(store, name));
      } catch (error) {
        // Rows of a module this version lacks stay in the store.
        if (!(error instanceof NotFoundError)) throw error;
      }
    }
    const choices = new Map<string, SegmentChoice>();
    for (const [source, fields] of modules) {
      const dates = fields.filter(isDate).map(({ apiName }) => apiName);
      const amounts = fields
        .filter((field) => field.dataType === "currency" && isStored(field))
        .map(({ apiName }) => apiName);
      if (!dates.length || !amounts.length) continue;
      for (const { apiName, dataType, lookup } of fields) {
        const target = lookup?.module;
        const targetFields = target ? modules.get(target) : undefined;
        if (dataType !== "lookup" || !target || !targetFields || target === source) continue;
        const choice = choices.get(target) ?? {
          module: target,
          sources: [],
          numbers: targetFields.filter(isNumber).map((field) => field.apiName),
        };
        choices.set(target, choice);
        const known = choice.sources.find(({ module }) => module === source);
        if (known) known.links.push(apiName);
        else choice.sources.push({ module: source, links: [apiName], dates, amounts });
      }
    }
    return [...choices.values()];
  }

  private parse(store: FixtureStore, input: unknown): SegmentationInput {
    const result = segmentationSchema.safeParse(input);
    if (!result.success) throw new ValidationError(schemaProblems(result.error.issues));
    const { data } = result;
    const problems: Problems = {};
    const choice = this.choicesOf(store).find(({ module }) => module === data.module);
    const source = choice?.sources.find(({ module }) => module === data.source);
    if (!choice || !source?.links.includes(data.link))
      throw new ValidationError({ module: [text("segmentationModule")] });
    const need = (key: string, names: readonly string[], name: string | null) => {
      if (name !== null && !names.includes(name)) problems[key] = [text("segmentationField")];
    };
    need("recencyField", source.dates, data.recencyField);
    need("monetaryField", source.amounts, data.monetaryField);
    need("frequencyField", choice.numbers, data.frequencyField);
    for (const [key, module] of [
      ["criteria", data.module],
      ["sourceCriteria", data.source],
    ] as const) {
      const criteria = data[key];
      if (!criteria) continue;
      const fields = new Map(
        this.fields(store, module)
          .filter(isScorable)
          .map((field) => [field.apiName, field]),
      );
      if (
        criteria.rows.some(({ field }) => !fields.has(field)) ||
        criteriaProblem(criteria, fields)
      )
        problems[key] = [text("segmentationCriteria")];
    }
    if (data.method === "manual") {
      const ordered = MEASURES.every((measure) => {
        const list = data.bounds[measure];
        return (
          list.length === data.maxScore - 1 &&
          (measure !== "recency" || list.every((days) => Number.isInteger(days) && days >= 0)) &&
          list.every((value, index) => {
            const above = list[index - 1];
            return above === undefined || (measure === "recency" ? value > above : value < above);
          })
        );
      });
      if (!ordered) problems.bounds = [text("segmentationBounds")];
    }
    const names = data.labels.map(({ name }) => foldCase(name));
    if (
      new Set(names).size !== names.length ||
      new Set(data.labels.map(({ id }) => id)).size !== names.length ||
      data.labels.some((label) => MEASURES.some((measure) => label[measure][1] > data.maxScore))
    )
      problems.labels = [text("segmentationLabel")];
    if (Object.keys(problems).length) throw new ValidationError(problems);
    return data.method === "manual"
      ? data
      : { ...data, bounds: { recency: [], frequency: [], monetary: [] } };
  }

  /** Creates a draft, or replaces `before` while it still has that revision. */
  async save(input: unknown, before?: { id: string; revision: number }): Promise<Segmentation> {
    const store = await this.managed();
    const timeZone = (await this.options.timeZone?.()) ?? DEFAULT_ORGANIZATION_TIME_ZONE;
    const saved = await this.unit(store, async () => {
      const next = this.parse(store, input);
      const current = before && existing(store, before.id);
      if (current && current.revision !== before.revision)
        throw new ConflictError(text("segmentationStale"));
      if (
        current &&
        (["module", "source", "link"] as const).some((key) => current[key] !== next[key])
      )
        throw new ValidationError({ module: [text("segmentationFixed")] });
      const others = [...store.segmentations.values()].filter(({ id }) => id !== current?.id);
      if (others.some(({ name }) => foldCase(name) === foldCase(next.name)))
        throw new ValidationError({ name: [text("segmentationNameTaken")] });
      if (
        !current &&
        others.filter(({ status }) => status === "draft").length >= SEGMENTATION_LIMITS.drafts
      )
        throw new ValidationError({
          name: [text("segmentationDrafts", { max: SEGMENTATION_LIMITS.drafts })],
        });
      const stamp = this.now().toISOString();
      const rescaled =
        current && (current.maxScore !== next.maxScore || current.method !== next.method);
      const record: Segmentation = {
        ...next,
        id: current?.id ?? randomUUID(),
        status: current?.status ?? "draft",
        timeZone,
        epoch: (current?.epoch ?? 0) + (rescaled ? 1 : 0),
        revision: (current?.revision ?? 0) + 1,
        createdBy: current?.createdBy ?? this.context.userId,
        createdAt: current?.createdAt ?? stamp,
        updatedBy: this.context.userId,
        updatedAt: stamp,
        run: current?.run ?? null,
      };
      const recount =
        record.status === "published" && !(current && sameValue(counted(current), counted(record)));
      return put(store, recount ? { ...record, run: this.started(store, record) } : record);
    });
    this.go();
    return saved;
  }

  /** Counts all records and shows the result; another published segmentation gives way. */
  async publish(id: string): Promise<Segmentation> {
    const store = await this.managed();
    const saved = await this.unit(store, async () => {
      const segmentation = existing(store, id);
      if (segmentation.status === "published") return segmentation;
      this.parse(store, inputOf(segmentation));
      const used = [...store.segmentations.values()].filter(({ status }) => status !== "draft");
      if (segmentation.status === "draft" && used.length >= SEGMENTATION_LIMITS.used)
        throw new ConflictError(text("segmentationUsed", { max: SEGMENTATION_LIMITS.used }));
      await this.offer(store, segmentation.module);
      for (const other of used)
        if (other.status === "published") put(store, this.touched({ ...other, ...OFF(other) }));
      return put(
        store,
        this.touched({
          ...segmentation,
          status: "published",
          run: this.started(store, segmentation),
        }),
      );
    });
    this.go();
    return saved;
  }

  /** The segments disappear from every record at once, and nothing is counted any more. */
  async unpublish(id: string): Promise<Segmentation> {
    const store = await this.managed();
    return this.unit(store, async () => {
      const segmentation = existing(store, id);
      return segmentation.status === "published"
        ? put(store, this.touched({ ...segmentation, ...OFF(segmentation) }))
        : segmentation;
    });
  }

  async remove(id: string): Promise<Segmentation> {
    const store = await this.managed();
    return this.unit(store, async () => {
      const segmentation = existing(store, id);
      const rest = new Map(store.segmentations);
      rest.delete(id);
      store.segmentations = rest;
      return segmentation;
    });
  }

  /** Counts again without waiting for the daily count. Returns at once. */
  async run(id: string): Promise<Segmentation> {
    const store = await this.managed();
    const started = await this.unit(store, async () => {
      const segmentation = existing(store, id);
      if (segmentation.status !== "published")
        throw new ConflictError(text("segmentationNotPublished"));
      if (segmentation.run && !segmentation.run.finishedAt) return segmentation;
      return put(store, { ...segmentation, run: this.started(store, segmentation) });
    });
    this.go();
    return started;
  }

  private go(): void {
    void this.resume().catch((error) => console.error("Segmentation stopped", error));
  }

  /**
   * Finishes a started count, also one that a restart interrupted, and starts the daily one when
   * it is due. For the server itself, which calls it after a start and from time to time.
   */
  async resume(): Promise<void> {
    const { orgId } = this.context;
    if (running.has(orgId)) return;
    running.add(orgId);
    try {
      const store = await this.open();
      for (;;) {
        const due = [...store.segmentations.values()].find(({ status }) => status === "published");
        if (!due) return;
        if (!due.run || due.run.finishedAt) {
          const last = Date.parse(due.run?.startedAt ?? "");
          if (this.now().getTime() - last < DAY_MS) return;
          await store.transact(() => {
            const now = store.segmentations.get(due.id);
            if (now?.status === "published") put(store, { ...now, run: this.started(store, now) });
          });
        }
        await this.count(store, due.id);
      }
    } finally {
      running.delete(orgId);
    }
  }

  /** Works everything out first, then stores it in small commits with a pause after each. */
  private async count(store: FixtureStore, id: string): Promise<void> {
    const segmentation = store.segmentations.get(id);
    const { run } = segmentation ?? {};
    if (!segmentation || !run || run.finishedAt) return;
    const { modules } = store;
    const results = await countSegments(
      segmentation,
      modules,
      (module) => this.fieldMap(store, module),
      new Date(run.startedAt),
    );
    const ids = [...(modules.get(segmentation.module)?.records.keys() ?? [])];
    for (let from = 0; ; from += CHUNK) {
      const part = ids.slice(from, from + CHUNK);
      const more = await store.transact(() => {
        const now = store.segmentations.get(id);
        // Changed, switched off or deleted meanwhile: `resume` looks what there is to do now.
        if (now?.status !== "published" || now.run?.id !== run.id) return false;
        const moduleState = store.modules.get(now.module);
        const changed = part.flatMap((recordId): RecordData[] => {
          const record = moduleState?.records.get(recordId);
          if (!record) return [];
          const next = withSegment(record, results.get(recordId));
          return next === record ? [] : [next];
        });
        if (moduleState && changed.length) {
          const records = new Map(moduleState.records);
          for (const record of changed) records.set(record.id, record);
          store.modules = new Map(store.modules).set(now.module, { ...moduleState, records });
        }
        const done = from + part.length;
        const finished = done >= ids.length;
        put(store, {
          ...now,
          run: {
            ...now.run,
            done,
            total: ids.length,
            finishedAt: finished ? this.now().toISOString() : null,
          },
        });
        return !finished;
      });
      if (!more) return;
      await pause();
    }
  }

  private started(store: FixtureStore, { module }: { module: string }): SegmentationRun {
    return {
      id: randomUUID(),
      startedAt: this.now().toISOString(),
      done: 0,
      total: store.modules.get(module)?.records.size ?? 0,
      finishedAt: null,
    };
  }
  private touched(segmentation: Segmentation): Segmentation {
    return {
      ...segmentation,
      revision: segmentation.revision + 1,
      updatedBy: this.context.userId,
      updatedAt: this.now().toISOString(),
    };
  }

  private unit<T>(store: FixtureStore, work: () => Promise<T>): Promise<T> {
    return store.startUnit(work) ?? work();
  }

  /** The module gets its segment fields when a segmentation of it is first published. */
  private async offer(store: FixtureStore, module: string): Promise<void> {
    const { orgId } = this.context;
    const { metadata } = store.schema ?? fixtureSchemaCoordinator();
    const effective = metadata.readEffectiveSync(orgId, module);
    const ids = SEGMENT_FIELDS.map((name) => `${SYSTEM_FIELD_PREFIX}${name}`);
    if (effective.fields.some((field) => field.id === ids[0])) return;
    const taken = [...effective.fields, ...metadata.retiredFields(orgId, module)].find((field) =>
      SEGMENT_FIELDS.some((name) => foldCase(name) === foldCase(field.apiName)),
    );
    if (taken)
      throw new ValidationError({
        module: [text("segmentationFieldTaken", { field: taken.apiName })],
      });
    await metadata.applyPatch(
      orgId,
      module,
      effective.revision,
      { addFields: SEGMENT_FIELDS.map(segmentField) },
      {
        actorId: this.context.userId,
        operation: "segmentation.add",
        targetIds: ids,
        timestamp: this.now().toISOString(),
      },
    );
  }
}

/** What an unpublished one becomes; a count that is under way ends without a result. */
const OFF = ({ run, updatedAt }: Segmentation) => ({
  status: "unpublished" as const,
  run: run && !run.finishedAt ? { ...run, finishedAt: updatedAt } : run,
});

const inputOf = (segmentation: Segmentation): SegmentationInput => {
  const { id, status, timeZone, epoch, revision, run, ...rest } = segmentation;
  const { createdBy, createdAt, updatedBy, updatedAt, ...input } = rest;
  return input;
};
/** The part that decides about scores; names and labels are looked up while reading. */
const counted = (segmentation: Segmentation) => {
  const { name, description, labels, ...rest } = inputOf(segmentation);
  return { ...rest, timeZone: segmentation.timeZone };
};

function existing(store: FixtureStore, id: string): Segmentation {
  const segmentation = store.segmentations.get(id);
  if (!segmentation) throw new NotFoundError(text("segmentationMissing"));
  return segmentation;
}
function put(store: FixtureStore, segmentation: Segmentation): Segmentation {
  store.segmentations = new Map(store.segmentations).set(segmentation.id, segmentation);
  return segmentation;
}
