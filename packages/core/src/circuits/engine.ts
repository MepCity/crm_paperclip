import { type SQL, sql } from "drizzle-orm";
import { iso, isoOrNull, isUuid, type Row, rowsOf } from "../approvals/shared";
import { type AppError, isAppError } from "../errors";
import type { FunctionArgument } from "../functions/model";
import type { Functions } from "../functions/service";
import { argumentValues, clean, toArgument, UnusableValueError } from "../functions/values";
import {
  type JobDefinition,
  JobExecutionError,
  type JobHandler,
  type JobQueue,
  jobKey,
} from "../jobs";
import { isClosed } from "../masking/model";
import type { RecordService } from "../records/contract";
import { listMembers, memberContext, storedNames, systemOrgContext, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { caseHolds, dataSize, readPath, writePath } from "./data";
import {
  CIRCUIT_LIMITS,
  type CircuitDefinition,
  type CircuitFailure,
  type CircuitRunSource,
  type CircuitRunStatus,
  type CircuitState,
  type OnFailure,
  type StateOf,
  type StepStatus,
} from "./model";

export const CIRCUIT_JOB_KIND = "circuit_run";
export const circuitJobDefinitions: readonly JobDefinition[] = [
  // Every step is stored together with what it starts, so a second delivery finds it done.
  { kind: CIRCUIT_JOB_KIND, version: 1, referenceKeys: ["runId"], retrySafe: true },
];
/** States one job goes through before others get their turn. */
const TURNS = 50;
/** How a circuit stands in a chain (ADR 0013). */
export const CIRCUIT_STEP = "circuit:";
/** Failures that another attempt would only repeat, or whose effect nobody knows. */
const FINAL: readonly CircuitFailure[] = ["interrupted", "step_limit", "loop_limit", "no_access"];

export interface CircuitEngineOptions {
  jobQueue: JobQueue;
  functions: Pick<Functions, "enqueue">;
  /** The ordinary record service of a person. */
  records: (ctx: OrgContext) => Pick<RecordService, "get" | "getModule">;
  /** An expected error in the person's language. */
  describeError?: (ctx: OrgContext, error: AppError) => Promise<{ message: string }>;
  now?: () => Date;
}

export interface NewRun {
  circuitId: string;
  definition: CircuitDefinition;
  version: number | null;
  source: CircuitRunSource;
  userId: string;
  input: unknown;
  name?: string;
  parentStepId?: string;
  automation?: { runId: string; step: number };
  chain?: { rootId: string | null; path: readonly string[] };
}

interface Run {
  id: string;
  circuitId: string;
  definition: CircuitDefinition;
  userId: string;
  status: CircuitRunStatus;
  steps: number;
  allowed: number;
  parentStepId: string | null;
  rootId: string | null;
  path: readonly string[];
}
interface Progress {
  total: number;
  begun: number;
  results: Record<string, unknown>;
}
interface Step {
  id: string;
  number: number;
  parentId: string | null;
  item: number | null;
  stateId: string;
  attempt: number;
  status: StepStatus;
  settled: boolean;
  input: unknown;
  progress: Progress | null;
  reason: CircuitFailure | null;
  dueAt: string | null;
}

/** A state that cannot do its work; its own way out decides what follows. */
class StateFailure extends Error {
  constructor(
    readonly reason: CircuitFailure,
    readonly detail: string | null = null,
  ) {
    super(reason);
  }
}

const runOf = (row: Row): Run => ({
  id: String(row.id),
  circuitId: String(row.circuit_id),
  definition: row.definition as CircuitDefinition,
  userId: String(row.user_id),
  status: row.status as CircuitRunStatus,
  steps: Number(row.steps),
  allowed: Number(row.allowed),
  parentStepId: row.parent_step_id ? String(row.parent_step_id) : null,
  rootId: row.root_id === null ? null : String(row.root_id),
  path: row.path as string[],
});
const stepOf = (row: Row): Step => ({
  id: String(row.id),
  number: Number(row.number),
  parentId: row.parent_id ? String(row.parent_id) : null,
  item: row.item === null ? null : Number(row.item),
  stateId: String(row.state_id),
  attempt: Number(row.attempt),
  status: row.status as StepStatus,
  settled: row.settled === true,
  input: row.input,
  progress: (row.progress as Progress | null) ?? null,
  reason: (row.reason as CircuitFailure | null) ?? null,
  dueAt: isoOrNull(row.due_at),
});

type Reading = StateOf<"record"> | StateOf<"user"> | StateOf<"organization">;
const isReading = (state: CircuitState | undefined): state is Reading =>
  state?.kind === "record" || state?.kind === "user" || state?.kind === "organization";

/** Undefined becomes null: the data is JSON and stays JSON. */
const json = (value: unknown) => JSON.stringify(value ?? null);
const within = (value: unknown) => {
  if (dataSize(value) > CIRCUIT_LIMITS.data) throw new StateFailure("too_large");
  return value;
};

/**
 * Moves runs from state to state. A run is locked while it moves, and whatever a state starts (a
 * function, another circuit, the next step) is stored in the transaction that marks the state, so
 * a job that is delivered twice or a server that stops never does a step twice.
 */
export class CircuitEngine {
  constructor(private readonly options: CircuitEngineOptions) {}

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }
  private system<T>(orgId: string, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return withOrg(systemOrgContext(orgId), work);
  }

  // Starting ------------------------------------------------------------------------------------

  /** Whether the organization has room for another run right now. */
  async room(tx: Transaction, orgId: string): Promise<boolean> {
    const [row] = rowsOf(
      await tx.execute(sql`SELECT
        (SELECT count(*) FROM circuit_runs WHERE organization_id = ${orgId}
          AND status = 'running') AS open,
        (SELECT count(*) FROM circuit_runs WHERE organization_id = ${orgId}
          AND created_at > ${new Date(this.now().getTime() - 600_000).toISOString()}) AS started`),
    );
    return Number(row?.open) < CIRCUIT_LIMITS.open && Number(row?.started) < CIRCUIT_LIMITS.starts;
  }

  /** Stores a run and queues it, together with whatever else `tx` stores; null when it is there. */
  async start(tx: Transaction, orgId: string, run: NewRun): Promise<string | null> {
    const { start } = run.definition;
    const input = clean(run.input ?? null);
    const [row] = rowsOf(
      await tx.execute(sql`INSERT INTO circuit_runs (organization_id, circuit_id, version,
          definition, name, source, user_id, input, allowed, parent_step_id, automation_run_id,
          automation_step, root_id, path, created_at)
        VALUES (${orgId}, ${run.circuitId}, ${run.version}, ${json(run.definition)}::jsonb,
          ${run.name ?? ""}, ${run.source}, ${run.userId}, ${json(input)}::jsonb,
          ${CIRCUIT_LIMITS.steps}, ${run.parentStepId ?? null}, ${run.automation?.runId ?? null},
          ${run.automation?.step ?? null}, ${run.chain?.rootId ?? null},
          ${JSON.stringify([...(run.chain?.path ?? []), `${CIRCUIT_STEP}${run.circuitId}`])}::jsonb,
          ${this.now().toISOString()})
        ON CONFLICT DO NOTHING RETURNING *`),
    );
    if (!row) return null;
    const stored = runOf(row);
    if (start) await this.addStep(tx, orgId, stored, { stateId: start, input });
    await this.wake(orgId, stored.id);
    return stored.id;
  }

  /** One waiting job per run and time; a finished one of the same key does not stand in the way. */
  async wake(orgId: string, runId: string, at = this.now()): Promise<void> {
    for (let again = 0; ; again++) {
      const job = await this.options.jobQueue.enqueue(
        { organizationId: orgId },
        {
          kind: CIRCUIT_JOB_KIND,
          payloadVersion: 1,
          payload: { runId },
          idempotencyKey: jobKey("circuit-run", runId, String(at.getTime()), String(again)),
          runAt: at.getTime(),
        },
      );
      if (job.status === "queued" || job.status === "running") return;
    }
  }

  // Moving --------------------------------------------------------------------------------------

  /** The worker's side: goes on until everything left waits for something else. */
  async advance(orgId: string, runId: string, signal?: AbortSignal): Promise<void> {
    if (!isUuid(runId)) return;
    for (let turn = 0; turn < TURNS; turn++) {
      if (signal?.aborted) return;
      if (!(await this.turn(orgId, runId))) return;
    }
    await this.system(orgId, () => this.wake(orgId, runId));
  }

  private async turn(orgId: string, runId: string): Promise<boolean> {
    const reading = await this.system(orgId, async (tx) => {
      const run = await this.lock(tx, orgId, runId);
      if (run?.status !== "running") return null;
      const step = await this.nextStep(tx, orgId, runId);
      if (!step) {
        await this.sleep(tx, orgId, run);
        return null;
      }
      const state = run.definition.states.find((item) => item.id === step.stateId);
      if (step.status === "ready" && isReading(state)) return { run, step, state };
      await this.attempt(tx, orgId, run, step, state);
      return true;
    });
    if (reading === null || reading === true) return reading === true;
    // Reading changes nothing and may be done again, so no lock is held for it.
    const { run, step, state } = reading;
    const found = await this.read(orgId, run, state, step.input).catch((error: unknown) => {
      if (error instanceof StateFailure) return error;
      throw error;
    });
    await this.system(orgId, async (tx) => {
      const current = await this.lock(tx, orgId, runId);
      const [row] = rowsOf(
        await tx.execute(sql`SELECT * FROM circuit_steps
          WHERE organization_id = ${orgId} AND id = ${step.id} AND status = 'ready'`),
      );
      if (current?.status !== "running" || !row) return;
      if (found instanceof StateFailure) await this.fail(tx, orgId, current, step, state, found);
      else await this.settle(tx, orgId, current, step, state, () => this.pass(step, state, found));
    });
    return true;
  }

  private async lock(tx: Transaction, orgId: string, runId: string): Promise<Run | null> {
    const [row] = rowsOf(
      await tx.execute(sql`SELECT * FROM circuit_runs
        WHERE organization_id = ${orgId} AND id = ${runId} FOR UPDATE`),
    );
    return row ? runOf(row) : null;
  }

  /** The oldest step that can go on now: its time has come, or what it waited for is over. */
  private async nextStep(tx: Transaction, orgId: string, runId: string): Promise<Step | null> {
    const [row] = rowsOf(
      await tx.execute(sql`SELECT s.* FROM circuit_steps s
        LEFT JOIN function_runs f
          ON f.organization_id = s.organization_id AND f.circuit_step_id = s.id
        LEFT JOIN circuit_runs c ON c.organization_id = s.organization_id AND c.parent_step_id = s.id
        WHERE s.organization_id = ${orgId} AND s.run_id = ${runId}
          AND s.status IN ('ready', 'waiting') AND s.progress IS NULL
          AND (s.due_at <= ${this.now().toISOString()}
            OR (s.due_at IS NULL AND (s.status = 'ready'
              OR coalesce(f.status, c.status, 'gone') NOT IN ('queued', 'running'))))
        ORDER BY s.number LIMIT 1`),
    );
    return row ? stepOf(row) : null;
  }

  /** Nothing to do now: a waiting run is a row and one job at the time it goes on. */
  private async sleep(tx: Transaction, orgId: string, run: Run): Promise<void> {
    const [row] = rowsOf(
      await tx.execute(sql`SELECT min(due_at) AS due, count(*) AS open FROM circuit_steps
        WHERE organization_id = ${orgId} AND run_id = ${run.id} AND status IN ('ready', 'waiting')`),
    );
    if (row?.due) await this.wake(orgId, run.id, new Date(iso(row.due)));
    // A run without a first state has nothing to do at all.
    else if (!Number(row?.open))
      await this.endRun(tx, orgId, run, { status: "done", output: null });
  }

  private async attempt(
    tx: Transaction,
    orgId: string,
    run: Run,
    step: Step,
    state: CircuitState | undefined,
  ): Promise<void> {
    if (!state) return this.fail(tx, orgId, run, step, undefined, new StateFailure("path_empty"));
    await this.settle(tx, orgId, run, step, state, () =>
      step.status === "waiting"
        ? this.arrived(tx, orgId, step, state)
        : this.begin(tx, orgId, run, step, state),
    );
  }

  /** Does the work of a step and stores where it leads. Undefined means that it waits. */
  private async settle(
    tx: Transaction,
    orgId: string,
    run: Run,
    step: Step,
    state: CircuitState,
    work: () => Promise<Way | undefined> | Way,
  ): Promise<void> {
    let way: Way | undefined;
    try {
      way = await work();
      if (way) within(way.output);
    } catch (error) {
      if (!(error instanceof StateFailure)) throw error;
      return this.fail(tx, orgId, run, step, state, error);
    }
    if (way) await this.done(tx, orgId, run, step, way);
  }

  private async begin(
    tx: Transaction,
    orgId: string,
    run: Run,
    step: Step,
    state: CircuitState,
  ): Promise<Way | undefined> {
    const data = step.input;
    switch (state.kind) {
      case "pass":
        return this.pass(step, state, state.value);
      case "success":
        return { output: readPath(data, state.outputPath) ?? null, to: null };
      case "failure":
        throw new StateFailure(
          "failure_state",
          state.message ? `${state.error}: ${state.message}` : state.error,
        );
      case "branch": {
        const matched = state.cases.find((item) => caseHolds(data, item));
        return { output: data, to: matched ? matched.to : state.otherwise };
      }
      case "wait":
        await this.waits(tx, orgId, step, this.wakeTime(state, data));
        return undefined;
      case "function":
        await this.startFunction(tx, orgId, run, step, state);
        await this.waits(tx, orgId, step);
        return undefined;
      case "circuit":
        await this.startCircuit(tx, orgId, run, step, state);
        await this.waits(tx, orgId, step);
        return undefined;
      case "parallel":
      case "batch":
        return this.fanOut(tx, orgId, run, step, state);
      default:
        throw new Error(`State ${state.kind} is read elsewhere`);
    }
  }

  private pass(
    step: Step,
    state: Extract<CircuitState, { inputPath: string }>,
    result: unknown,
  ): Way {
    const data = readPath(step.input, state.inputPath);
    const merged =
      result === undefined || state.resultPath === null
        ? data
        : writePath(data, state.resultPath, result);
    return { output: readPath(merged, state.outputPath) ?? null, to: state.to };
  }

  private wakeTime({ until }: StateOf<"wait">, data: unknown): Date {
    const now = this.now().getTime();
    let at: number;
    if (until.kind === "time") {
      const seconds = { seconds: 1, minutes: 60, hours: 3_600, days: 86_400 }[until.unit];
      at = now + until.amount * seconds * 1_000;
    } else {
      const value = readPath(data, until.path);
      at = typeof value === "string" ? Date.parse(value) : Number.NaN;
    }
    if (!Number.isFinite(at) || at - now > CIRCUIT_LIMITS.waitDays * 86_400_000)
      throw new StateFailure("wait_time");
    return new Date(Math.max(at, now));
  }

  private waits(tx: Transaction, orgId: string, step: Step, until?: Date) {
    return this.mark(
      tx,
      orgId,
      step.id,
      sql`status = 'waiting', started_at = ${this.now().toISOString()},
        due_at = ${until?.toISOString() ?? null}::timestamptz`,
    );
  }

  private mark(tx: Transaction, orgId: string, id: string, values: SQL) {
    return tx.execute(
      sql`UPDATE circuit_steps SET ${values} WHERE organization_id = ${orgId} AND id = ${id}`,
    );
  }

  private async startFunction(
    tx: Transaction,
    orgId: string,
    run: Run,
    step: Step,
    state: StateOf<"function">,
  ): Promise<void> {
    const [fn] = isUuid(state.functionId)
      ? rowsOf(
          await tx.execute(sql`SELECT category, arguments FROM functions
            WHERE organization_id = ${orgId} AND id = ${state.functionId}`),
        )
      : [];
    if (!fn || !circuitFunction(fn.category)) throw new StateFailure("function_gone");
    const list = fn.arguments as FunctionArgument[];
    const data = readPath(step.input, state.inputPath);
    const given = Object.fromEntries(
      state.arguments.flatMap(({ name, from }) => {
        const type = list.find((argument) => argument.name === name)?.type;
        if (!type) return [];
        return [
          [name, from.kind === "value" ? from.value : toArgument(type, readPath(data, from.path))],
        ];
      }),
    );
    const { values, wrong } = argumentValues(list, given);
    if (wrong.length) throw new StateFailure("arguments", wrong.join(", "));
    within(values);
    await this.options.functions.enqueue(tx, orgId, {
      functionId: state.functionId,
      source: "circuit",
      userId: run.userId,
      values,
      chain: { rootId: run.rootId, path: run.path },
      circuitStepId: step.id,
    });
  }

  private async startCircuit(
    tx: Transaction,
    orgId: string,
    run: Run,
    step: Step,
    state: StateOf<"circuit">,
  ): Promise<void> {
    const inside = run.path.filter((part) => part.startsWith(CIRCUIT_STEP)).length;
    if (inside >= CIRCUIT_LIMITS.depth || run.path.includes(`${CIRCUIT_STEP}${state.circuitId}`))
      throw new StateFailure("loop_limit");
    const [row] = isUuid(state.circuitId)
      ? rowsOf(
          await tx.execute(sql`SELECT published, version FROM circuits
            WHERE organization_id = ${orgId} AND id = ${state.circuitId} AND active`),
        )
      : [];
    if (!row) throw new StateFailure("circuit_gone");
    if (!(await this.room(tx, orgId))) throw new StateFailure("too_many_runs");
    // It keeps the person of the outer run: starting a circuit never gives more rights.
    await this.start(tx, orgId, {
      circuitId: state.circuitId,
      definition: row.published as CircuitDefinition,
      version: Number(row.version),
      source: "circuit",
      userId: run.userId,
      input: readPath(step.input, state.inputPath),
      parentStepId: step.id,
      chain: { rootId: run.rootId, path: run.path },
    });
  }

  private async fanOut(
    tx: Transaction,
    orgId: string,
    run: Run,
    step: Step,
    state: StateOf<"parallel"> | StateOf<"batch">,
  ): Promise<Way | undefined> {
    const items = itemsOf(step, state);
    if (!items.length) return this.pass(step, state, []);
    const begun = state.kind === "batch" ? Math.min(items.length, state.together) : items.length;
    await this.mark(
      tx,
      orgId,
      step.id,
      sql`status = 'waiting', started_at = ${this.now().toISOString()},
        progress = ${JSON.stringify({ total: items.length, begun, results: {} })}::jsonb`,
    );
    for (let item = 0; item < begun; item++) {
      const added = await this.beginPath(tx, orgId, run, step, state, item, items);
      if (!added) return undefined;
    }
    return undefined;
  }

  /** False when the run ended because it has made too many steps. */
  private beginPath(
    tx: Transaction,
    orgId: string,
    run: Run,
    parent: Pick<Step, "id">,
    state: StateOf<"parallel"> | StateOf<"batch">,
    item: number,
    items: readonly unknown[],
  ): Promise<boolean> {
    const start = state.kind === "batch" ? state.start : state.paths[item]?.start;
    return this.addStep(tx, orgId, run, {
      stateId: start ?? "",
      input: items[item],
      parentId: parent.id,
      item,
    });
  }

  /** What a waiting step gets once its time has come or the other run is over. */
  private async arrived(
    tx: Transaction,
    orgId: string,
    step: Step,
    state: CircuitState,
  ): Promise<Way> {
    if (state.kind === "wait") return { output: step.input, to: state.to };
    if (state.kind === "function") {
      const [row] = rowsOf(
        await tx.execute(sql`SELECT status, reason, message, result FROM function_runs
          WHERE organization_id = ${orgId} AND circuit_step_id = ${step.id}`),
      );
      if (!row) throw new StateFailure("function_gone");
      if (row.status !== "done")
        throw new StateFailure(
          row.reason === "interrupted"
            ? "interrupted"
            : row.reason === "no_access"
              ? "no_access"
              : "function_failed",
          row.message === null ? null : String(row.message),
        );
      return this.pass(step, state, row.result ?? null);
    }
    if (state.kind === "circuit") {
      const [row] = rowsOf(
        await tx.execute(sql`SELECT status, reason, message, output FROM circuit_runs
          WHERE organization_id = ${orgId} AND parent_step_id = ${step.id}`),
      );
      if (!row) throw new StateFailure("circuit_gone");
      if (row.status !== "done")
        throw new StateFailure(
          row.reason === "interrupted" ? "interrupted" : "circuit_failed",
          row.message === null ? null : String(row.message),
        );
      return this.pass(step, state, row.output ?? null);
    }
    throw new Error(`State ${state.kind} does not wait`);
  }

  private async read(orgId: string, run: Run, state: Reading, input: unknown): Promise<unknown> {
    const ctx = await memberContext(orgId, run.userId);
    if (!ctx) throw new StateFailure("no_access");
    const data = readPath(input, state.inputPath);
    if (state.kind === "organization")
      return { id: orgId, name: ctx.orgName, timeZone: ctx.orgTimeZone ?? null };
    if (state.kind === "user") {
      const id = state.userPath === null ? run.userId : readPath(data, state.userPath);
      const member = (await listMembers(storedNames(ctx))).find(({ userId }) => userId === id);
      if (!member) throw new StateFailure("user_gone");
      return { id: member.userId, name: member.name, email: member.email };
    }
    const id = readPath(data, state.recordPath);
    if (typeof id !== "string" || !id) throw new StateFailure("path_empty", state.recordPath);
    try {
      const record = await this.options.records(ctx).get(state.module, id);
      const { fields } = await this.options.records(ctx).getModule(state.module);
      // A mask is no value to decide by or to write somewhere else.
      const open = { ...record.fields };
      for (const field of fields) if (isClosed(field)) delete open[field.apiName];
      return within(clean({ id: record.id, module: state.module, ...open }));
    } catch (error) {
      if (error instanceof UnusableValueError) throw new StateFailure("record_unavailable");
      if (!isAppError(error)) throw error;
      const described = await this.options.describeError?.(ctx, error);
      throw new StateFailure("record_unavailable", described?.message ?? error.message);
    }
  }

  // Ending a step -------------------------------------------------------------------------------

  private async done(tx: Transaction, orgId: string, run: Run, step: Step, { output, to }: Way) {
    await this.mark(
      tx,
      orgId,
      step.id,
      sql`status = 'done', output = ${json(output)}::jsonb, next_state = ${to}, due_at = NULL,
        started_at = coalesce(started_at, ${this.now().toISOString()}),
        finished_at = ${this.now().toISOString()}`,
    );
    await this.follow(tx, orgId, run, step, to, output);
  }

  private async follow(
    tx: Transaction,
    orgId: string,
    run: Run,
    { parentId, item }: Pick<Step, "parentId" | "item">,
    to: string | null,
    data: unknown,
  ): Promise<void> {
    if (to) {
      await this.addStep(tx, orgId, run, { stateId: to, input: data, parentId, item });
      return;
    }
    if (!parentId) return this.endRun(tx, orgId, run, { status: "done", output: data });
    const parent = await this.step(tx, orgId, parentId);
    const state = run.definition.states.find(({ id }) => id === parent.stateId);
    const { progress } = parent;
    if (!progress || (state?.kind !== "parallel" && state?.kind !== "batch")) return;
    const results = { ...progress.results, [String(item)]: data ?? null };
    // The next item takes the place of the one that is over.
    const next = progress.begun < progress.total ? progress.begun : null;
    await this.mark(
      tx,
      orgId,
      parentId,
      sql`progress = ${JSON.stringify({
        total: progress.total,
        begun: next === null ? progress.begun : next + 1,
        results,
      })}::jsonb`,
    );
    if (next !== null)
      await this.beginPath(tx, orgId, run, parent, state, next, itemsOf(parent, state));
    else if (Object.keys(results).length === progress.total)
      await this.settle(tx, orgId, run, parent, state, () =>
        this.pass(
          parent,
          state,
          Array.from({ length: progress.total }, (_, index) => results[String(index)]),
        ),
      );
  }

  private async step(tx: Transaction, orgId: string, id: string): Promise<Step> {
    const [row] = rowsOf(
      await tx.execute(
        sql`SELECT * FROM circuit_steps WHERE organization_id = ${orgId} AND id = ${id}`,
      ),
    );
    return stepOf(row as Row);
  }

  private async addStep(
    tx: Transaction,
    orgId: string,
    run: Run,
    step: {
      stateId: string;
      input: unknown;
      parentId?: string | null;
      item?: number | null;
      attempt?: number;
      dueAt?: Date;
    },
  ): Promise<boolean> {
    run.steps++;
    const over = run.steps > run.allowed;
    await tx.execute(sql`INSERT INTO circuit_steps (organization_id, run_id, number, parent_id, item,
        state_id, attempt, status, reason, input, due_at, created_at, finished_at)
      VALUES (${orgId}, ${run.id}, ${run.steps}, ${step.parentId ?? null}, ${step.item ?? null},
        ${step.stateId}, ${step.attempt ?? 1}, ${over ? "failed" : "ready"},
        ${over ? "step_limit" : null}, ${json(step.input)}::jsonb,
        ${step.dueAt?.toISOString() ?? null}::timestamptz, ${this.now().toISOString()},
        ${over ? this.now().toISOString() : null}::timestamptz)`);
    await tx.execute(sql`UPDATE circuit_runs SET steps = ${run.steps}
      WHERE organization_id = ${orgId} AND id = ${run.id}`);
    // No way out of a state helps against this one: the whole run ends.
    if (over) await this.endRun(tx, orgId, run, { status: "failed", reason: "step_limit" });
    return !over;
  }

  /** Another attempt, the way out of the state, or the end of the path or run it belongs to. */
  private async fail(
    tx: Transaction,
    orgId: string,
    run: Run,
    step: Step,
    state: CircuitState | undefined,
    { reason, detail }: StateFailure,
  ): Promise<void> {
    const policy: OnFailure | undefined =
      state && "onFailure" in state ? state.onFailure : undefined;
    const again = policy && step.attempt <= policy.retries && !FINAL.includes(reason);
    const out = policy?.fallback ?? null;
    const message = detail?.replaceAll("\0", "").slice(0, 4_000) || null;
    await this.mark(
      tx,
      orgId,
      step.id,
      sql`status = 'failed', reason = ${reason}, message = ${message}, due_at = NULL,
        settled = ${Boolean(again || out)}, next_state = ${again ? null : out},
        started_at = coalesce(started_at, ${this.now().toISOString()}),
        finished_at = ${this.now().toISOString()}`,
    );
    await this.halt(tx, orgId, run.id, step.id);
    if (again) {
      await this.addStep(tx, orgId, run, {
        ...step,
        attempt: step.attempt + 1,
        dueAt: new Date(this.now().getTime() + policy.delaySeconds * 1_000),
      });
      return;
    }
    if (out) {
      const data = writePath(step.input, "$.error", { state: state?.name, reason, message });
      await this.follow(tx, orgId, run, step, out, data);
      return;
    }
    if (step.parentId) {
      const parent = await this.step(tx, orgId, step.parentId);
      if (parent.status !== "waiting") return;
      await this.fail(
        tx,
        orgId,
        run,
        parent,
        run.definition.states.find(({ id }) => id === parent.stateId),
        // What was cut off stays so for the states around it: their retries would do it again.
        new StateFailure(
          reason === "interrupted" ? reason : "path_failed",
          message ?? state?.name ?? null,
        ),
      );
      return;
    }
    await this.endRun(tx, orgId, run, { status: "failed", reason, message });
  }

  // Ending a run --------------------------------------------------------------------------------

  private async endRun(
    tx: Transaction,
    orgId: string,
    run: Run,
    end:
      | { status: "done"; output: unknown }
      | { status: "failed"; reason: CircuitFailure; message?: string | null }
      | { status: "stopped"; by: string },
  ): Promise<void> {
    const failed = end.status === "failed" ? end : undefined;
    run.status = end.status;
    await tx.execute(sql`UPDATE circuit_runs SET status = ${end.status},
        output = ${end.status === "done" ? json(end.output) : null}::jsonb,
        reason = ${failed?.reason ?? null}, message = ${failed?.message ?? null},
        stopped_by = ${end.status === "stopped" ? end.by : null},
        finished_at = ${this.now().toISOString()}
      WHERE organization_id = ${orgId} AND id = ${run.id}`);
    if (end.status !== "done") await this.halt(tx, orgId, run.id, null);
    if (run.parentStepId) {
      const [parent] = rowsOf(
        await tx.execute(sql`SELECT run_id FROM circuit_steps
          WHERE organization_id = ${orgId} AND id = ${run.parentStepId}`),
      );
      if (parent) await this.wake(orgId, String(parent.run_id));
    }
  }

  /**
   * Stops what is still open below a step, or in the whole run. A function that has not begun is
   * taken back; one that is running right now ends by itself, and nothing follows it.
   */
  private async halt(
    tx: Transaction,
    orgId: string,
    runId: string,
    parentId: string | null,
  ): Promise<void> {
    const rows = rowsOf(
      await tx.execute(sql`WITH RECURSIVE below AS (
          SELECT id FROM circuit_steps WHERE organization_id = ${orgId} AND run_id = ${runId}
            AND ${parentId === null ? sql`parent_id IS NULL` : sql`parent_id = ${parentId}`}
          UNION ALL SELECT s.id FROM circuit_steps s JOIN below ON s.parent_id = below.id
            WHERE s.organization_id = ${orgId})
        UPDATE circuit_steps SET status = 'stopped', finished_at = ${this.now().toISOString()}
        WHERE organization_id = ${orgId} AND id IN (SELECT id FROM below)
          AND status IN ('ready', 'waiting') RETURNING id`),
    );
    if (!rows.length) return;
    const ids = JSON.stringify(rows.map(({ id }) => id));
    const those = sql`(SELECT value::uuid FROM jsonb_array_elements_text(${ids}::jsonb))`;
    await tx.execute(sql`UPDATE function_runs SET status = 'failed', reason = 'cancelled',
        input = NULL, finished_at = ${this.now().toISOString()}
      WHERE organization_id = ${orgId} AND circuit_step_id IN ${those} AND status = 'queued'`);
    for (const row of rowsOf(
      await tx.execute(sql`SELECT * FROM circuit_runs WHERE organization_id = ${orgId}
        AND parent_step_id IN ${those} AND status = 'running' ORDER BY id FOR UPDATE`),
    ))
      await this.endRun(tx, orgId, runOf(row), { status: "stopped", by: "" });
  }

  /** Stops a run with everything it started; false when it was over already. */
  async stop(tx: Transaction, orgId: string, runId: string, by: string): Promise<boolean> {
    const run = await this.lock(tx, orgId, runId);
    if (run?.status !== "running") return false;
    await this.endRun(tx, orgId, run, { status: "stopped", by });
    return true;
  }

  /** Goes on where a run failed or was stopped; what was done stays done. */
  async retry(tx: Transaction, orgId: string, runId: string): Promise<boolean> {
    const run = await this.lock(tx, orgId, runId);
    if (!run || (run.status !== "failed" && run.status !== "stopped")) return false;
    run.status = "running";
    run.allowed = run.steps + CIRCUIT_LIMITS.steps;
    await tx.execute(sql`UPDATE circuit_runs SET status = 'running', allowed = ${run.allowed},
        reason = NULL, message = NULL, stopped_by = NULL, finished_at = NULL
      WHERE organization_id = ${orgId} AND id = ${runId}`);
    await this.reopen(tx, orgId, run, null);
    await this.wake(orgId, runId);
    return true;
  }

  private async reopen(
    tx: Transaction,
    orgId: string,
    run: Run,
    parentId: string | null,
  ): Promise<void> {
    const steps = rowsOf(
      await tx.execute(sql`SELECT * FROM circuit_steps
        WHERE organization_id = ${orgId} AND run_id = ${run.id}
          AND ${parentId === null ? sql`parent_id IS NULL` : sql`parent_id = ${parentId}`}
          AND status IN ('failed', 'stopped') AND NOT settled ORDER BY number FOR UPDATE`),
    ).map(stepOf);
    const waits = (id: string) =>
      this.mark(
        tx,
        orgId,
        id,
        sql`status = 'waiting', reason = NULL, message = NULL, finished_at = NULL`,
      );
    for (const step of steps) {
      const kind = run.definition.states.find(({ id }) => id === step.stateId)?.kind;
      if (
        step.progress &&
        (step.status === "stopped" || ["path_failed", "interrupted"].includes(step.reason ?? ""))
      ) {
        await waits(step.id);
        await this.reopen(tx, orgId, run, step.id);
        continue;
      }
      if (kind === "circuit") {
        const [child] = rowsOf(
          await tx.execute(sql`SELECT id, status FROM circuit_runs
            WHERE organization_id = ${orgId} AND parent_step_id = ${step.id}`),
        );
        if (child) {
          await this.retry(tx, orgId, String(child.id));
          await waits(step.id);
          continue;
        }
      }
      if (step.status === "stopped") {
        const [fn] = rowsOf(
          await tx.execute(sql`SELECT status, reason FROM function_runs
            WHERE organization_id = ${orgId} AND circuit_step_id = ${step.id}`),
        );
        // It had begun and may have written: its own end counts, whenever that comes.
        if (fn && fn.reason !== "cancelled") {
          await waits(step.id);
          continue;
        }
        if (!fn && kind === "wait" && step.dueAt) {
          await waits(step.id);
          continue;
        }
      }
      await this.mark(tx, orgId, step.id, sql`settled = true`);
      await this.addStep(tx, orgId, run, { ...step, attempt: step.attempt + 1, dueAt: undefined });
    }
  }

  // Keeping up ----------------------------------------------------------------------------------

  /** A function that a circuit started is over. */
  async functionEnded(orgId: string, stepId: string): Promise<void> {
    await this.system(orgId, async (tx) => {
      const [row] = rowsOf(
        await tx.execute(sql`SELECT run_id FROM circuit_steps
          WHERE organization_id = ${orgId} AND id = ${stepId} AND status = 'waiting'`),
      );
      if (row) await this.wake(orgId, String(row.run_id));
    });
  }

  /** The job of a run could not be done, however often it was tried. */
  async interrupted(orgId: string, runId: string): Promise<void> {
    if (!isUuid(runId)) return;
    await this.system(orgId, async (tx) => {
      const run = await this.lock(tx, orgId, runId);
      if (run?.status === "running")
        await this.endRun(tx, orgId, run, { status: "failed", reason: "interrupted" });
    });
  }

  /** Wakes runs that a stopped server left without a job, and forgets old ones. */
  async recover(orgId: string): Promise<void> {
    const before = this.now().getTime() - CIRCUIT_LIMITS.keepDays * 86_400_000;
    const rows = await this.system(orgId, async (tx) => {
      await tx.execute(sql`DELETE FROM circuit_runs WHERE organization_id = ${orgId}
        AND finished_at < ${new Date(before).toISOString()}
        AND NOT EXISTS (SELECT 1 FROM circuit_steps s
          WHERE s.organization_id = ${orgId} AND s.id = circuit_runs.parent_step_id)`);
      return rowsOf(
        await tx.execute(sql`SELECT id FROM circuit_runs r
          WHERE organization_id = ${orgId} AND status = 'running'
            AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.organization_id = ${orgId}
              AND j.kind = ${CIRCUIT_JOB_KIND} AND j.status IN ('queued', 'running')
              AND j.payload->>'runId' = r.id::text)
            AND EXISTS (SELECT 1 FROM circuit_steps s
              LEFT JOIN function_runs f
                ON f.organization_id = s.organization_id AND f.circuit_step_id = s.id
              LEFT JOIN circuit_runs c
                ON c.organization_id = s.organization_id AND c.parent_step_id = s.id
              WHERE s.organization_id = ${orgId} AND s.run_id = r.id
                AND s.status IN ('ready', 'waiting') AND s.progress IS NULL
                AND (s.due_at IS NOT NULL OR s.status = 'ready'
                  OR coalesce(f.status, c.status, 'gone') NOT IN ('queued', 'running')))
          ORDER BY created_at LIMIT 500`),
      );
    });
    for (const { id } of rows) await this.system(orgId, () => this.wake(orgId, String(id)));
  }
}

