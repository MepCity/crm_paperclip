import { type SQL, sql } from "drizzle-orm";
import type { z } from "zod";
import { countApiCall } from "../api-usage/counter";
import { iso, isoOrNull, isUuid, pgCode, type Row, rowsOf } from "../approvals/shared";
import { peopleNames } from "../automation/people";
import { NO_RULES } from "../automation/types";
import { isDatabaseFailure } from "../database-failure";
import { type AppError, ConflictError, errorText, NotFoundError, ValidationError } from "../errors";
import { zonedDay } from "../format";
import { JobExecutionError, type JobQueue, jobKey } from "../jobs";
import { memberContext, systemOrgContext, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { isFunctionAdmin, requireFunctionAdmin } from "./admin";
import {
  FUNCTION_KEEP_DAYS,
  FUNCTION_LIMITS,
  FUNCTION_RUNS_LISTED,
  type FunctionLimits,
  functionLimits,
  SCHEDULE_FUNCTION_LIMITS,
} from "./limits";
import {
  type FunctionCategory,
  type FunctionCode,
  type FunctionInput,
  type FunctionRun,
  type FunctionRunReason,
  type FunctionRunStatus,
  type FunctionRunSummary,
  type FunctionSummary,
  type FunctionUse,
  type FunctionVersion,
  functionCodeSchema,
  functionInputSchema,
  HIDDEN,
  kioskFunction,
  type RunSource,
  type StoredFunction,
} from "./model";
import type { FunctionPeriod, FunctionUsage } from "./periods";
import {
  type ErrorForCode,
  type FunctionRecords,
  type FunctionTools,
  type RecordGate,
  recordGate,
} from "./records";
import { type CodeOutcome, runCode } from "./sandbox";
import { functionUsage } from "./usage";
import { argumentValues, secretMask, UnusableValueError } from "./values";

export const FUNCTION_RUN_JOB_KIND = "function_run";
/** Versions kept of one function. */
const KEEP_VERSIONS = 100;
/** Processes at once for people who wait, and for work in the background. */
const INTERACTIVE = 2;
const BACKGROUND = 2;
/** Allow a started record operation and the final history write to finish after the engine stops. */
const RECOVERY_GRACE_MS = 90_000;
const BUSY_MS = 2_000;
const SCHEDULE_BUSY_MS = 15_000;

/** The rules and functions that led to a run (ADR 0013). */
export interface FunctionChain {
  rootId: string | null;
  path: readonly string[];
}
export interface FunctionsOptions {
  /**
   * The ordinary record service of `ctx`. `chain` is what its writes tell the rules, so that a
   * function cannot start itself again.
   */
  records: (ctx: OrgContext, chain: FunctionChain) => FunctionRecords;
  /** A reader a run can reuse for repeated searches. Writes always use the ordinary service. */
  searchRecords?: (ctx: OrgContext, chain: FunctionChain) => Promise<FunctionRecords>;
  jobQueue: JobQueue;
  /** Variables and other things code may use besides records. */
  tools?: FunctionTools;
  /** An expected error in the person's language. */
  describeError?: (ctx: OrgContext, error: AppError) => Promise<ErrorForCode>;
  /** Tells whoever started a background run how it ended. */
  onFinished?: (orgId: string, run: FinishedRun) => Promise<void>;
  now?: () => Date;
  /** Replaced by tests. */
  runCode?: typeof runCode;
}
export interface FinishedRun {
  id: string;
  functionId: string;
  ok: boolean;
  reason: FunctionRunReason | null;
  automation: { runId: string; step: number } | null;
  /** The step of a circuit that waits for it. */
  circuitStepId: string | null;
}
export interface QueuedRun {
  functionId: string;
  source: RunSource;
  userId: string;
  values: Record<string, unknown>;
  chain?: FunctionChain;
  record?: { module: string; id: string };
  schedule?: { id: string; due: Date };
  automation?: { runId: string; step: number };
  circuitStepId?: string;
  /** The step of a kiosk run that started this run, so a retry never starts it twice. */
  kioskStepKey?: string;
  /** The failed run it repeats. */
  retryOf?: string;
}

export interface RunsAgain {
  /** The function of each run that begins now. */
  started: { id: string; name: string }[];
  /** Left out: their secret values are not kept. */
  secret: number;
  /** Left out: started again before, or not failed any more. */
  repeated: number;
}

export const STEP = "function:";
export const parseInput = <T extends z.ZodType>(schema: T, input: unknown): z.infer<T> => {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const errors: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const known = ["required", "reserved", "duplicate", "too_long", "type"].includes(issue.message);
    const code = known ? issue.message : issue.code === "too_big" ? "too_long" : "invalid";
    const field = issue.path.join(".");
    errors[field] = [...(errors[field] ?? []), code];
  }
  throw new ValidationError(errors);
};

const functionRow = (row: Row): StoredFunction => ({
  id: String(row.id),
  name: String(row.name),
  apiName: String(row.api_name),
  description: String(row.description),
  category: row.category as FunctionCategory,
  code: String(row.code),
  arguments: row.arguments as StoredFunction["arguments"],
  version: Number(row.version),
  revision: Number(row.revision),
  createdAt: iso(row.created_at),
  createdBy: String(row.created_by),
  updatedAt: iso(row.updated_at),
  updatedBy: String(row.updated_by),
});
const runRow = (row: Row): FunctionRunSummary => ({
  id: String(row.id),
  functionId: String(row.function_id),
  functionName: String(row.function_name ?? ""),
  version: row.version === null ? null : Number(row.version),
  source: row.source as RunSource,
  scheduleId: row.schedule_id ? String(row.schedule_id) : null,
  scheduleName: row.schedule_name ? String(row.schedule_name) : null,
  status: row.status as FunctionRunStatus,
  reason: (row.reason as FunctionRunReason | null) ?? null,
  message: row.message === null ? null : String(row.message),
  line: row.line === null ? null : Number(row.line),
  userId: String(row.user_id),
  record: row.record_id ? { module: String(row.record_module), id: String(row.record_id) } : null,
  createdAt: iso(row.created_at),
  finishedAt: isoOrNull(row.finished_at),
  computeMs: row.compute_ms === null ? null : Number(row.compute_ms),
  retried: row.retried === true,
});
export const lastRunOf = (row: Row) =>
  row.last_at ? { at: iso(row.last_at), status: row.last_status as FunctionRunStatus } : null;

