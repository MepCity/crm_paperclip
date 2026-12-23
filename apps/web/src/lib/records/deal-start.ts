import type { ModuleMetadata, PicklistOption } from "@crm/core/records";
import { offeredOptions } from "@crm/core/records/field-dependencies";
import { PIPELINE_FIELD, pipelinesOf } from "@crm/core/records/pipelines";

/**
 * Where a deal made by a conversion starts: the chosen or default pipeline with its stages, and
 * the chosen stage while the pipeline has it, else the first one.
 */
export function dealStart(
  deals: ModuleMetadata | undefined,
  chosen: { pipeline: string | null; stage: string | null },
): {
  pipelines: { id: string; label: string }[];
  pipeline: string | undefined;
  stages: readonly PicklistOption[];
  stage: string;
  fields: Record<string, string>;
} {
  const all = deals ? pipelinesOf(deals) : [];
  const pipeline = (
    all.find(({ value }) => value === chosen.pipeline) ??
    all.find(({ isDefault }) => isDefault) ??
    all[0]
  )?.value;
  const field = deals?.fields.find(({ apiName }) => apiName === "Stage");
  const stages =
    (field && offeredOptions(deals?.fieldDependencies, field, { [PIPELINE_FIELD]: pipeline })) ??
    [];
  const stage =
    (stages.find(({ storedValue }) => storedValue === chosen.stage) ?? stages[0])?.storedValue ??
    "";
  return {
    pipelines: all.map(({ value, label }) => ({ id: value, label })),
    pipeline,
    stages,
    stage,
    fields: { ...(pipeline ? { [PIPELINE_FIELD]: pipeline } : {}), Stage: stage },
  };
}
