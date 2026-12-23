import { randomUUID } from "node:crypto";
import { z } from "zod";
import { type AccessLoader, adminPermitted } from "../../access-gate";
import { schemaRevision } from "../../customization/coordinator";
import { refusal } from "../../customization/refusals";
import type {
  CustomizationField,
  CustomizationPatch,
  EffectiveModuleDefinition,
  LayoutDefinition,
  PipelineDefinition,
  RuleStamp,
} from "../../customization/types";
import { ForbiddenError, SchemaStaleError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import type { PicklistOption, RecordData } from "../contract";
import {
  type DealStage,
  forecastCategoriesOf,
  PIPELINE_FIELD,
  PIPELINE_FIELD_ID,
  STAGE_CATEGORIES,
  STAGE_FIELD_ID,
  STANDARD_PIPELINE,
  stagesOf,
} from "../pipelines";
import { mapDeals } from "./deals/stage-changes";
import { createFixtureRecordService } from "./index";
import { fixtureSchemaCoordinator } from "./metadata-projection";
import { openRecordStore, readyStore } from "./open-store";
import type { FixtureStore } from "./store";

const DEALS = "Deals";
const text = (max: number) => z.string().trim().min(1).max(max);
const stagesInput = z
  .array(
    z.strictObject({
      /** Absent for a new stage. */
      value: z.string().min(1).optional(),
      label: text(120),
      probability: z.int().min(0).max(100),
      category: z.enum(STAGE_CATEGORIES),
      forecastCategory: z.string(),
    }),
  )
  .min(1)
  .max(200);
const pipelineInput = z.strictObject({
  /** Absent for a new pipeline. */
  id: z.string().optional(),
  name: text(100),
  isDefault: z.boolean(),
  stages: z.array(z.string().min(1)).max(200),
});
const transferInput = z.strictObject({
  to: z.string().min(1),
  /** The stage of the other pipeline for each stage that open deals are in. */
  stages: z.record(z.string(), z.string()),
});
export type StagesInput = z.input<typeof stagesInput>;
export type PipelineInput = z.input<typeof pipelineInput>;
export type TransferInput = z.input<typeof transferInput>;

export interface PipelineRow extends RuleStamp {
  id: string;
  name: string;
  value: string;
  isDefault: boolean;
  stages: readonly string[];
  /** Deals of the pipeline that are still open, by stage. */
  open: Readonly<Record<string, number>>;
  /** All of its deals. */
  deals: number;
}
export interface PipelineSettings {
  revision: string;
  stages: (DealStage & { deals: number })[];
  pipelines: PipelineRow[];
}
export interface TransferResult {
  moved: number;
  /** Open deals that wait for an approval or a review: they keep the name of the old pipeline. */
  locked: number;
}

const sameName = (a: string, b: string) =>
  a.toLocaleLowerCase("tr") === b.toLocaleLowerCase("tr") || a.toLowerCase() === b.toLowerCase();
const repeated = (names: readonly string[]) =>
  names.some((name, index) => names.slice(0, index).some((other) => sameName(name, other)));

function parsed<T>(schema: z.ZodType<T>, input: unknown, key: Parameters<typeof refusal>[2]): T {
  const result = schema.safeParse(input);
  if (!result.success)
    throw refusal(String(result.error.issues[0]?.path.at(-1) ?? "pipeline"), "Invalid.", key);
  return result.data;
}

async function openStore(ctx: OrgContext, now: () => Date): Promise<FixtureStore> {
  await openRecordStore(ctx, now);
  const store = readyStore(ctx, now);
  if (!store) throw new Error("Organization records are not open.");
  return store;
}

/** The pipeline stands before the stage it decides. */
function withPipelineField(layout: LayoutDefinition): LayoutDefinition {
  const before = (list: readonly string[]) =>
    list.flatMap((id) => (id === STAGE_FIELD_ID ? [PIPELINE_FIELD_ID, id] : [id]));
  return {
    ...layout,
    sections: layout.sections.map((section) => ({
      ...section,
      fields: before(section.fields),
      columns: section.columns.map(before),
    })),
  };
}
const optionsOf = (pipelines: readonly PipelineDefinition[]): PicklistOption[] =>
  pipelines.map(({ name, storedValue }) => ({ displayValue: name, storedValue }));

/**
 * Stages of deals and the pipelines they stand in (`admin.moduleCustomization`). The options of
 * the Stage field are the only place that knows a stage's probability, record category and
 * forecast category. Every change is one commit with the deals it touches.
 */
export class PipelineService {
  constructor(
    private readonly context: OrgContext,
    private readonly access?: AccessLoader,
    private readonly options: {
      now?: () => Date;
      /** Throws for a deal that waits for an approval or a review. */
      assertEditable?: (ids: readonly string[]) => Promise<void>;
    } = {},
  ) {}

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private async open(): Promise<FixtureStore> {
    if (!(await adminPermitted(this.context, "moduleCustomization", this.access)))
      throw new ForbiddenError(undefined, "permission_denied");
    return openStore(this.context, () => this.now());
  }

  private effective(store: FixtureStore): EffectiveModuleDefinition {
    const { metadata } = store.schema ?? fixtureSchemaCoordinator();
    return metadata.readEffectiveSync(this.context.orgId, DEALS);
  }

  /** Every deal, those in the recycle bin included: they can come back. */
  private rows(store: FixtureStore): RecordData[] {
    const deals = store.modules.get(DEALS);
    return [...(deals?.records.values() ?? []), ...(deals?.deletedRecords?.values() ?? [])];
  }

  private settings(store: FixtureStore): PipelineSettings {
    const effective = this.effective(store);
    const stages = stagesOf(this.stageField(effective).picklist);
    const openStages = new Set(
      stages.filter(({ category }) => category === "Open").map(({ value }) => value),
    );
    const rows = this.rows(store);
    return {
      revision: schemaRevision(effective),
      stages: stages.map((stage) => ({
        ...stage,
        deals: rows.filter(({ fields }) => fields.Stage === stage.value).length,
      })),
      pipelines: effective.pipelines.map(({ storedValue, ...pipeline }) => {
        const own = rows.filter(({ fields }) => fields[PIPELINE_FIELD] === storedValue);
        const open: Record<string, number> = {};
        for (const { fields } of own) {
          const stage = String(fields.Stage ?? "");
          if (openStages.has(stage)) open[stage] = (open[stage] ?? 0) + 1;
        }
        return { ...pipeline, value: storedValue, open, deals: own.length };
      }),
    };
  }

  async read(): Promise<PipelineSettings> {
    return this.settings(await this.open());
  }

  private stageField(effective: EffectiveModuleDefinition): CustomizationField {
    const field = effective.fields.find(({ id }) => id === STAGE_FIELD_ID);
    if (!field) throw new Error("Deals have no stage.");
    return field;
  }

  /** Runs one change as one commit, on the definitions the administrator was looking at. */
  private async change<T>(
    revision: string,
    work: (store: FixtureStore, effective: EffectiveModuleDefinition) => Promise<T>,
  ): Promise<T> {
    const store = await this.open();
    const run = async () => {
      const effective = this.effective(store);
      if (schemaRevision(effective) !== revision)
        throw new SchemaStaleError(schemaRevision(effective));
      return work(store, effective);
    };
    return store.startUnit(run) ?? run();
  }

  private publish(
    store: FixtureStore,
    effective: EffectiveModuleDefinition,
    patch: CustomizationPatch,
    operation: string,
    targetIds: string[],
  ) {
    const { metadata } = store.schema ?? fixtureSchemaCoordinator();
    return metadata.applyPatch(this.context.orgId, DEALS, effective.revision, patch, {
      actorId: this.context.userId,
      operation,
      targetIds,
      timestamp: this.now().toISOString(),
    });
  }

  /** The whole list in its new order. A stage keeps its stored value whatever it is called. */
  async saveStages(revision: string, input: unknown): Promise<PipelineSettings> {
    const stages = parsed(stagesInput, input, "stageProbability");
    return this.change(revision, async (store, effective) => {
      const field = this.stageField(effective);
      const known = new Map(field.picklist?.map((option) => [option.storedValue, option]));
      if (
        repeated(stages.map(({ label }) => label)) ||
        repeated(stages.flatMap(({ value }) => value ?? [])) ||
        stages.some(({ value }) => value !== undefined && !known.has(value)) ||
        // A new name that a renamed stage is stored under would mix the two up.
        stages.some(
          ({ value, label }) =>
            value === undefined && [...known.keys()].some((stored) => sameName(stored, label)),
        )
      )
        throw refusal("label", "Stage names repeat.", "stageName");
      if (
        stages.some(
          ({ category, forecastCategory }) =>
            !forecastCategoriesOf(category).includes(forecastCategory),
        )
      )
        throw refusal("forecastCategory", "Categories do not fit.", "stageForecast");
      if (
        !(["Open", "Closed Won"] as const).every((kind) => stages.some((s) => s.category === kind))
      )
        throw refusal("category", "A kind of stage is missing.", "stageKinds");
      const kept = new Set(stages.map(({ value }) => value));
      const gone = [...known.keys()].filter((value) => !kept.has(value));
      const definitions = [...store.blueprints.values()];
      this.assertNoBlueprint(definitions, gone, known);
      const picklist = stages.map(
        ({ value, label, probability, category, forecastCategory }): PicklistOption => {
          const color = value === undefined ? undefined : known.get(value)?.color;
          return {
            displayValue: label,
            storedValue: value ?? label,
            ...(color ? { color } : {}),
            stage: { probability, forecastCategory, category },
          };
        },
      );
      const open = new Set(
        picklist
          .filter(({ stage }) => stage?.category === "Open")
          .map(({ storedValue }) => storedValue),
      );
      for (const pipeline of effective.pipelines)
        if (!pipeline.stages.some((stage) => open.has(stage)))
          throw refusal("category", "A pipeline has no open stage left.", "pipelineStages");
      await this.publish(
        store,
        effective,
        { fieldPatches: { [STAGE_FIELD_ID]: { picklist } } },
        "stages.save",
        [STAGE_FIELD_ID],
      );
      return this.settings(store);
    });
  }

  private assertNoBlueprint(
    blueprints: Iterable<{
      module: string;
      field: string;
      name: string;
      removed?: true;
      pipeline?: string;
      draft: { states: readonly { value: string }[] } | null;
      published: { states: readonly { value: string }[] } | null;
    }>,
    stages: readonly string[],
    known: ReadonlyMap<string, PicklistOption>,
    pipeline?: string,
  ): void {
    for (const blueprint of blueprints) {
      if (blueprint.module !== DEALS || blueprint.field !== "Stage" || blueprint.removed) continue;
      if (pipeline !== undefined && blueprint.pipeline !== pipeline) continue;
      const states = [blueprint.draft, blueprint.published].flatMap((item) => item?.states ?? []);
      const used = states.find(({ value }) => stages.includes(value));
      if (used)
        throw refusal("stages", "Used by a blueprint.", "stageInBlueprint", {
          stage: known.get(used.value)?.displayValue ?? used.value,
          blueprint: blueprint.name,
        });
    }
  }

  /**
   * Adds or changes a pipeline. The first one brings the Standard pipeline with every stage, and
   * all deals and stage blueprints there are move into that.
   */
  async savePipeline(revision: string, input: unknown): Promise<PipelineSettings> {
    const value = parsed(pipelineInput, input, "pipelineName");
    return this.change(revision, async (store, effective) => {
      const options = this.stageField(effective).picklist ?? [];
      const known = new Map(options.map((option) => [option.storedValue, option]));
      if (
        repeated(value.stages) ||
        value.stages.some((stage) => !known.has(stage)) ||
        !value.stages.some((stage) => known.get(stage)?.stage?.category === "Open")
      )
        throw refusal("stages", "Unusable stages.", "pipelineStages");
      const at = this.now().toISOString();
      const by = this.context.userId;
      const fresh: RuleStamp = { createdBy: by, createdTime: at, modifiedBy: by, modifiedTime: at };
      const first = !effective.pipelines.length;
      const existing: readonly PipelineDefinition[] = first
        ? [
            {
              id: randomUUID(),
              name: STANDARD_PIPELINE,
              storedValue: STANDARD_PIPELINE,
              isDefault: true,
              stages: options.map(({ storedValue }) => storedValue),
              ...fresh,
            },
          ]
        : effective.pipelines;
      const current = existing.find(({ id }) => id === value.id);
      if (value.id !== undefined && !current)
        throw refusal("pipeline", "Unknown pipeline.", "pipelineMissing");
      if (
        existing.some(
          (pipeline) =>
            pipeline !== current &&
            (sameName(pipeline.name, value.name) || sameName(pipeline.storedValue, value.name)),
        ) ||
        // Deals closed in a deleted pipeline still carry its name.
        (!current &&
          this.rows(store).some(({ fields }) =>
            sameName(String(fields[PIPELINE_FIELD] ?? ""), value.name),
          ))
      )
        throw refusal("name", "The name is taken.", "pipelineName");
      if (current?.isDefault && !value.isDefault)
        throw refusal("isDefault", "No default pipeline.", "pipelineDefault");
      if (current) this.assertStagesFree(store, current, value.stages, known);
      const saved: PipelineDefinition = {
        ...(current ?? { id: randomUUID(), storedValue: value.name, ...fresh }),
        name: value.name,
        isDefault: value.isDefault,
        stages: value.stages,
        modifiedBy: by,
        modifiedTime: at,
      };
      const pipelines = (
        current ? existing.map((item) => (item === current ? saved : item)) : [...existing, saved]
      ).map((item) => (value.isDefault && item !== saved ? { ...item, isDefault: false } : item));
      await this.writePipelines(store, effective, pipelines, "pipeline.save", saved.id);
      if (first)
        store.blueprints = new Map(
          [...store.blueprints].map(([id, blueprint]) => [
            id,
            blueprint.module === DEALS && blueprint.field === "Stage"
              ? { ...blueprint, pipeline: STANDARD_PIPELINE }
              : blueprint,
          ]),
        );
      return this.settings(store);
    });
  }

  private assertStagesFree(
    store: FixtureStore,
    current: PipelineDefinition,
    stages: readonly string[],
    known: ReadonlyMap<string, PicklistOption>,
  ): void {
    const gone = current.stages.filter((stage) => !stages.includes(stage));
    const used = this.rows(store).find(
      ({ fields }) =>
        fields[PIPELINE_FIELD] === current.storedValue && gone.includes(String(fields.Stage)),
    );
    if (used) {
      const stage = String(used.fields.Stage);
      throw refusal("stages", "Deals are in the stage.", "stageInDeals", {
        stage: known.get(stage)?.displayValue ?? stage,
      });
    }
    this.assertNoBlueprint(store.blueprints.values(), gone, known, current.storedValue);
  }

  private async writePipelines(
    store: FixtureStore,
    effective: EffectiveModuleDefinition,
    pipelines: readonly PipelineDefinition[],
    operation: string,
    target: string,
  ): Promise<void> {
    const properties = {
      picklist: optionsOf(pipelines),
      defaultValue: pipelines.find(({ isDefault }) => isDefault)?.storedValue ?? null,
    };
    const patch: CustomizationPatch = effective.pipelines.length
      ? { pipelines, fieldPatches: { [PIPELINE_FIELD_ID]: properties } }
      : {
          pipelines,
          addFields: [
            {
              id: PIPELINE_FIELD_ID,
              apiName: PIPELINE_FIELD,
              label: "Pipeline",
              dataType: "picklist",
              lifecycle: "active",
              required: false,
              readOnly: false,
              unique: false,
              massUpdate: false,
              views: { view: true, create: true, edit: true, quickCreate: true },
              ...properties,
            } as CustomizationField,
          ],
          layouts: effective.layouts.map(withPipelineField),
        };
    await this.publish(store, effective, patch, operation, [target]);
  }

  async reorder(revision: string, ids: readonly string[]): Promise<PipelineSettings> {
    return this.change(revision, async (store, effective) => {
      const byId = new Map(effective.pipelines.map((pipeline) => [pipeline.id, pipeline]));
      const pipelines = [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
      if (pipelines.length !== byId.size || ids.length !== byId.size)
        throw refusal("pipeline", "Unknown pipeline.", "pipelineMissing");
      await this.writePipelines(store, effective, pipelines, "pipeline.reorder", ids[0] ?? DEALS);
      return this.settings(store);
    });
  }

  /**
   * Deletes a pipeline. Its open deals go to the chosen stages of another one; closed deals and
   * those that wait for an approval keep its name. Blueprints of its stages go with it.
   */
  async remove(
    revision: string,
    id: string,
    input?: unknown,
  ): Promise<TransferResult & { name: string; settings: PipelineSettings }> {
    const transfer =
      input === undefined ? undefined : parsed(transferInput, input, "pipelineTransfer");
    const locked = await this.lockedDeals(id);
    return this.change(revision, async (store, effective) => {
      const pipeline = effective.pipelines.find((item) => item.id === id);
      if (!pipeline) throw refusal("pipeline", "Unknown pipeline.", "pipelineMissing");
      if (effective.pipelines.length === 1)
        throw refusal("pipeline", "Last pipeline.", "pipelineLast");
      if (pipeline.isDefault) throw refusal("pipeline", "Default pipeline.", "pipelineDefault");
      const isOpen = new Set(
        stagesOf(this.stageField(effective).picklist).flatMap(({ value, category }) =>
          category === "Open" ? [value] : [],
        ),
      );
      const moves = ({ fields }: RecordData) =>
        fields[PIPELINE_FIELD] === pipeline.storedValue && isOpen.has(String(fields.Stage));
      const target = effective.pipelines.find(
        (item) => item.id === transfer?.to && item !== pipeline,
      );
      if (
        this.rows(store).some(
          (record) =>
            moves(record) &&
            !target?.stages.includes(transfer?.stages[String(record.fields.Stage)] ?? ""),
        )
      )
        throw refusal("stages", "Stages are not mapped.", "pipelineTransfer");
      const placeOf = (record: RecordData) => ({
        [PIPELINE_FIELD]: target?.storedValue ?? null,
        Stage: transfer?.stages[String(record.fields.Stage)] ?? null,
      });
      store.blueprints = new Map(
        [...store.blueprints].filter(
          ([, blueprint]) =>
            !(
              blueprint.module === DEALS &&
              blueprint.field === "Stage" &&
              blueprint.pipeline === pipeline.storedValue
            ),
        ),
      );
      const service = createFixtureRecordService(this.context, {
        system: true,
        source: "automation",
        ...(store.schema ? { schema: store.schema } : {}),
        now: () => this.now(),
      });
      const result: TransferResult = { moved: 0, locked: 0 };
      for (const record of [...(store.modules.get(DEALS)?.records.values() ?? [])]) {
        if (!moves(record)) continue;
        if (locked.has(record.id) || record.fields.Locked__s === true) result.locked++;
        else {
          await service.update(DEALS, record.id, placeOf(record));
          result.moved++;
        }
      }
      // Deals in the recycle bin have no history to write; they come back in the new pipeline.
      const deals = store.modules.get(DEALS);
      if (deals?.deletedRecords) {
        const bin = mapDeals({ ...deals, records: new Map() }, (record) =>
          moves(record) ? placeOf(record) : undefined,
        );
        store.modules = new Map(store.modules).set(DEALS, { ...bin, records: deals.records });
      }
      await this.writePipelines(
        store,
        effective,
        effective.pipelines.filter((item) => item !== pipeline),
        "pipeline.delete",
        id,
      );
      return { ...result, name: pipeline.name, settings: this.settings(store) };
    });
  }

  private async lockedDeals(pipelineId: string): Promise<ReadonlySet<string>> {
    const { assertEditable } = this.options;
    const locked = new Set<string>();
    if (!assertEditable) return locked;
    const store = await this.open();
    const name = this.effective(store).pipelines.find(({ id }) => id === pipelineId)?.storedValue;
    for (const { id, fields } of store.modules.get(DEALS)?.records.values() ?? [])
      if (name !== undefined && fields[PIPELINE_FIELD] === name)
        await assertEditable([id]).catch(() => locked.add(id));
    return locked;
  }
}

/**
 * Forecast categories of open stages, set from the settings of forecasts: the same options, so
 * both pages show one answer. Stages that are not named keep theirs.
 */
export async function saveForecastCategories(
  ctx: OrgContext,
  categories: Readonly<Record<string, string>>,
): Promise<void> {
  const store = await openStore(ctx, () => new Date());
  const { metadata } = store.schema ?? fixtureSchemaCoordinator();
  const work = async () => {
    const effective = metadata.readEffectiveSync(ctx.orgId, DEALS);
    const options = effective.fields.find(({ id }) => id === STAGE_FIELD_ID)?.picklist ?? [];
    let changed = false;
    const picklist = options.map((option) => {
      const next = categories[option.storedValue];
      if (option.stage?.category !== "Open" || !next || option.stage.forecastCategory === next)
        return option;
      if (!forecastCategoriesOf("Open").includes(next)) return option;
      changed = true;
      return { ...option, stage: { ...option.stage, forecastCategory: next } };
    });
    if (!changed) return;
    await metadata.applyPatch(
      ctx.orgId,
      DEALS,
      effective.revision,
      { fieldPatches: { [STAGE_FIELD_ID]: { picklist } } },
      {
        actorId: ctx.userId,
        operation: "stages.forecast",
        targetIds: [STAGE_FIELD_ID],
        timestamp: new Date().toISOString(),
      },
    );
  };
  await (store.startUnit(work) ?? work());
}