interface Claimed {
  id: string;
  fn: Pick<StoredFunction, "id" | "name" | "code" | "arguments">;
  source: RunSource;
  userId: string;
  values: Record<string, unknown>;
  chain: FunctionChain;
  record: { module: string; id: string } | null;
  automation: FinishedRun["automation"];
  circuitStepId: string | null;
  limits?: Partial<FunctionLimits>;
}

export { isFunctionAdmin, requireFunctionAdmin } from "./admin";

/** Functions people write: storing, versions and every way of running them (ADR 0032). */
export class Functions {
  private interactive = 0;
  /** Organizations with a function in the background right now. */
  private readonly background = new Set<string>();
  /** A schedule never uses a workflow slot. */
  private scheduleActive = false;
  /** Runs of this process, which are not lost however long they take. */
  private readonly running = new Map<string, AbortController>();
  /** Queued runs that the database cut off before they changed anything, with their values. */
  private readonly untouched = new Map<string, Claimed["values"]>();

  constructor(private readonly options: FunctionsOptions) {}

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private async managed<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    await requireFunctionAdmin(ctx);
    try {
      return await withOrg(ctx, work);
    } catch (error) {
      if (pgCode(error) === "23505") throw new ValidationError({ apiName: ["taken"] });
      throw error;
    }
  }

  private async row(tx: Transaction, orgId: string, id: string, lock = sql``): Promise<Row> {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(
            sql`SELECT * FROM functions WHERE organization_id = ${orgId} AND id = ${id} ${lock}`,
          ),
        )
      : [];
    if (!row) throw new NotFoundError(errorText("functionNotFound", "Function not found."));
    return row;
  }

  list(ctx: OrgContext): Promise<FunctionSummary[]> {
    return this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT f.*, r.created_at AS last_at, r.status AS last_status,
            EXISTS (SELECT 1 FROM function_schedules s
              WHERE s.organization_id = f.organization_id AND s.function_id = f.id)
            OR EXISTS (SELECT 1 FROM workflow_rules w WHERE w.organization_id = f.organization_id
              AND ${namesFunction(sql`f.id`)})
            OR EXISTS (SELECT 1 FROM automation_actions a WHERE a.organization_id = f.organization_id
              AND a.config->>'functionId' = f.id::text)
            OR EXISTS (SELECT 1 FROM circuits c WHERE c.organization_id = f.organization_id
              AND ${circuitNames("functionId", sql`f.id`)})
            OR EXISTS (SELECT 1 FROM custom_buttons b
              WHERE b.organization_id = f.organization_id AND b.function_id = f.id)
            OR EXISTS (SELECT 1 FROM kiosks k WHERE k.organization_id = f.organization_id
              AND ${kioskNamesFunction(sql`f.id`)})
            OR EXISTS (SELECT 1 FROM wizards w
              WHERE w.organization_id = f.organization_id AND ${wizardNamesFunction(sql`f.id`)}) AS used
          FROM functions f LEFT JOIN LATERAL (
            SELECT created_at, status FROM function_runs
            WHERE organization_id = f.organization_id AND function_id = f.id
            ORDER BY created_at DESC LIMIT 1) r ON true
          WHERE f.organization_id = ${ctx.orgId} ORDER BY lower(f.name), f.id`),
      ).map((row) => {
        const { code: _code, arguments: _arguments, ...summary } = functionRow(row);
        return { ...summary, lastRun: lastRunOf(row), used: row.used === true };
      }),
    );
  }

  get(ctx: OrgContext, id: string): Promise<StoredFunction> {
    return this.managed(ctx, async (tx) => functionRow(await this.row(tx, ctx.orgId, id)));
  }

  /** Functions of one category with their arguments, for whoever builds something that runs them. */
  choices(
    ctx: OrgContext,
    category: FunctionCategory,
  ): Promise<Pick<StoredFunction, "id" | "name" | "arguments">[]> {
    return this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT id, name, arguments FROM functions
          WHERE organization_id = ${ctx.orgId} AND category = ${category} ORDER BY lower(name), id`),
      ).map((row) => ({
        id: String(row.id),
        name: String(row.name),
        arguments: row.arguments as StoredFunction["arguments"],
      })),
    );
  }

  /** Functions of categories that a kiosk action may start. */
  kioskChoices(ctx: OrgContext): Promise<Pick<StoredFunction, "id" | "name" | "arguments">[]> {
    return this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT id, name, arguments FROM functions
          WHERE organization_id = ${ctx.orgId} AND category IN ('standalone', 'button')
          ORDER BY lower(name), id`),
      ).map((row) => ({
        id: String(row.id),
        name: String(row.name),
        arguments: row.arguments as StoredFunction["arguments"],
      })),
    );
  }

  /** A function that rules may run, for the engine. */
  async forRules(
    orgId: string,
    id: string,
  ): Promise<Pick<StoredFunction, "name" | "arguments"> | null> {
    const row = await withOrg(systemOrgContext(orgId), (tx) => this.row(tx, orgId, id)).catch(
      (error) => {
        if (error instanceof NotFoundError) return null;
        throw error;
      },
    );
    return row?.category === "automation" ? functionRow(row) : null;
  }

  async create(ctx: OrgContext, raw: unknown, initialCode?: unknown): Promise<StoredFunction> {
    const input = parseInput(functionInputSchema, raw);
    const code = initialCode === undefined ? undefined : await this.checkedCode(ctx, initialCode);
    return this.managed(ctx, async (tx) => {
      const [row] = rowsOf(
        await tx.execute(sql`INSERT INTO functions (organization_id, name, api_name, description,
            category, created_by, updated_by, code, arguments)
          VALUES (${ctx.orgId}, ${input.name}, ${input.apiName}, ${input.description},
            ${input.category}, ${ctx.userId}, ${ctx.userId},
            ${code?.code.replaceAll("\0", "") ?? ""}, ${JSON.stringify(code?.arguments ?? [])}::jsonb) RETURNING *`),
      );
      const created = functionRow(row as Row);
      await this.storeVersion(tx, ctx, created, null);
      return created;
    });
  }

  /** Changes the name, description or category. */
  async rename(
    ctx: OrgContext,
    id: string,
    raw: unknown,
    revision: number,
  ): Promise<StoredFunction> {
    const input: FunctionInput = parseInput(functionInputSchema, raw);
    return this.managed(ctx, async (tx) => {
      const current = functionRow(await this.row(tx, ctx.orgId, id, sql`FOR UPDATE`));
      if (current.revision !== revision) throw stale();
      if (current.category !== input.category && (await this.usesIn(tx, ctx.orgId, id)).length)
        throw new ValidationError({ category: ["in_use"] });
      const [row] = rowsOf(
        await tx.execute(sql`UPDATE functions SET name = ${input.name}, api_name = ${input.apiName},
            description = ${input.description}, category = ${input.category},
            revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
          WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING *`),
      );
      return functionRow(row as Row);
    });
  }

  private async checkedCode(ctx: OrgContext, raw: unknown): Promise<FunctionCode> {
    const input = parseInput(functionCodeSchema, raw);
    await requireFunctionAdmin(ctx);
    const checked = await this.run({ ...this.taskOf(ctx, input, {}), checkOnly: true });
    if (!checked.ok) {
      if (checked.reason !== "syntax_error") throw new ValidationError({ code: [checked.reason] });
      throw new ValidationError(
        { code: ["syntax"] },
        errorText("functionSyntax", `Line ${checked.line ?? 1}: ${checked.message ?? ""}`, {
          line: checked.line ?? 1,
          message: checked.message ?? "",
        }),
      );
    }
    return input;
  }

  /** Stores the code; a change makes a new version. Refuses code that cannot be read. */
  async save(
    ctx: OrgContext,
    id: string,
    raw: unknown,
    revision: number,
    restoredFrom: number | null = null,
    details?: FunctionInput,
  ): Promise<StoredFunction> {
    const input = await this.checkedCode(ctx, raw);
    const next = details && parseInput(functionInputSchema, details);
    return this.managed(ctx, async (tx) => {
      const current = functionRow(await this.row(tx, ctx.orgId, id, sql`FOR UPDATE`));
      if (current.revision !== revision) throw stale();
      if (
        next &&
        current.category !== next.category &&
        (await this.usesIn(tx, ctx.orgId, id)).length
      )
        throw new ValidationError({ category: ["in_use"] });
      const changed = !sameCode(current, input);
      if (!changed && !next) return current;
      const head = next ?? current;
      const [row] = rowsOf(
        await tx.execute(sql`UPDATE functions SET code = ${input.code.replaceAll("\0", "")},
            arguments = ${JSON.stringify(input.arguments)}::jsonb, version = version + ${changed ? 1 : 0},
            name = ${head.name}, api_name = ${head.apiName}, description = ${head.description},
            category = ${head.category},
            revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
          WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING *`),
      );
      const saved = functionRow(row as Row);
      if (changed) await this.storeVersion(tx, ctx, saved, restoredFrom);
      return saved;
    });
  }

  private async storeVersion(
    tx: Transaction,
    ctx: OrgContext,
    fn: StoredFunction,
    restoredFrom: number | null,
  ) {
    await tx.execute(sql`INSERT INTO function_versions (organization_id, function_id, version, code,
        arguments, restored_from, saved_by)
      VALUES (${ctx.orgId}, ${fn.id}, ${fn.version}, ${fn.code},
        ${JSON.stringify(fn.arguments)}::jsonb, ${restoredFrom}, ${ctx.userId})`);
    await tx.execute(sql`DELETE FROM function_versions WHERE organization_id = ${ctx.orgId}
      AND function_id = ${fn.id} AND version <= ${fn.version - KEEP_VERSIONS}`);
  }

  versions(ctx: OrgContext, id: string): Promise<FunctionVersion[]> {
    return this.managed(ctx, async (tx) => {
      await this.row(tx, ctx.orgId, id);
      return rowsOf(
        await tx.execute(sql`SELECT version, saved_at, saved_by, restored_from FROM function_versions
          WHERE organization_id = ${ctx.orgId} AND function_id = ${id} ORDER BY version DESC`),
      ).map((row) => ({
        version: Number(row.version),
        savedAt: iso(row.saved_at),
        savedBy: String(row.saved_by),
        restoredFrom: row.restored_from === null ? null : Number(row.restored_from),
      }));
    });
  }

  version(ctx: OrgContext, id: string, version: number): Promise<FunctionCode> {
    return this.managed(ctx, async (tx) => {
      await this.row(tx, ctx.orgId, id);
      const [row] = Number.isSafeInteger(version)
        ? rowsOf(
            await tx.execute(sql`SELECT code, arguments FROM function_versions
              WHERE organization_id = ${ctx.orgId} AND function_id = ${id} AND version = ${version}`),
          )
        : [];
      if (!row) throw new NotFoundError(errorText("functionNotFound", "Function not found."));
      return { code: String(row.code), arguments: row.arguments as FunctionCode["arguments"] };
    });
  }

  /** Makes an earlier version the newest one; nothing in between is lost. */
  async restore(
    ctx: OrgContext,
    id: string,
    version: number,
    revision: number,
  ): Promise<StoredFunction> {
    return this.save(ctx, id, await this.version(ctx, id, version), revision, version);
  }

  private async usesIn(tx: Transaction, orgId: string, id: string): Promise<FunctionUse[]> {
    return rowsOf(
      await tx.execute(sql`SELECT 'schedule' AS kind, id, name, NULL AS module
          FROM function_schedules
          WHERE organization_id = ${orgId} AND function_id = ${id}
        UNION ALL SELECT 'workflow', id, name, NULL FROM workflow_rules
          WHERE organization_id = ${orgId} AND ${namesFunction(sql`${id}::uuid`)}
        UNION ALL SELECT 'button', id, name, module FROM custom_buttons
          WHERE organization_id = ${orgId} AND function_id = ${id}
        UNION ALL SELECT 'button', id, name, module FROM wizards
          WHERE organization_id = ${orgId} AND ${wizardNamesFunction(sql`${id}::uuid`)}
        UNION ALL SELECT 'action', id, name, NULL FROM automation_actions
          WHERE organization_id = ${orgId} AND config->>'functionId' = ${id}
        UNION ALL SELECT 'circuit', id, name, NULL FROM circuits
          WHERE organization_id = ${orgId} AND ${circuitNames("functionId", sql`${id}::uuid`)}
        UNION ALL SELECT 'kiosk', id, name, NULL FROM kiosks
          WHERE organization_id = ${orgId} AND ${kioskNamesFunction(sql`${id}::uuid`)}
        ORDER BY 1, 3`),
    ).map((row) => ({
      kind: row.kind as FunctionUse["kind"],
      id: String(row.id),
      name: String(row.name),
      ...(row.module ? { module: String(row.module) } : {}),
    }));
  }

  uses(ctx: OrgContext, id: string): Promise<FunctionUse[]> {
    return this.managed(ctx, async (tx) => {
      await this.row(tx, ctx.orgId, id);
      return this.usesIn(tx, ctx.orgId, id);
    });
  }

  /** Deletes a function with its versions and runs, unless something still runs it. */
  async remove(ctx: OrgContext, id: string): Promise<void> {
    await this.managed(ctx, async (tx) => {
      await this.row(tx, ctx.orgId, id, sql`FOR UPDATE`);
      if ((await this.usesIn(tx, ctx.orgId, id)).length)
        throw new ConflictError(
          errorText(
            "functionInUse",
            "A schedule, a workflow rule, a saved action, a circuit, a button or a kiosk runs this function. Remove it there first.",
          ),
        );
      // Its calls were made all the same: what the analysis counts stays, without what was in them.
      await tx.execute(sql`INSERT INTO deleted_function_runs
          (organization_id, id, category, source, status, created_at)
        SELECT organization_id, id, category, source, status, created_at FROM function_runs
        WHERE organization_id = ${ctx.orgId} AND function_id = ${id}`);
      await tx.execute(
        sql`DELETE FROM functions WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
      );
    });
  }

  // Runs ----------------------------------------------------------------------------------------

  /** The newest runs, without what they logged and gave back. */
  runs(
    ctx: OrgContext,
    filter: { functionId?: string; scheduleId?: string; scheduled?: true; failed?: true } = {},
    limit = 50,
  ): Promise<FunctionRunSummary[]> {
    const { functionId, scheduleId } = filter;
    if ([functionId, scheduleId].some((id) => id !== undefined && !isUuid(id)))
      return Promise.resolve([]);
    return this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`${SELECT_RUNS} WHERE r.organization_id = ${ctx.orgId}
          ${functionId ? sql`AND r.function_id = ${functionId}` : sql``}
          ${scheduleId ? sql`AND r.schedule_id = ${scheduleId}` : sql``}
          ${filter.scheduled ? sql`AND r.schedule_id IS NOT NULL` : sql``}
          ${filter.failed ? sql`AND r.status = 'failed'` : sql``}
          ORDER BY r.created_at DESC, r.id LIMIT ${Math.min(Math.max(limit, 1), FUNCTION_RUNS_LISTED)}`),
      ).map(runRow),
    );
  }

  /** How often functions were called in a period, and how that ended. */
  usage(ctx: OrgContext, period: FunctionPeriod): Promise<FunctionUsage> {
    return this.managed(ctx, (tx) => functionUsage(tx, ctx, period, this.now()));
  }

  getRun(ctx: OrgContext, id: string): Promise<FunctionRun> {
    return this.managed(ctx, (tx) => this.readRun(tx, ctx.orgId, id));
  }

  private async readRun(tx: Transaction, orgId: string, id: string): Promise<FunctionRun> {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(sql`${SELECT_RUNS} WHERE r.organization_id = ${orgId} AND r.id = ${id}`),
        )
      : [];
    if (!row) throw new NotFoundError(errorText("functionRunNotFound", "Run not found."));
    return {
      ...runRow(row),
      arguments: row.arguments as Record<string, unknown>,
      log: row.log as string[],
      result: row.result,
      calls: Number(row.calls),
      writes: Number(row.writes),
    };
  }

  /**
   * Runs the code in the editor, saved or not, with the rights of the person who asks. What it
   * writes is written: there is no trial copy of the records.
   */
  async test(
    ctx: OrgContext,
    id: string,
    raw: unknown,
    given: Readonly<Record<string, unknown>>,
  ): Promise<FunctionRun> {
    const input = parseInput(functionCodeSchema, raw);
    const saved = await this.get(ctx, id);
    return this.runNow(ctx, {
      fn: { ...saved, ...input },
      version: sameCode(saved, input) ? saved.version : null,
      source: "test",
      given,
    });
  }

  /**
   * The one way in for a button: runs a function of the category "button" at once, for the person
   * who presses it and with this person's rights. The caller checks that the button may be used.
   */
  async runForButton(
    ctx: OrgContext,
    { functionId, record, values = {} }: ButtonRun,
  ): Promise<ButtonResult> {
    const fn = await withOrg(ctx, async (tx) =>
      functionRow(await this.row(tx, ctx.orgId, functionId)),
    );
    if (fn.category !== "button") throw new ValidationError({ functionId: ["category"] });
    const run = await this.runNow(ctx, {
      fn,
      version: fn.version,
      source: "button",
      given: values,
      record,
    });
    // The log and the code's own words are for administrators, in the history. Why the CRM refused
    // this person something is their own business.
    const refusal = run.message?.startsWith(CRM_ERROR) ? run.message.slice(CRM_ERROR.length) : null;
    return {
      runId: run.id,
      ok: run.status === "done",
      reason: run.reason,
      refusal,
      result: run.result,
    };
  }

  /**
   * The one way in for a kiosk action: runs a standalone or button function for the person who
   * runs the kiosk, with this person's rights and limits. With `wait` off, queues the run in the
   * background; with `wait` on, waits up to 30 seconds and returns its result.
   * `stepKey` guarantees a repeated request never starts the same step twice.
   */
  async runForKiosk(
    ctx: OrgContext,
    {
      functionId,
      record,
      values = {},
      wait,
      stepKey,
      timeoutMs = FUNCTION_LIMITS.totalMs,
    }: KioskFunctionRun,
  ): Promise<KioskFunctionResult> {
    const fn = await withOrg(ctx, async (tx) =>
      functionRow(await this.row(tx, ctx.orgId, functionId)),
    );
    if (!kioskFunction(fn.category))
      throw new NotFoundError(errorText("functionNotFound", "Function not found."));
    const { values: resolved, wrong } = argumentValues(fn.arguments, values);
    if (wrong.length)
      throw new ValidationError(Object.fromEntries(wrong.map((n) => [`values.${n}`, ["type"]])));
    if (!wait) {
      await withOrg(ctx, (tx) =>
        this.enqueue(tx, ctx.orgId, {
          functionId: fn.id,
          source: "kiosk",
          userId: ctx.userId,
          values: resolved,
          ...(record ? { record } : {}),
          ...(stepKey ? { kioskStepKey: stepKey } : {}),
        }),
      );
      return { runId: null, ok: true, reason: null, refusal: null, result: null, queued: true };
    }
    const run = await this.runNow(ctx, {
      fn,
      version: fn.version,
      source: "kiosk",
      given: values,
      record,
      ...(stepKey ? { kioskStepKey: stepKey } : {}),
      limits: { totalMs: Math.min(timeoutMs, FUNCTION_LIMITS.totalMs) },
    });
    const refusal = run.message?.startsWith(CRM_ERROR) ? run.message.slice(CRM_ERROR.length) : null;
    return {
      runId: run.id,
      ok: run.status === "done",
      reason: run.reason,
      refusal,
      result: run.result,
      queued: false,
    };
  }

  private async runNow(
    ctx: OrgContext,
    {
      fn,
      version,
      source,
      given,
      record,
      kioskStepKey,
      limits,
    }: {
      fn: StoredFunction;
      version: number | null;
      source: "test" | "button" | "kiosk";
      given: Readonly<Record<string, unknown>>;
      record?: { module: string; id: string };
      kioskStepKey?: string;
      limits?: Partial<FunctionLimits>;
    },
  ): Promise<FunctionRun> {
    const { values, wrong } = argumentValues(fn.arguments, given);
    if (wrong.length)
      throw new ValidationError(Object.fromEntries(wrong.map((n) => [`values.${n}`, ["type"]])));
    return this.interactively(async () => {
      const [row] = await withOrg(ctx, async (tx) =>
        rowsOf(
          await tx.execute(sql`INSERT INTO function_runs (organization_id, function_id, category, version,
              source, status, user_id, arguments, record_module, record_id, kiosk_step_key,
              created_at, started_at)
            VALUES (${ctx.orgId}, ${fn.id}, ${fn.category}, ${version}, ${source}, 'running', ${ctx.userId},
              ${JSON.stringify(this.shown(values))}::jsonb, ${record?.module ?? null},
              ${record?.id ?? null}, ${kioskStepKey ?? null},
              ${this.now().toISOString()}, ${this.now().toISOString()})
            ON CONFLICT (organization_id, kiosk_step_key) WHERE kiosk_step_key IS NOT NULL
              DO NOTHING
            RETURNING id`),
        ),
      );
      if (!row && kioskStepKey) {
        const [existing] = await withOrg(ctx, async (tx) =>
          rowsOf(
            await tx.execute(sql`SELECT id FROM function_runs
              WHERE organization_id = ${ctx.orgId} AND kiosk_step_key = ${kioskStepKey}`),
          ),
        );
        if (existing) return withOrg(ctx, (tx) => this.readRun(tx, ctx.orgId, String(existing.id)));
      }
      const id = String(row?.id);
      await this.execute(ctx.orgId, {
        id,
        fn,
        source,
        userId: ctx.userId,
        values,
        chain: { rootId: null, path: [] },
        record: record ?? null,
        automation: null,
        circuitStepId: null,
        ...(limits ? { limits } : {}),
      });
      return withOrg(ctx, (tx) => this.readRun(tx, ctx.orgId, id));
    });
  }

  private shown(values: Record<string, unknown>): Record<string, unknown> {
    try {
      return secretMask(values).arguments();
    } catch (error) {
      if (error instanceof UnusableValueError) throw new ValidationError({ values: ["invalid"] });
      throw error;
    }
  }

  private async interactively<T>(work: () => Promise<T>): Promise<T> {
    if (this.interactive >= INTERACTIVE)
      throw new ConflictError(
        errorText("functionsBusy", "Other functions are running right now. Try again shortly."),
      );
    this.interactive++;
    try {
      return await work();
    } finally {
      this.interactive--;
    }
  }

  /**
   * Starts failed runs again in the background, with the values they had and the rights of the
   * person who asks. Each is repeated once; the new run can be repeated when it fails too. The
   * rule or circuit that wanted the first one has gone on and is not told.
   */
  async runAgain(ctx: OrgContext, ids: readonly string[]): Promise<RunsAgain> {
    const wanted = [...new Set(ids)].filter(isUuid).slice(0, FUNCTION_RUNS_LISTED);
    if (!wanted.length) return { started: [], secret: 0, repeated: 0 };
    return this.managed(ctx, async (tx) => {
      const failed = rowsOf(
        await tx.execute(sql`${SELECT_RUNS} WHERE r.organization_id = ${ctx.orgId}
          AND r.status = 'failed' AND r.id IN ${wanted} ORDER BY r.created_at, r.id`),
      );
      const started: RunsAgain["started"] = [];
      let secret = 0;
      for (const row of failed) {
        const run = runRow(row);
        const values = row.arguments as Record<string, unknown>;
        // The history does not keep secret values, and a run without them would be another one.
        if (JSON.stringify(values).includes(HIDDEN)) secret++;
        else if (
          await this.enqueue(tx, ctx.orgId, {
            functionId: run.functionId,
            source: run.source,
            userId: ctx.userId,
            values,
            chain: {
              rootId: row.root_id === null ? null : String(row.root_id),
              path: row.path as string[],
            },
            ...(run.record ? { record: run.record } : {}),
            retryOf: run.id,
          })
        )
          started.push({ id: run.functionId, name: run.functionName });
      }
      return { started, secret, repeated: wanted.length - started.length - secret };
    });
  }

  /**
   * Stores a run that begins later, together with whatever else `tx` stores. False when this time
   * or step has its run already.
   */
  async enqueue(tx: Transaction, orgId: string, run: QueuedRun): Promise<boolean> {
    const [row] = rowsOf(
      await tx.execute(sql`INSERT INTO function_runs (organization_id, function_id, category, source, status,
          user_id, input, arguments, schedule_id, due_at, automation_run_id, automation_step,
          record_module, record_id, root_id, path, created_at, circuit_step_id, kiosk_step_key, retry_of)
        VALUES (${orgId}, ${run.functionId}, ${categoryOf(orgId, run.functionId)}, ${run.source}, 'queued', ${run.userId},
          ${JSON.stringify(run.values)}::jsonb, ${JSON.stringify(this.shown(run.values))}::jsonb,
          ${run.schedule?.id ?? null}, ${run.schedule?.due.toISOString() ?? null},
          ${run.automation?.runId ?? null}, ${run.automation?.step ?? null},
          ${run.record?.module ?? null}, ${run.record?.id ?? null}, ${run.chain?.rootId ?? null},
          ${JSON.stringify(run.chain?.path ?? [])}::jsonb, ${this.now().toISOString()},
          ${run.circuitStepId ?? null}, ${run.kioskStepKey ?? null}, ${run.retryOf ?? null})
        ON CONFLICT DO NOTHING RETURNING id`),
    );
    if (!row) return false;
    await this.queueJob(orgId, String(row.id), this.now().getTime());
    return true;
  }

  /** One waiting job per run and time; a finished one of the same key does not stand in the way. */
  private async queueJob(orgId: string, runId: string, at: number): Promise<void> {
    for (let again = 0; ; again++) {
      const job = await this.options.jobQueue.enqueue(
        { organizationId: orgId },
        {
          kind: FUNCTION_RUN_JOB_KIND,
          payloadVersion: 1,
          payload: { runId },
          idempotencyKey: jobKey("function-run", runId, String(at), String(again)),
          runAt: at,
        },
      );
      if (job.status === "queued" || job.status === "running") return;
    }
  }

  /** The worker's side: does a queued run once, or later when others are running. */
  async runQueued(orgId: string, runId: string, signal?: AbortSignal): Promise<void> {
    if (!isUuid(runId) || signal?.aborted) return;
    if (this.untouched.has(runId)) await this.queueAgain(orgId, runId);
    const [row] = await withOrg(systemOrgContext(orgId), async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT source FROM function_runs
        WHERE organization_id = ${orgId} AND id = ${runId} AND status = 'queued'`),
      ),
    );
    if (!row || signal?.aborted) return;
    const scheduled = row.source === "schedule";
    if (
      scheduled
        ? this.scheduleActive
        : this.background.has(orgId) || this.background.size >= BACKGROUND
    )
      return withOrg(systemOrgContext(orgId), () =>
        this.queueJob(
          orgId,
          runId,
          this.now().getTime() + (scheduled ? SCHEDULE_BUSY_MS : BUSY_MS),
        ),
      );
    if (scheduled) this.scheduleActive = true;
    else this.background.add(orgId);
    try {
      const run = await this.claim(orgId, runId, scheduled, signal);
      if (run) await this.execute(orgId, run, signal, true);
    } finally {
      if (scheduled) this.scheduleActive = false;
      else this.background.delete(orgId);
    }
  }

  private claim(
    orgId: string,
    runId: string,
    scheduled: boolean,
    signal?: AbortSignal,
  ): Promise<Claimed | null> {
    return withOrg(systemOrgContext(orgId), async (tx) => {
      if (scheduled)
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`function-schedule:${orgId}`}, 0))`,
        );
      const [row] = rowsOf(
        await tx.execute(sql`SELECT r.*, f.name, f.code, f.arguments AS definitions,
            f.version AS current
          FROM function_runs r JOIN functions f
            ON f.organization_id = r.organization_id AND f.id = r.function_id
          WHERE r.organization_id = ${orgId} AND r.id = ${runId} AND r.status = 'queued'
          FOR UPDATE OF r`),
      );
      if (!row || signal?.aborted) return null;
      if (scheduled) {
        // Across workers, leave room in this organization's queue for short jobs.
        const [active] = rowsOf(
          await tx.execute(sql`SELECT id FROM function_runs
          WHERE organization_id = ${orgId} AND source = 'schedule' AND status = 'running' LIMIT 1`),
        );
        if (active) {
          if (!signal?.aborted)
            await this.queueJob(orgId, runId, this.now().getTime() + SCHEDULE_BUSY_MS);
          return null;
        }
      }
      if (signal?.aborted) return null;
      await tx.execute(sql`UPDATE function_runs SET status = 'running', input = NULL,
          version = ${row.current}, started_at = ${this.now().toISOString()}
        WHERE organization_id = ${orgId} AND id = ${runId}`);
      const definitions = row.definitions as StoredFunction["arguments"];
      const given = (row.input ?? {}) as Record<string, unknown>;
      // An argument may have changed its type since the run was stored: then its default counts.
      const { wrong } = argumentValues(definitions, given);
      for (const name of wrong) delete given[name];
      return {
        id: runId,
        fn: {
          id: String(row.function_id),
          name: String(row.name),
          code: String(row.code),
          arguments: definitions,
        },
        source: row.source as RunSource,
        userId: String(row.user_id),
        values: argumentValues(definitions, given).values,
        chain: {
          rootId: row.root_id === null ? null : String(row.root_id),
          path: row.path as string[],
        },
        record: row.record_id
          ? { module: String(row.record_module), id: String(row.record_id) }
          : null,
        automation: row.automation_run_id
          ? { runId: String(row.automation_run_id), step: Number(row.automation_step) }
          : null,
        circuitStepId: row.circuit_step_id ? String(row.circuit_step_id) : null,
      };
    });
  }

  private run(task: Parameters<typeof runCode>[0]): Promise<CodeOutcome> {
    return (this.options.runCode ?? runCode)(task);
  }

  private taskOf(
    ctx: OrgContext,
    fn: Pick<StoredFunction, "code" | "arguments">,
    values: Readonly<Record<string, unknown>>,
  ) {
    const names = fn.arguments.map(({ name }) => name);
    return {
      code: fn.code,
      names,
      values: names.map((name) => values[name] ?? null),
      context: {},
      timeZone: ctx.orgTimeZone ?? ctx.timeZone ?? "UTC",
      call: async () => "{}",
    };
  }

  /** The person a run belongs to as they are now; null when they may not run it any more. */
  private async person(orgId: string, { userId, source }: Claimed): Promise<OrgContext | null> {
    const ctx = await memberContext(orgId, userId);
    if (!ctx) return null;
    return source === "button" || source === "kiosk" || (await isFunctionAdmin(ctx)) ? ctx : null;
  }

  /** Back to where it was before it was claimed. Throws while the database still fails. */
  private async queueAgain(orgId: string, runId: string): Promise<void> {
    await withOrg(systemOrgContext(orgId), (tx) =>
      tx.execute(sql`UPDATE function_runs SET status = 'queued', started_at = NULL,
          input = ${JSON.stringify(this.untouched.get(runId))}::jsonb
        WHERE organization_id = ${orgId} AND id = ${runId} AND status = 'running'`),
    );
    this.untouched.delete(runId);
  }

  /** A queued run that changed nothing is not over because the database failed: it runs again. */
  private async runLater(orgId: string, run: Claimed, cause: unknown): Promise<never> {
    this.untouched.set(run.id, run.values);
    await this.queueAgain(orgId, run.id);
    throw new JobExecutionError({ code: "database_unavailable", retryable: true }, cause);
  }

  private async execute(
    orgId: string,
    run: Claimed,
    signal?: AbortSignal,
    queued = false,
  ): Promise<void> {
    const stop = new AbortController();
    this.running.set(run.id, stop);
    try {
      await this.executeClaim(
        orgId,
        run,
        signal ? AbortSignal.any([signal, stop.signal]) : stop.signal,
        queued,
      );
    } finally {
      this.running.delete(run.id);
    }
  }

  stopRunning(): void {
    for (const stop of this.running.values()) stop.abort();
  }

  private async executeClaim(
    orgId: string,
    run: Claimed,
    signal: AbortSignal,
    queued: boolean,
  ): Promise<void> {
    const used = { calls: 0, writes: 0 };
    const mask = secretMask(run.values);
    const limits = { ...functionLimits(run.source), ...run.limits };
    let outcome: CodeOutcome = { ok: false, reason: "engine_error", log: [], computeMs: 0 };
    let gate: RecordGate | undefined;
    let database: unknown;
    try {
      const ctx = signal.aborted ? null : await this.person(orgId, run);
      if (signal.aborted) outcome = { ...outcome, reason: "interrupted" };
      else if (!ctx) outcome = { ...outcome, reason: "no_access" };
      else {
        const chain = {
          rootId: run.chain.rootId,
          path: [...run.chain.path, `${STEP}${run.fn.id}`],
        };
        gate = recordGate({
          person: () => this.person(orgId, run),
          // A run of its own starts a new chain with every write; one that a rule started stays
          // in the chain of that rule. Either way the function has one turn in it.
          records: (person, quiet) =>
            this.options.records(
              person,
              quiet ? { ...chain, path: [...chain.path, NO_RULES] } : chain,
            ),
          searchRecords: (person) =>
            this.options.searchRecords?.(person, chain) ?? this.options.records(person, chain),
          functions: {
            resolve: (person, apiName) => this.callable(person, apiName),
            remember: mask.add,
            signal,
          },
          limits,
          tools: this.options.tools,
          track: (person, request, ok) => {
            const [operation, target] = request;
            if (operation === "invokeUrl" || operation === "call") return;
            const method =
              operation === "update" || operation === "setVariable"
                ? "PUT"
                : operation === "create" || operation === "raiseSignal"
                  ? "POST"
                  : "GET";
            const record = ["get", "search", "create", "update", "related"].includes(operation);
            const module = operation === "related" ? request[3] : target;
            countApiCall(person, {
              method,
              route: `/crm/internal/functions/${operation}`,
              ...(record && ok && typeof module === "string" ? { module } : {}),
              application: { id: `function:${run.fn.id}`, name: run.fn.name },
              ok,
            });
          },
          describeError: this.options.describeError ?? (async (_ctx, { message }) => ({ message })),
        });
        const names = await withOrg(ctx, (tx) => peopleNames(tx, [ctx.userId]));
        const task = this.taskOf(ctx, run.fn, run.values);
        const now = this.now();
        outcome = await this.run({
          ...task,
          context: {
            user: { id: ctx.userId, name: names.get(ctx.userId) ?? "" },
            organization: { id: orgId, name: ctx.orgName },
            timeZone: task.timeZone,
            now: now.toISOString(),
            today: zonedDay(now, task.timeZone),
            source: run.source,
            record: run.record,
          },
          call: gate.call,
          signal,
          limits,
        });
      }
    } catch (error) {
      console.error("A function could not be run", error);
      database = error;
    }
    Object.assign(used, gate?.used);
    database = gate?.database ?? (isDatabaseFailure(database) ? database : undefined);
    const retry = queued && run.source !== "schedule" && !signal.aborted && !gate?.changed;
    if (database && queued) {
      if (retry) return this.runLater(orgId, run, database);
      // What it did before stays and is not done twice.
      outcome = { ...outcome, ok: false, reason: "interrupted" };
    }
    try {
      await this.finish(orgId, run, outcome, used, mask);
    } catch (error) {
      if (!retry || !isDatabaseFailure(error)) throw error;
      await this.runLater(orgId, run, error);
    }
  }

  private callable(ctx: OrgContext, apiName: string) {
    return withOrg(ctx, async (tx) => {
      const [row] = rowsOf(
        await tx.execute(sql`SELECT api_name, code, arguments FROM functions
        WHERE organization_id = ${ctx.orgId} AND lower(api_name) = lower(${apiName})`),
      );
      return row
        ? {
            apiName: String(row.api_name),
            code: String(row.code),
            arguments: row.arguments as StoredFunction["arguments"],
          }
        : null;
    });
  }

  private async finish(
    orgId: string,
    run: Claimed,
    outcome: CodeOutcome,
    used: { calls: number; writes: number },
    mask: ReturnType<typeof secretMask>,
  ): Promise<void> {
    let ended = outcome;
    let result: string | null = null;
    if (ended.ok)
      try {
        result = JSON.stringify(mask.value(ended.value));
      } catch (error) {
        if (!(error instanceof UnusableValueError)) throw error;
        ended = { ...ended, ok: false, reason: "output_limit" };
      }
    const message = ended.ok ? null : (ended.message ?? null);
    const [changed] = await withOrg(systemOrgContext(orgId), async (tx) =>
      rowsOf(
        await tx.execute(sql`UPDATE function_runs SET status = ${ended.ok ? "done" : "failed"},
            reason = ${ended.ok ? null : ended.reason},
            message = ${message === null ? null : String(mask.value(message)).slice(0, 4_000)},
            line = ${ended.ok ? null : (ended.line ?? null)},
            log = ${JSON.stringify(mask.value(ended.log))}::jsonb, result = ${result}::jsonb,
            compute_ms = ${Math.min(ended.computeMs, 2 ** 31 - 1)}, calls = ${used.calls},
            writes = ${used.writes}, finished_at = ${this.now().toISOString()}
          WHERE organization_id = ${orgId} AND id = ${run.id} AND status = 'running' RETURNING id`),
      ),
    );
    if (changed) await this.report(orgId, run, ended.ok ? null : ended.reason);
  }

  private async report(
    orgId: string,
    run: Pick<Claimed, "id" | "fn" | "automation" | "circuitStepId">,
    reason: FunctionRunReason | null,
  ): Promise<void> {
    try {
      await this.options.onFinished?.(orgId, {
        id: run.id,
        functionId: run.fn.id,
        ok: reason === null,
        reason,
        automation: run.automation,
        circuitStepId: run.circuitStepId,
      });
    } catch (error) {
      console.error("The end of a function run was not passed on", error);
    }
  }

  /** Shows on the run that it was cut off. What it wrote before that stays; it is not repeated. */
  async interrupted(orgId: string, runId: string): Promise<void> {
    if (!isUuid(runId) || this.running.has(runId)) return;
    if (this.untouched.has(runId)) return this.queueAgain(orgId, runId);
    const [row] = await withOrg(systemOrgContext(orgId), async (tx) =>
      rowsOf(
        await tx.execute(sql`UPDATE function_runs SET status = 'failed', reason = 'interrupted',
            input = NULL, finished_at = ${this.now().toISOString()}
          WHERE organization_id = ${orgId} AND id = ${runId} AND status IN ('queued', 'running')
          RETURNING *`),
      ),
    );
    if (row)
      await this.report(
        orgId,
        {
          id: runId,
          fn: { id: String(row.function_id) } as Claimed["fn"],
          automation: row.automation_run_id
            ? { runId: String(row.automation_run_id), step: Number(row.automation_step) }
            : null,
          circuitStepId: row.circuit_step_id ? String(row.circuit_step_id) : null,
        },
        "interrupted",
      );
  }

  /** Repairs what a stopped server left: runs without a job and runs that were cut off. */
  async recover(orgId: string): Promise<void> {
    const before = new Date(
      this.now().getTime() - FUNCTION_LIMITS.totalMs - RECOVERY_GRACE_MS,
    ).toISOString();
    const scheduleBefore = new Date(
      this.now().getTime() - SCHEDULE_FUNCTION_LIMITS.totalMs - RECOVERY_GRACE_MS,
    ).toISOString();
    const rows = await withOrg(systemOrgContext(orgId), async (tx) => {
      await tx.execute(sql`DELETE FROM function_runs WHERE organization_id = ${orgId}
        AND finished_at < ${new Date(this.now().getTime() - FUNCTION_KEEP_DAYS * 86_400_000).toISOString()}`);
      await tx.execute(sql`DELETE FROM deleted_function_runs WHERE organization_id = ${orgId}
        AND created_at < ${new Date(this.now().getTime() - FUNCTION_KEEP_DAYS * 86_400_000).toISOString()}`);
      return rowsOf(
        await tx.execute(sql`SELECT id, status FROM function_runs WHERE organization_id = ${orgId}
          AND ((status = 'running'
              AND started_at < CASE WHEN source = 'schedule' THEN ${scheduleBefore}::timestamptz ELSE ${before}::timestamptz END
              AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.organization_id = ${orgId}
                AND j.kind = ${FUNCTION_RUN_JOB_KIND} AND j.status = 'running'
                AND j.payload->>'runId' = function_runs.id::text))
            OR (status = 'queued' AND created_at < ${before}
              AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.organization_id = ${orgId}
                AND j.kind = ${FUNCTION_RUN_JOB_KIND} AND j.status IN ('queued', 'running')
                AND j.payload->>'runId' = function_runs.id::text)))
          ORDER BY created_at LIMIT 500`),
      );
    });
    for (const { id, status } of rows)
      if (status === "running") await this.interrupted(orgId, String(id));
      else
        await withOrg(systemOrgContext(orgId), () =>
          this.queueJob(orgId, String(id), this.now().getTime()),
        );
  }
}

