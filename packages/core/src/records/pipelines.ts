import type { FieldDefinition, FieldValue, PicklistOption, PicklistStageMeta } from "./contract";
import { type FieldDependency, NO_CHOICE } from "./field-dependencies";
import { changedField, isEmptyValue } from "./validation-rules";

/** The field that says which pipeline a deal is in; there once an organization has pipelines. */
export const PIPELINE_FIELD = "Pipeline";
export const PIPELINE_FIELD_ID = "system:Pipeline";
export const STAGE_FIELD_ID = "field:Stage";
export const STANDARD_PIPELINE = "Standard";

export const STAGE_CATEGORIES = ["Open", "Closed Won", "Closed Lost"] as const;
export type StageCategory = PicklistStageMeta["category"];
/** Forecast categories an open stage can have; the custom ones exist once they have a name. */
export const OPEN_FORECAST_CATEGORIES = [
  "Pipeline",
  "Best Case",
  "Committed",
  "Custom 1",
  "Custom 2",
] as const;

/** The forecast categories that go with a record category. Won and lost leave no choice. */
export function forecastCategoriesOf(category: StageCategory): readonly string[] {
  if (category === "Closed Won") return ["Closed"];
  if (category === "Closed Lost") return ["Omitted"];
  return OPEN_FORECAST_CATEGORIES;
}

/** The stages of every pipeline as a dependency of the stage on the pipeline, in their order. */
export const pipelineDependency = (
  dependencies: readonly FieldDependency[] | undefined,
): FieldDependency | undefined =>
  dependencies?.find(({ parent, child, ordered }) =>
    Boolean(ordered && parent === PIPELINE_FIELD && child === "Stage"),
  );

type Fields = Record<string, FieldValue>;
const chosen = (value: FieldValue | undefined): string | undefined =>
  typeof value === "string" && !isEmptyValue(value) && value !== NO_CHOICE ? value : undefined;

/**
 * Keeps the pipeline and the stage of a deal together, in place. A deal always has a pipeline:
 * without one in the write it keeps its own, or gets the default one or else the first that has
 * its stage. Answers why a person's write cannot stand: the stage they chose is not in the
 * pipeline, or the new pipeline needs a stage of its own. Automated work is not stopped: it stays
 * on the stage the deal had, or starts at the first stage of its new pipeline.
 */
export function settlePipeline(
  { values }: Pick<FieldDependency, "values">,
  defaultPipeline: string | undefined,
  fields: Fields,
  before: Readonly<Fields> | undefined,
  input: Readonly<Record<string, FieldValue | undefined>>,
  strict: boolean,
): "misfit" | "stage" | null {
  const stage = chosen(fields.Stage);
  const has = (pipeline: string) => Boolean(stage && values[pipeline]?.includes(stage));
  const current = chosen(before?.[PIPELINE_FIELD]);
  const given = chosen(input[PIPELINE_FIELD]);
  const pipeline = given ?? current;
  if (pipeline && !Object.hasOwn(values, pipeline)) {
    // A deal that was closed in a pipeline that is gone keeps its name until it moves again.
    if (pipeline === current && before && !changedField(before, fields, "Stage")) {
      fields[PIPELINE_FIELD] = pipeline;
      return null;
    }
    // Any other name is no option; the field's own check has refused it already.
  } else if (pipeline) {
    fields[PIPELINE_FIELD] = pipeline;
    if (!stage || has(pipeline)) return null;
    if (before && pipeline === current) {
      // A stage from before the pipeline stays until the deal moves.
      if (!changedField(before, fields, "Stage")) return null;
      if (strict) return "misfit";
      fields.Stage = before.Stage ?? null;
      return null;
    }
    if (strict)
      return chosen(input.Stage) && (!before || changedField(before, fields, "Stage"))
        ? "misfit"
        : "stage";
    fields.Stage = values[pipeline]?.[0] ?? null;
    return null;
  }
  const names = Object.keys(values);
  const home = defaultPipeline ?? names[0];
  const fitting = home && has(home) ? home : names.find(has);
  fields[PIPELINE_FIELD] = fitting ?? home ?? null;
  if (fitting || !stage || !home) return null;
  if (strict) return "misfit";
  fields.Stage = values[home]?.[0] ?? null;
  return null;
}

export interface DealStage extends PicklistStageMeta {
  /** Stored value; stays when the stage is renamed. */
  value: string;
  label: string;
}
export const stagesOf = (options: readonly PicklistOption[] | undefined): DealStage[] =>
  (options ?? []).map(({ storedValue, displayValue, stage }) => ({
    value: storedValue,
    label: displayValue,
    ...(stage ?? { probability: 0, forecastCategory: "Pipeline", category: "Open" }),
  }));

/** The pipelines of the metadata, in order. */
export function pipelinesOf(metadata: {
  fields: readonly FieldDefinition[];
  fieldDependencies?: readonly FieldDependency[];
}): { value: string; label: string; isDefault: boolean; stages: readonly string[] }[] {
  const dependency = pipelineDependency(metadata.fieldDependencies);
  const field = metadata.fields.find(({ apiName }) => apiName === PIPELINE_FIELD);
  if (!dependency || !field) return [];
  return (field.picklist ?? []).flatMap(({ storedValue, displayValue }) => {
    const stages = dependency.values[storedValue];
    return stages
      ? [
          {
            value: storedValue,
            label: displayValue,
            isDefault: field.defaultValue === storedValue,
            stages,
          },
        ]
      : [];
  });
}
