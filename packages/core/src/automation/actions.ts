import { sql } from "drizzle-orm";
import { mayHearOf } from "../access/team-people";
import { notifyTaskAssignee, type TaskNoticeSubject } from "../activity-automation/task-notices";
import { alarmValue } from "../activity-automation/values";
import { rowsOf } from "../approvals/shared";
import type { CircuitStarter } from "../circuits/service";
import { outgoingFields } from "../compliance/limits";
import { isAppError } from "../errors";
import { zonedDay } from "../format";
import type { FunctionArgument } from "../functions/model";
import type { Functions } from "../functions/service";
import { toArgument } from "../functions/values";
import type { MailSendingRefusal } from "../mail/recipient-policy";
import { getNotificationService } from "../notifications";
import type { FieldValue, RecordData, RecordWriteOptions } from "../records/contract";
import { isSandbox } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { pickOwner } from "./assignment";
import type { CreateRecordAction, UpdateRecordsAction } from "./connected/model";
import { createConnected, updateConnected } from "./connected/perform";
import { automationTx, organizationWorkDays } from "./database";
import {
  type AssignmentRecipient,
  type RuleAction,
  type RuleRecipient,
  type RunAction,
  taskParentField,
} from "./model";
import { expandPeople, peopleNames } from "./people";
import { mergeFields, type RuleRecordsFactory, sameFieldValue } from "./records";
import { requestOf, type StoredRun } from "./rows";
import { shift } from "./time";
import { BlockedAddressError, type WebhookSender } from "./webhook";

export type StepResult = Pick<RunAction, "state" | "reason" | "detail"> & {
  /** Stored together with the result, so it happens exactly once. */
  also?: (tx: Transaction) => Promise<void>;
};

export type WorkflowMail = (
  ctx: OrgContext,
  input: {
    idempotencyKey: string;
    module: string;
    recordId: string | null;
    recipients: readonly string[];
    subject: string;
    body: string;
    templateId?: string;
    /** When the action came due, which may be long before a worker does it. */
    requestedAt: string | null;
  },
) => Promise<
  "queued" | "no_mail_account" | "refused" | "default_sender_unavailable" | MailSendingRefusal
>;

interface Step {
  ctx: OrgContext;
  run: StoredRun;
  index: number;
  action: RuleAction | CreateRecordAction | UpdateRecordsAction;
  record: RecordData;
  /** The record is gone; `record` is how it looked. */
  deleted: boolean;
  records: ReturnType<RuleRecordsFactory>;
  timeZone: string;
  now: Date;
  webhook: WebhookSender;
  functions?: FunctionStarter;
  circuits?: CircuitStarter;
  taskNoticeSubject?: TaskNoticeSubject;
  sendMail?: WorkflowMail;
  /** Notes that a call that cannot be repeated is about to leave. */
  beforeSend: () => Promise<void>;
}

/** What the actions that only write records need. */
interface RecordActionStep
  extends Pick<Step, "ctx" | "record" | "deleted" | "timeZone" | "now" | "taskNoticeSubject"> {
  run: Pick<StoredRun, "module" | "actorUserId" | "dueAt" | "askedAt">;
  records: Pick<Step["records"], "getModule" | "create" | "update">;
  /** The same task is made once for it. */
  key: string;
}

const ownerOf = (record: RecordData): string | null => {
  const owner = record.fields.Owner;
  return typeof owner === "string" && owner ? owner : null;
};

async function update(
  step: Pick<RecordActionStep, "records" | "run" | "record">,
  input: Record<string, FieldValue>,
  options?: RecordWriteOptions,
): Promise<StepResult> {
  const { records, run, record } = step;
  const changes = Object.entries(input).some(
    ([field, value]) => !sameFieldValue(record.fields[field], value),
  );
  if (!changes) return { state: "done", reason: "already_set" };
  await records.update(run.module, record.id, input, options);
  return { state: "done" };
}

function recipientsOf(step: Step, recipients: readonly RuleRecipient[]): AssignmentRecipient[] {
  return recipients.flatMap((recipient): AssignmentRecipient[] => {
    if (recipient.kind === "record_owner") {
      const owner = ownerOf(step.record);
      return owner ? [{ kind: "user", id: owner }] : [];
    }
    if (recipient.kind === "trigger_user") return [{ kind: "user", id: step.run.actorUserId }];
    return [recipient];
  });
}

