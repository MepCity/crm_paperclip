import { moduleInstalled } from "../../apps";
import { isAppError } from "../../errors";
import { copyTells } from "../../masking/model";
import { governingMasking } from "../../masking/store";
import type { FieldDefinition, FieldValue, RecordData } from "../../records/contract";
import { matches } from "../../records/fixture/query";
import type { OrgContext } from "../../tenancy/types";
import type { StepResult } from "../actions";
import { criteriaTree } from "../model";
import type { RuleCriteria } from "../pattern";
import { type RuleRecordsFactory, sameFieldValue } from "../records";
import type { StoredRun } from "../rows";
import { joinGroup, membersOf } from "./follow";
import {
  type CreateRecordAction,
  type FieldValueRow,
  readStep,
  type UpdateRecordsAction,
} from "./model";

export interface ConnectedStep {
  ctx: OrgContext;
  orgId: string;
  run: StoredRun;
  index: number;
  /** The record that started the trigger. */
  record: RecordData;
  records: ReturnType<RuleRecordsFactory>;
  timeZone: string;
  now: Date;
  fiscalYear?: OrgContext["fiscalYear"];
}

const TEXT = ["text", "textarea", "email", "phone", "website"];

function valuesOf(
  { run, record }: ConnectedStep,
  rows: readonly FieldValueRow[],
  target: readonly FieldDefinition[],
  source: readonly FieldDefinition[],
): Record<string, FieldValue> {
  return Object.fromEntries(
    rows.map(({ field, from }): [string, FieldValue] => {
      if (from.kind === "record") return [field, { module: run.module, id: record.id }];
      if (from.kind === "value") return [field, from.value as FieldValue];
      const value = record.fields[from.field] ?? null;
      const type = target.find(({ apiName }) => apiName === field)?.dataType ?? "";
      if (value === null || !TEXT.includes(type)) return [field, value];
      // A pick list is read by its name, as in a text of a rule.
      const option = source
        .find(({ apiName }) => apiName === from.field)
        ?.picklist?.find(({ storedValue }) => storedValue === value);
      return [field, option?.displayValue ?? String(value)];
    }),
  );
}

/**
 * Stops a copy of a masked value into a field that others can read: whoever may change the record
 * could start it to see the value.
 */
async function maskedCopy(
  { ctx, run }: ConnectedStep,
  { module, values }: Pick<CreateRecordAction | UpdateRecordsAction, "module" | "values">,
): Promise<StepResult | null> {
  const copies = values.flatMap(({ field, from }) =>
    from.kind === "field" ? [[from.field, field] as const] : [],
  );
  if (!copies.length) return null;
  const masked = (await governingMasking(ctx))?.fields;
  const told = copies.filter(([from, to]) => copyTells(masked, [run.module, from], [module, to]));
  if (!told.length) return null;
  const detail = told.map(([from, to]) => `${from} → ${module}.${to}`).join(", ");
  return { state: "failed", reason: "masked_copy", detail: detail.slice(0, 500) };
}

export async function createConnected(
  step: ConnectedStep,
  action: CreateRecordAction,
): Promise<StepResult> {
  const { orgId, run, index, record, records } = step;
  const place = readStep(run.path.at(-1));
  if (!place) return { state: "failed", reason: "rule_off" };
  // A module of an app that is not installed is there for no rule either (ADR 0059).
  if (!(await moduleInstalled(orgId, action.module)))
    return { state: "skipped", reason: "app_removed", detail: action.module };
  const refusal = await maskedCopy(step, action);
  if (refusal) return refusal;
  const [target, source] = await Promise.all([
    records.getModule(action.module),
    records.getModule(run.module),
  ]);
  const values = valuesOf(step, action.values, target.fields, source.fields);
  const owner = record.fields.Owner;
  const created = await records.create(
    action.module,
    { Owner: typeof owner === "string" && owner ? owner : run.actorUserId, ...values },
    // The same key again gives back the record of the first time.
    { idempotencyKey: `automation:${run.id}:${index}` },
  );
  return {
    state: "done",
    detail: action.module,
    // The write already told the workflow; this is for one that was cut off in between.
    also: async (tx) => {
      await joinGroup(tx, orgId, {
        workflowId: place.workflow,
        groupId: place.group,
        module: action.module,
        recordId: created.id,
      });
    },
  };
}

/** Changes the connected records one by one; one that refuses does not stop the others. */
export async function updateConnected(
  step: ConnectedStep,
  action: UpdateRecordsAction,
): Promise<StepResult> {
  const { orgId, run, records, timeZone, now, fiscalYear } = step;
  const runtime = { userId: run.actorUserId, now, timeZone, fiscalYear };
  const place = readStep(run.path.at(-1));
  if (!place) return { state: "failed", reason: "rule_off" };
  // A module of an app that is not installed is there for no rule either (ADR 0059).
  if (!(await moduleInstalled(orgId, action.module)))
    return { state: "skipped", reason: "app_removed", detail: action.module };
  const refusal = await maskedCopy(step, action);
  if (refusal) return refusal;
  const [target, source] = await Promise.all([
    records.getModule(action.module),
    records.getModule(run.module),
  ]);
  const values = valuesOf(step, action.values, target.fields, source.fields);
  const fields = new Map(target.fields.map((field) => [field.apiName, field]));
  const tree =
    action.target === "selected" ? criteriaTree(action.criteria as RuleCriteria | null) : null;
  const ids =
    action.target === "current" ? [run.recordId] : await membersOf(orgId, place, action.module);
  const refused: string[] = [];
  let locked = 0;
  let found = 0;
  for (const id of ids) {
    try {
      const record = await records.get(action.module, id);
      if (tree && !matches(record, tree, runtime, fields)) continue;
      found++;
      if (
        Object.entries(values).some(([name, value]) => !sameFieldValue(record.fields[name], value))
      )
        await records.update(action.module, id, values);
    } catch (error) {
      if (!isAppError(error)) throw error;
      if (error.code === "not_found") continue;
      if (error.code.startsWith("record_locked")) locked++;
      refused.push(error.message);
    }
  }
  if (refused.length && locked === refused.length)
    return { state: "failed", reason: "approval_lock", detail: `${locked}/${found}` };
  if (refused.length)
    return {
      state: "failed",
      reason: "error",
      detail: `${refused.length}/${found}: ${refused[0]}`.slice(0, 500),
    };
  return found
    ? { state: "done", detail: `${action.module}: ${found}` }
    : { state: "skipped", reason: "no_match" };
}
