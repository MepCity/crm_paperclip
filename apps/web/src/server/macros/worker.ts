import { getOrganizationTimeZone, memberContext, type OrgContext, withOrg } from "@crm/core";
import { performRecordAction } from "@crm/core/automation";
import { isAppError, NotFoundError } from "@crm/core/errors";
import type { JobHandler } from "@crm/core/jobs";
import {
  MACRO_RUN_JOB_KIND,
  type MacroReason,
  type MacroRecordAction,
  type MacroResult,
  type MacroRun,
  type MacroRunRecord,
  type MacroStop,
  macroRefusal,
} from "@crm/core/macros";
import { mailSendingRefusal } from "@crm/core/mail/recipient-policy";
import type { RecordData } from "@crm/core/records";
import { getRecordService } from "@/lib/records";
import { taskNoticeSubject } from "@/server/automation/task-notice-messages";
import { sendingSkip, sortOut } from "@/server/mass-mail/service";
import { isRefusedMessage, openTemplateWriter } from "@/server/mass-mail/writer";
import { isOpen, type MacroPlan, macros, planMacro } from "./service";

/** After so many records the rights of the runner and the creator are read again. */
const REFRESH = 25;
/** As long as the marks of imports: every new mark drops the ones that are older. */
const MARK_DAYS = 8;

class Halt extends Error {
  constructor(readonly reason: MacroStop) {
    super(reason);
  }
}
const refused = (reason: MacroReason): MacroResult => ({ state: "refused", reason });
type Results = Record<number, MacroResult>;
type Records = ReturnType<typeof getRecordService>;
interface Bench {
  ctx: OrgContext;
  run: MacroRun;
  plan: MacroPlan;
  records: Records;
  prepare: Awaited<ReturnType<typeof openTemplateWriter>> | null;
  timeZone: string;
}

async function openBench(orgId: string, run: MacroRun): Promise<Bench> {
  const ctx = await memberContext(orgId, run.runBy);
  if (!ctx) throw new Halt("not_a_member");
  if (!(await isOpen(ctx, run.module))) throw new Halt("module_closed");
  const plan = await planMacro(ctx, run);
  const { email } = plan;
  const sends = run.actions.some(
    ({ kind }, index) => kind === "email" && plan.problems[index] === null,
  );
  return {
    ctx,
    run,
    plan,
    records: getRecordService(ctx, { source: "macro", background: true }),
    prepare:
      sends && email?.sender
        ? await openTemplateWriter(ctx, {
            template: email.template,
            sender: email.sender,
            owner: email.owner,
            requestedAt: run.requestedAt,
            right: "email",
          })
        : null,
    timeZone: await getOrganizationTimeZone(orgId),
  };
}

/** Null: the run was stopped meanwhile. */
async function sendMail(
  { ctx, run, prepare }: Bench,
  { position }: MacroRunRecord,
  recordId: string,
  index: number,
): Promise<MacroResult | null> {
  if (!prepare) return refused("no_mailbox");
  const verdict = (await sortOut(ctx, run.module, [recordId])).get(recordId);
  if (!verdict) return refused("not_visible");
  if ("skip" in verdict) return refused(verdict.skip);
  try {
    const write = await prepare(recordId, verdict.address, `macro-${run.id}-${position}`);
    const about = { position, index, address: verdict.address };
    return await macros.settleMail(ctx.orgId, run.id, about, write);
  } catch (error) {
    if (mailSendingRefusal(error) === "mail_not_permitted") return refused("not_allowed");
    if (isRefusedMessage(error)) return refused(sendingSkip(error) ?? "refused");
    throw error;
  }
}

async function allStored(records: Records, keys: readonly string[]): Promise<boolean> {
  for (const key of keys) if (!(await records.unitStored?.(key))) return false;
  return true;
}

/**
 * Does the work and its mark as one write of the record store: after a crash both are there or
 * none is, and what is marked is not done again.
 */
async function once(
  records: Records,
  keys: readonly string[],
  work: () => Promise<MacroResult>,
): Promise<MacroResult> {
  const unit = async (): Promise<MacroResult> => {
    if (await allStored(records, keys)) return { state: "done" };
    const result = await work();
    if (!result.reason) for (const key of keys) await records.markUnit?.(key, MARK_DAYS);
    return result;
  };
  try {
    return await (records.atomically ? records.atomically(unit) : unit());
  } catch (error) {
    return refused(macroRefusal(error));
  }
}