/** The text with the record's values as people read them: names, not ids or stored codes. */
async function filled(step: Omit<RecordActionStep, "key">, text: string): Promise<string> {
  if (!text.includes("${")) return text;
  const { ctx, records, run, record, timeZone } = step;
  const { fields } = await records.getModule(run.module);
  const ids = fields
    .filter((field) => field.dataType === "ownerlookup")
    .flatMap((field) => record.fields[field.apiName] ?? [])
    .filter((id): id is string => typeof id === "string");
  const names = await automationTx(ctx.orgId, (tx) => peopleNames(tx, ids));
  // Nobody knows who reads a message or a task, so it carries what everybody may see.
  const shown = await outgoingFields(ctx, run.module, record);
  return mergeFields(text, shown ?? {}, timeZone, fields, names);
}

async function createTask(
  step: RecordActionStep,
  action: Extract<RuleAction, { kind: "create_task" }>,
): Promise<StepResult> {
  const { records, run, record, deleted, timeZone, now } = step;
  const parentField = deleted ? undefined : taskParentField(run.module);
  const unit = action.dueUnit ?? "days";
  const workDays =
    unit === "business_days" ? await organizationWorkDays(step.ctx.orgId) : undefined;
  const due =
    action.dueInDays === null
      ? null
      : new Date(shift(now.getTime(), action.dueInDays, unit, timeZone, workDays));
  const task = await records.create(
    "Tasks",
    {
      Subject: (await filled(step, action.subject)).slice(0, 255),
      Owner: action.ownerId ?? ownerOf(record) ?? run.actorUserId,
      ...(due ? { Due_Date: zonedDay(due, timeZone) } : {}),
      ...(due && action.remind
        ? {
            Remind_At: alarmValue({
              frequency: "NONE",
              action: action.remind.by,
              trigger: { kind: "days", days: action.remind.daysBefore, time: action.remind.time },
            }),
          }
        : {}),
      ...(action.priority ? { Priority: action.priority } : {}),
      ...(action.status ? { Status: action.status } : {}),
      ...(action.description ? { Description: await filled(step, action.description) } : {}),
      ...(parentField ? { [parentField]: { module: run.module, id: record.id } } : {}),
    },
    { idempotencyKey: step.key },
  );
  const owner = ownerOf(task);
  if (!action.notifyAssignee || !owner) return { state: "done" };
  return {
    state: "done",
    also: (tx) =>
      notifyTaskAssignee(tx, step.ctx, run.actorUserId, owner, task.id, {
        subjectFor: step.taskNoticeSubject,
        requestedAt: requestOf(run),
      }),
  };
}

async function addTags(step: Step, names: readonly string[]): Promise<StepResult> {
  const { records, run, record } = step;
  await records.assertUnlocked(run.module, record.id);
  const ids: string[] = [];
  for (const name of names) {
    const find = async () =>
      (await records.tags.listTags(run.module)).find(
        (tag) => tag.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
      );
    let tag = await find();
    if (!tag)
      try {
        tag = await records.tags.createTag(run.module, { name });
      } catch (error) {
        // Another run may have made the same tag just now.
        tag = isAppError(error) ? await find() : undefined;
        if (!tag) throw error;
      }
    ids.push(tag.id);
  }
  await records.tags.addTags(run.module, record.id, ids);
  return { state: "done" };
}

async function assignOwner(
  step: Step,
  to: Extract<RuleAction, { kind: "assign_owner" }>["to"],
): Promise<StepResult> {
  if (to.kind === "user") return update(step, { Owner: to.id });
  const { ctx, records, run, record, now } = step;
  const pick = await pickOwner(ctx.orgId, {
    module: run.module,
    ruleId: to.id,
    fields: record.fields,
    definitions: (await records.getModule(run.module)).fields,
    userId: run.actorUserId,
    now,
  });
  if (!pick) return { state: "skipped", reason: "no_match" };
  try {
    return await update(
      step,
      { Owner: pick.userId },
      { assignment: { ...pick.chosen, channel: "workflow" } },
    );
  } catch (error) {
    await pick.release();
    throw error;
  }
}