/** A run keeps the category its function had: the function can move to another one later. */
export const categoryOf = (orgId: string, id: string) =>
  sql`(SELECT category FROM functions WHERE organization_id = ${orgId} AND id = ${id})`;

/** How the code sees an error of the CRM; the sandbox puts the name before its sentence. */
const CRM_ERROR = "CrmError: ";

export interface ButtonRun {
  functionId: string;
  /** The record whose page the button is on. */
  record?: { module: string; id: string };
  /** Values by argument name; the others start with their defaults. */
  values?: Record<string, unknown>;
}
export interface ButtonResult {
  runId: string;
  ok: boolean;
  reason: FunctionRunReason | null;
  /** The sentence of the CRM that ended the run, such as that the record is locked. */
  refusal: string | null;
  /** What the function gave back. */
  result: unknown;
}

export interface KioskFunctionRun extends ButtonRun {
  wait: boolean;
  /** Unique per kiosk run step so a repeated request never runs the function twice. */
  stepKey?: string;
  timeoutMs?: number;
}
export interface KioskFunctionResult extends Omit<ButtonResult, "runId"> {
  runId: string | null;
  queued: boolean;
}

const SELECT_RUNS = sql`SELECT r.*, f.name AS function_name, s.name AS schedule_name,
    EXISTS (SELECT 1 FROM function_runs again WHERE again.organization_id = r.organization_id
      AND again.retry_of = r.id) AS retried
  FROM function_runs r
  JOIN functions f ON f.organization_id = r.organization_id AND f.id = r.function_id
  LEFT JOIN function_schedules s
    ON s.organization_id = r.organization_id AND s.id = r.schedule_id`;