/** The updates of one record are one change; when that is refused, each is tried by itself. */
async function updateFields(
  { ctx, run, records, timeZone }: Bench,
  position: number,
  record: RecordData,
  updates: readonly { index: number; action: MacroRecordAction }[],
): Promise<Results> {
  const keyOf = (index: number) => `macro:${run.id}:${position}:${index}`;
  // One that is marked alone was done by itself in an earlier attempt: the others follow alone too.
  const marked = await Promise.all(updates.map(({ index }) => allStored(records, [keyOf(index)])));
  if (updates.length > 1 && !marked.includes(true)) {
    const input = Object.fromEntries(
      updates.flatMap(({ action }) =>
        action.kind === "field_update" ? [[action.field, action.value]] : [],
      ),
    );
    const together = await once(
      records,
      updates.map(({ index }) => keyOf(index)),
      async () => {
        await records.update(run.module, record.id, input);
        return { state: "done" };
      },
    );
    if (together.state === "done")
      return Object.fromEntries(updates.map(({ index }) => [index, together]));
  }
  const results: Results = {};
  for (const { index, action } of updates)
    results[index] = await once(records, [keyOf(index)], () =>
      perform({ ctx, run, records, timeZone }, position, record, index, action),
    );
  return results;
}
async function perform(
  { ctx, run, records, timeZone }: Pick<Bench, "ctx" | "run" | "records" | "timeZone">,
  position: number,
  record: RecordData,
  index: number,
  action: MacroRecordAction,
): Promise<MacroResult> {
  const { reason, also } = await performRecordAction(ctx, action, {
    module: run.module,
    record,
    records,
    key: `macro:${run.id}:${position}:${index}`,
    timeZone,
    taskNoticeSubject,
    now: new Date(),
    requestedAt: run.requestedAt,
  });
  if (also) await withOrg(ctx, also);
  return reason === "already_set" ? { state: "done", reason } : { state: "done" };
}

/** The record as the runner sees it now; null when they do not, or it is gone. */
async function visible(records: Records, module: string, id: string): Promise<RecordData | null> {
  try {
    return await records.get(module, id);
  } catch (error) {
    if (isAppError(error) && ["not_found", "permission_denied"].includes(error.code)) return null;
    throw error;
  }
}

/** False when the run was stopped meanwhile. */
async function runOnRecord(bench: Bench, row: MacroRunRecord): Promise<boolean> {
  const { ctx, run, plan, records } = bench;
  const { position, recordId } = row;
  const results: Results = {};
  let record = recordId ? await visible(records, run.module, recordId) : null;
  const updates: { index: number; action: MacroRecordAction }[] = [];
  const tasks: { index: number; action: Extract<MacroRecordAction, { kind: "create_task" }> }[] =
    [];
  for (const [index, action] of run.actions.entries()) {
    if (row.results[index]) continue;
    const problem = record ? plan.problems[index] : "not_visible";
    if (problem) results[index] = refused(problem);
    else if (action.kind === "email" && record) {
      const result = await sendMail(bench, row, record.id, index);
      if (!result) return false;
      results[index] = result;
    } else if (action.kind === "field_update") updates.push({ index, action });
    else if (action.kind === "create_task") tasks.push({ index, action });
  }
  if (record) {
    if (updates.length)
      Object.assign(results, await updateFields(bench, position, record, updates));
    // A task takes the values the updates left behind. They can take the record out of sight too.
    if (updates.length && tasks.length) record = await visible(records, run.module, record.id);
    for (const { index, action } of tasks) {
      const about = record;
      if (!about) results[index] = refused("not_visible");
      else if (action.notifyAssignee) {
        // Creation commits before the notice. Both operations are safe to replay by task.
        try {
          results[index] = await perform(bench, position, about, index, action);
        } catch (error) {
          if (!isAppError(error)) throw error;
          results[index] = refused(macroRefusal(error));
        }
      } else
        results[index] = await once(records, [`macro:${run.id}:${position}:${index}`], () =>
          perform(bench, position, about, index, action),
        );
    }
  }
  await macros.settle(ctx.orgId, run.id, position, results);
  return true;
}

/** Runs one macro on its records, from wherever an earlier attempt stopped. */
export const macroRunHandler = (): JobHandler => ({
  kind: MACRO_RUN_JOB_KIND,
  version: 1,
  isCurrent: async () => true,
  async run({ organizationId, job, checkpoint }) {
    const { runId = "" } = job.payload;
    if (!(await macros.begin(organizationId, runId))) return;
    let run: MacroRun;
    try {
      run = await macros.getRun(organizationId, runId);
    } catch (error) {
      if (isAppError(error) && error.code === new NotFoundError().code) return;
      throw error;
    }
    try {
      let bench: Bench | null = null;
      let position = 0;
      for (let count = 0; ; count++) {
        const row = await macros.next(organizationId, run, position);
        if (!row) break;
        await checkpoint();
        if (!bench || count % REFRESH === 0) bench = await openBench(organizationId, run);
        if (!(await runOnRecord(bench, row))) return;
        position = row.position;
      }
      await macros.finish(organizationId, runId);
    } catch (error) {
      if (!(error instanceof Halt)) throw error;
      await macros.stop(organizationId, runId, error.reason);
    }
  },
  async onFailed({ organizationId, payload: { runId = "" } }) {
    await macros.stop(organizationId, runId, "failed");
  },
});