/** The data a step hands on, and the state that gets it. */
interface Way {
  output: unknown;
  to: string | null;
}

/** Functions a circuit may start; the others belong to schedules and buttons. */
export const circuitFunction = (category: unknown): boolean =>
  category === "standalone" || category === "automation";

function itemsOf(step: Step, state: StateOf<"parallel"> | StateOf<"batch">): unknown[] {
  const data = readPath(step.input, state.inputPath) ?? null;
  // Every path gets the same data.
  if (state.kind === "parallel") return state.paths.map(() => data);
  const items = readPath(data, state.itemsPath);
  if (!Array.isArray(items)) throw new StateFailure("not_a_list", state.itemsPath);
  if (items.length > CIRCUIT_LIMITS.items) throw new StateFailure("too_many_items");
  return items;
}

/** The worker's side of circuits. */
export function createCircuitHandlers(engine: CircuitEngine): JobHandler[] {
  return [
    {
      kind: CIRCUIT_JOB_KIND,
      version: 1,
      isCurrent: async () => true,
      run: async ({ organizationId, job: { payload }, signal }) => {
        try {
          await engine.advance(organizationId, payload.runId ?? "", signal);
        } catch (error) {
          console.error("A circuit could not go on", error);
          // Nothing of the step was stored, so it can be tried again.
          throw new JobExecutionError({ code: "transient", retryable: true }, error);
        }
      },
      onFailed: ({ organizationId, payload }) =>
        engine.interrupted(organizationId, payload.runId ?? ""),
    },
  ];
}