async function callWebhook(
  step: Step,
  action: Extract<RuleAction, { kind: "webhook" }>,
): Promise<StepResult> {
  const { ctx, run, record } = step;
  const enabled = await automationTx(ctx.orgId, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT webhooks_enabled FROM automation_settings
        WHERE organization_id = ${ctx.orgId}`),
    ).some((row) => row.webhooks_enabled === true),
  );
  if (!enabled || (await isSandbox(ctx.orgId)))
    return { state: "not_sent", reason: "delivery_off", detail: action.url };
  const values = await outgoingFields(ctx, run.module, record, "external");
  if (!values) return { state: "not_sent", reason: "processing_stopped", detail: action.url };
  await step.beforeSend();
  try {
    const { status } = await step.webhook({
      method: action.method,
      url: action.url,
      payload: {
        ...Object.fromEntries((action.parameters ?? []).map(({ name, value }) => [name, value])),
        module: run.module,
        id: record.id,
        ...Object.fromEntries(
          action.fields.flatMap((name) =>
            name in record.fields && !(name in values) ? [] : [[name, values[name] ?? null]],
          ),
        ),
      },
    });
    return status >= 200 && status < 300
      ? { state: "done", detail: `HTTP ${status}` }
      : { state: "failed", reason: "error", detail: `HTTP ${status}` };
  } catch (error) {
    if (error instanceof BlockedAddressError)
      return { state: "failed", reason: "blocked_address", detail: action.url };
    throw error;
  }
}

/** Runs functions for the rules; the application hands over the ones people wrote. */
export interface FunctionStarter {
  /** Null when the function is gone or not meant for rules. */
  find(
    orgId: string,
    functionId: string,
  ): Promise<{ name: string; arguments: readonly FunctionArgument[] } | null>;
  enqueue: Functions["enqueue"];
}

/** Hands a function over to the job queue; the rule goes on without waiting for it. */
async function startFunction(
  step: Step,
  action: Extract<RuleAction, { kind: "function" }>,
): Promise<StepResult> {
  const { ctx, run, record, index, functions } = step;
  const { functionId, runAs } = action;
  // The setup of workflows and approvals validates whose rights the function gets.
  if (!run.ruleId && !run.approvalRequestId) return { state: "failed", reason: "function_gone" };
  // A function has one turn in a chain, like a rule: it cannot start itself again.
  if (run.path.includes(`function:${functionId}`))
    return { state: "skipped", reason: "loop_limit" };
  const found = await functions?.find(ctx.orgId, functionId);
  if (!functions || !found || !runAs) return { state: "failed", reason: "function_gone" };
  const fields = await outgoingFields(ctx, run.module, record, "functions");
  if (!fields) return { state: "skipped", reason: "processing_stopped", detail: found.name };
  const reference = { module: run.module, id: record.id };
  const types = new Map(found.arguments.map(({ name, type }) => [name, type]));
  const values = Object.fromEntries(
    action.arguments.flatMap(({ name, from }) => {
      const type = types.get(name);
      if (!type) return [];
      if (from.kind === "value") return [[name, from.value]];
      const value = from.kind === "record" ? reference : fields[from.field];
      return [[name, toArgument(type, value)]];
    }),
  );
  return {
    state: "done",
    detail: found.name,
    also: async (tx) => {
      await functions.enqueue(tx, ctx.orgId, {
        functionId,
        source: "automation",
        userId: runAs,
        values,
        record: reference,
        chain: { rootId: run.rootId, path: run.path },
        automation: { runId: run.id, step: index },
      });
    },
  };
}

/** Starts a circuit in the background; the rule goes on without waiting for it. */
async function startCircuit(
  step: Step,
  { circuitId }: Extract<RuleAction, { kind: "circuit" }>,
): Promise<StepResult> {
  const { ctx, run, record, index, circuits } = step;
  // As a function has it: one turn in a chain, however many rules lead back to it.
  if (run.path.includes(`circuit:${circuitId}`)) return { state: "skipped", reason: "loop_limit" };
  const found = await automationTx(ctx.orgId, async (tx) => {
    const circuit = await circuits?.find(tx, ctx.orgId, circuitId);
    return circuit ? { circuit, room: await circuits?.room(tx, ctx.orgId) } : null;
  });
  if (!circuits || !found) return { state: "failed", reason: "circuit_gone" };
  const { name, ...circuit } = found.circuit;
  if (!found.room) return { state: "failed", reason: "too_many_runs", detail: name };
  return {
    state: "done",
    detail: name,
    also: async (tx) => {
      await circuits.start(tx, ctx.orgId, {
        ...circuit,
        circuitId,
        source: "automation",
        name: run.recordLabel.slice(0, 120),
        input: { module: run.module, id: record.id },
        automation: { runId: run.id, step: index },
        chain: { rootId: run.rootId, path: run.path },
      });
    },
  };
}

/**
 * A field update or a task outside of a rule, with the rights of whoever `records` belongs to:
 * macros (ADR 0055). `key` names it, so the same task is made once.
 */
export function performRecordAction(
  ctx: OrgContext,
  action: Extract<RuleAction, { kind: "field_update" | "create_task" }>,
  about: {
    module: string;
    record: RecordData;
    records: RecordActionStep["records"];
    taskNoticeSubject?: TaskNoticeSubject;
    key: string;
    timeZone: string;
    now: Date;
    /** When it was asked for, by the clock of the database. */
    requestedAt: string | null;
  },
): Promise<StepResult> {
  const { module, key, requestedAt, ...rest } = about;
  const run = { module, actorUserId: ctx.userId, dueAt: null, askedAt: requestedAt };
  const step = { ...rest, ctx, deleted: false, run, key };
  return action.kind === "field_update"
    ? update(step, { [action.field]: action.value })
    : createTask(step, action);
}

/** Does one action. What it throws is logged on the run; the record itself is never undone. */
export async function runAction(step: Step): Promise<StepResult> {
  const { action, ctx, run, record } = step;
  switch (action.kind) {
    case "field_update":
      return update(step, { [action.field]: action.value });
    case "assign_owner":
      return assignOwner(step, action.to);
    case "create_task":
      return createTask({ ...step, key: `automation:${run.id}:${step.index}` }, action);
    case "add_tags":
      return addTags(step, action.tags);
    case "webhook":
      return callWebhook(step, action);
    case "function":
      return startFunction(step, action);
    case "circuit":
      return startCircuit(step, action);
    case "create_record":
    case "update_records": {
      const { records, index, timeZone, now } = step;
      const { orgId, fiscalYear } = ctx;
      const own = { ctx, orgId, run, index, record, records, timeZone, now, fiscalYear };
      return action.kind === "create_record"
        ? createConnected(own, action)
        : updateConnected(own, action);
    }
    case "notification":
    case "email": {
      const { people, names } = await automationTx(ctx.orgId, async (tx) => {
        const people = await mayHearOf(
          tx,
          ctx.orgId,
          run.module,
          await expandPeople(tx, ctx.orgId, recipientsOf(step, action.recipients)),
        );
        return { people, names: [...(await peopleNames(tx, people)).values()].join(", ") };
      });
      if (!people.length) return { state: "skipped", reason: "no_recipient" };
      if (action.kind === "email") {
        if (!step.sendMail) return { state: "not_sent", reason: "no_mail_account", detail: names };
        const outcome = await step.sendMail(ctx, {
          idempotencyKey: `workflow-${run.id}-${step.index}`,
          module: run.module,
          recordId: step.deleted ? null : record.id,
          recipients: people,
          subject: action.subject,
          body: action.body,
          templateId: action.templateId,
          requestedAt: requestOf(run),
        });
        if (outcome === "queued") return { state: "done", detail: names };
        return {
          state: "not_sent",
          reason: outcome === "refused" ? "error" : outcome,
          detail: names,
        };
      }
      const message = (await filled(step, action.message)).slice(0, 1000);
      return {
        state: "done",
        detail: names,
        also: async (tx) => {
          await getNotificationService().notify(tx, ctx.orgId, {
            recipients: people,
            kind: "workflow_rule",
            subject: {
              ruleName: run.ruleName,
              message,
              ...(step.deleted ? {} : { recordModule: run.module, recordId: record.id }),
              recordName: run.recordLabel,
            },
            actorUserId: null,
          });
        },
      };
    }
  }
}
