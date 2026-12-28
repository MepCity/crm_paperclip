import { randomUUID } from "node:crypto";
import type { CustomizationField } from "../../customization/types";
import type { OrgContext } from "../../tenancy/types";
import { foldCase } from "../../text";
import type { FieldDefinition, RecordData } from "../contract";
import { SYSTEM_FIELD_PREFIX } from "../currencies";
import { isPicklistHistoryModule } from "../picklist-history";
import { isStored } from "../scoring";
import {
  MEASURES,
  RECOUNT_HOURS,
  type ScoringInput,
  type SegmentationRun,
  type SegmentChoice,
} from "../segmentation";
import { fixtureSchemaCoordinator } from "./metadata-projection";
import type { FixtureStore } from "./store";

/**
 * What segmentation and account-based marketing share: a value that the server works out for every
 * record of a module, in the background, daily, and stored in small commits (ADR 0036, ADR 0050).
 */

const CHUNK = 500;
const pause = () => new Promise<void>((resolve) => setImmediate(resolve));

export const isUnfinished = (run: SegmentationRun | null) => Boolean(run && !run.finishedAt);
export const isDue = (run: SegmentationRun | null, now: Date) =>
  now.getTime() - Date.parse(run?.startedAt ?? "1970-01-01") >= RECOUNT_HOURS * 3_600_000;

export const startedRun = (store: FixtureStore, module: string, now: Date): SegmentationRun => ({
  id: randomUUID(),
  startedAt: now.toISOString(),
  done: 0,
  total: store.modules.get(module)?.records.size ?? 0,
  finishedAt: null,
});

/** Runs `work` unless this process already does it for the organization. */
export async function oneAtATime(running: Set<string>, orgId: string, work: () => Promise<void>) {
  if (running.has(orgId)) return;
  running.add(orgId);
  try {
    await work();
  } finally {
    running.delete(orgId);
  }
}

/**
 * Stores the outcome of a count record by record, some hundred in one commit with a pause after
 * each, and the progress with them. A restart begins again; what is already right is not written.
 */
export async function storeInParts(
  store: FixtureStore,
  module: string,
  run: SegmentationRun,
  clock: () => Date,
  count: {
    /** The run of now: another one, or none, ends this one. */
    running(): SegmentationRun | null;
    /** The same object when nothing is new. */
    result(record: RecordData): RecordData;
    progress(run: SegmentationRun): void;
  },
): Promise<void> {
  const ids = [...(store.modules.get(module)?.records.keys() ?? [])];
  for (let from = 0; ; from += CHUNK) {
    const part = ids.slice(from, from + CHUNK);
    const more = await store.transact(() => {
      const now = count.running();
      if (now?.id !== run.id) return false;
      const moduleState = store.modules.get(module);
      const changed = part.flatMap((id): RecordData[] => {
        const record = moduleState?.records.get(id);
        if (!record) return [];
        const next = count.result(record);
        return next === record ? [] : [next];
      });
      if (moduleState && changed.length) {
        const records = new Map(moduleState.records);
        for (const record of changed) records.set(record.id, record);
        store.modules = new Map(store.modules).set(module, { ...moduleState, records });
      }
      const done = from + part.length;
      const finished = done >= ids.length;
      count.progress({
        ...now,
        done,
        total: ids.length,
        finishedAt: finished ? clock().toISOString() : null,
      });
      return !finished;
    });
    if (!more) return;
    await pause();
  }
}

/** Definition of a read-only field that the server fills. */
export const givenField = (
  apiName: string,
  label: string,
  dataType: "text" | "integer",
): CustomizationField => ({
  id: `${SYSTEM_FIELD_PREFIX}${apiName}`,
  lifecycle: "active",
  apiName,
  label,
  dataType,
  required: false,
  readOnly: true,
  unique: false,
  massUpdate: false,
  views: { view: true, create: false, edit: false, quickCreate: false },
});

/** Adds such fields to a module that does not have them yet. */
export async function offerFields(
  store: FixtureStore,
  { orgId, userId }: OrgContext,
  module: string,
  fields: readonly CustomizationField[],
  { operation, now, taken }: { operation: string; now: Date; taken(field: string): Error },
): Promise<void> {
  const { metadata } = store.schema ?? fixtureSchemaCoordinator();
  const effective = metadata.readEffectiveSync(orgId, module);
  if (effective.fields.some((field) => field.id === fields[0]?.id)) return;
  const names = new Set(fields.map(({ apiName }) => foldCase(apiName)));
  const other = [...effective.fields, ...metadata.retiredFields(orgId, module)].find(
    ({ apiName }) => names.has(foldCase(apiName)),
  );
  if (other) throw taken(other.apiName);
  await metadata.applyPatch(
    orgId,
    module,
    effective.revision,
    { addFields: [...fields] },
    {
      actorId: userId,
      operation,
      targetIds: fields.map(({ id }) => id),
      timestamp: now.toISOString(),
    },
  );
}

const isNumber = (field: FieldDefinition) =>
  ["integer", "bigint", "double", "currency"].includes(field.dataType) && isStored(field);
const isDate = (field: FieldDefinition) =>
  (field.dataType === "date" || field.dataType === "datetime") && isStored(field);

export const moduleFields = (
  store: FixtureStore,
  orgId: string,
  module: string,
): readonly FieldDefinition[] => {
  const { metadata } = store.schema ?? fixtureSchemaCoordinator();
  return metadata.readEffectiveSync(orgId, module).fields;
};

/** The fields of every module that can be configured for counting. */
export function allFields(
  store: FixtureStore,
  orgId: string,
): ReadonlyMap<string, readonly FieldDefinition[]> {
  const modules = new Map<string, readonly FieldDefinition[]>();
  const { metadata } = store.schema ?? fixtureSchemaCoordinator();
  for (const name of store.modules.keys()) {
    if (isPicklistHistoryModule(name) || !metadata.organizationHas(orgId, name)) continue;
    modules.set(name, moduleFields(store, orgId, name));
  }
  return modules;
}

/** The modules that can be scored, each with the modules that can be counted for it. */
export function segmentChoices(store: FixtureStore, orgId: string): SegmentChoice[] {
  const modules = allFields(store, orgId);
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

/** Whether the limits go from hard to easy, and whether the labels are of this scale. */
export function scoringProblems(data: ScoringInput): { bounds: boolean; labels: boolean } {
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
  return {
    bounds: data.method === "manual" && !ordered,
    labels:
      !areDistinct(data.labels) ||
      data.labels.some((label) => MEASURES.some((measure) => label[measure][1] > data.maxScore)),
  };
}

/** Labels with ids and names of their own. */
export const areDistinct = (labels: readonly { id: string; name: string }[]) =>
  new Set(labels.map(({ name }) => foldCase(name))).size === labels.length &&
  new Set(labels.map(({ id }) => id)).size === labels.length;

export const withoutUnusedBounds = <T extends ScoringInput>(data: T): T =>
  data.method === "manual"
    ? data
    : { ...data, bounds: { recency: [], frequency: [], monetary: [] } };
