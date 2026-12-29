import type { FieldValue, PicklistOption, RecordData } from "../../contract";
import { PIPELINE_FIELD, STANDARD_PIPELINE } from "../../pipelines";
import { expectedRevenue } from "../../system-calculations";
import type { FixtureModuleStore } from "../hooks";

/** Rewrites the deals of the store and those of its recycle bin; rows are replaced, not edited. */
export function mapDeals(
  store: FixtureModuleStore,
  change: (record: RecordData) => Record<string, FieldValue> | undefined,
): FixtureModuleStore {
  let touched = false;
  const mapped = (source: ReadonlyMap<string, RecordData>) =>
    new Map(
      [...source].map(([id, row]) => {
        const fields = change(row);
        if (!fields) return [id, row];
        touched = true;
        return [id, { ...row, fields: { ...row.fields, ...fields } }];
      }),
    );
  const next = {
    ...store,
    records: mapped(store.records),
    ...(store.deletedRecords ? { deletedRecords: mapped(store.deletedRecords) } : {}),
  };
  return touched ? next : store;
}

/**
 * Brings deals in line with changed stages, in the commit that publishes them. A deal follows the
 * probability of its stage while it has it; one that somebody gave a probability of its own keeps
 * that. The first pipelines take in every deal there is.
 */
export function withStageChanges(
  store: FixtureModuleStore,
  before: readonly PicklistOption[],
  after: readonly PicklistOption[],
  firstPipelines: boolean,
): FixtureModuleStore {
  const facts = (options: readonly PicklistOption[]) =>
    new Map(options.map(({ storedValue, stage }) => [storedValue, stage]));
  const [old, now] = [facts(before), facts(after)];
  const changed = new Set(
    [...now].flatMap(([value, stage]) => {
      const previous = old.get(value);
      return previous &&
        stage &&
        (previous.probability !== stage.probability || previous.category !== stage.category)
        ? [value]
        : [];
    }),
  );
  if (!changed.size && !firstPipelines) return store;
  return mapDeals(store, ({ fields }) => {
    const next: Record<string, FieldValue> = {};
    if (firstPipelines && !fields[PIPELINE_FIELD]) next[PIPELINE_FIELD] = STANDARD_PIPELINE;
    const stage = String(fields.Stage ?? "");
    const [was, is] = [old.get(stage), now.get(stage)];
    if (changed.has(stage) && was && is) {
      if (was.probability !== is.probability && fields.Probability === was.probability) {
        next.Probability = is.probability;
        next.Expected_Revenue = expectedRevenue(fields.Amount, is.probability);
      }
      if (is.category !== "Closed Lost" && fields.Reason_For_Loss__s)
        next.Reason_For_Loss__s = null;
    }
    return Object.keys(next).length ? next : undefined;
  });
}