/** Whether the branches of a workflow rule name this function anywhere. */
const namesFunction = (id: SQL) => sql`jsonb_path_exists(branches,
  '$.**.functionId ? (@ == $id)', jsonb_build_object('id', ${id}::text))`;

/** Whether a circuit names something, in what runs or in what is being edited. */
export const circuitNames = (key: "functionId" | "circuitId", id: SQL) => sql`jsonb_path_exists(
  jsonb_build_array(published, draft), ${`$.**.${key} ? (@ == $id)`}::jsonpath,
  jsonb_build_object('id', ${id}::text))`;

/** Whether a kiosk names this function in its published version or draft. */
export const kioskNamesFunction = (id: SQL) => sql`jsonb_path_exists(
  jsonb_build_array(published, draft),
  '$.**.action ? (@.kind == "function" && @.functionId == $id)',
  jsonb_build_object('id', ${id}::text))`;

const sameCode = (a: FunctionCode, b: FunctionCode) =>
  a.code === b.code && JSON.stringify(normal(a)) === JSON.stringify(normal(b));
/** The database may return keys in another order. */
const normal = ({ arguments: list }: FunctionCode) =>
  list.map(({ name, type, value }) => [name, type, value]);

export const stale = () =>
  new ConflictError(
    errorText("functionChanged", "Somebody else changed this in the meantime. Reload the page."),
  );

/** Both the standalone button and the work it can do after a save reference button functions. */
const wizardNamesFunction = (id: SQL) => sql`jsonb_path_exists(definition,
  '$.screens[*].buttons[*].**.functionId ? (@ == $id)', jsonb_build_object('id', ${id}::text))`;
