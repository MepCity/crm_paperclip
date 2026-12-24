import { type SQL, sql } from "drizzle-orm";
import { getAccessSnapshot } from "../access/context";
import {
  iso,
  isoOrNull,
  isUuid,
  pgCode,
  type Row,
  requireProcessAdmin,
  rowsOf,
} from "../approvals/shared";
import { isAutomationModule } from "../automation/model";
import { finish, parse } from "../automation/validate";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../errors";
import type { FunctionArgument } from "../functions/model";
import { circuitNames, isFunctionAdmin } from "../functions/service";
import { secretMask, UnusableValueError } from "../functions/values";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { circuitProblems } from "./check";
import { dataSize } from "./data";
import { type CircuitEngine, circuitFunction, type NewRun } from "./engine";
import {
  CIRCUIT_LIMITS,
  type Circuit,
  type CircuitDefinition,
  type CircuitFailure,
  type CircuitRun,
  type CircuitRunSource,
  type CircuitRunStatus,
  type CircuitRunSummary,
  type CircuitStep,
  type CircuitUse,
  circuitDefinitionSchema,
  circuitHeadSchema,
  emptyCircuit,
  type StepStatus,
} from "./model";

export interface ListedCircuit extends Circuit {
  uses: readonly CircuitUse[];
  running: number;
  lastRun: { at: string; status: CircuitRunStatus } | null;
}
export interface RunFilter {
  circuitId?: string;
  status?: CircuitRunStatus;
}

const missing = () => new NotFoundError(errorText("circuitNotFound", "Circuit not found."));
const runMissing = () => new NotFoundError(errorText("circuitRunNotFound", "Run not found."));
const stale = () =>
  new ConflictError(
    errorText("savedActionChanged", "Somebody else changed this in the meantime. Reload the page."),
  );
const full = () =>
  new ConflictError(
    errorText("circuitsBusy", "Too many circuits are running right now. Try again later."),
  );

const circuitRow = (row: Row): Circuit => ({
  id: String(row.id),
  name: String(row.name),
  description: String(row.description),
  active: row.active === true,
  draft: (row.draft as CircuitDefinition | null) ?? null,
  published: (row.published as CircuitDefinition | null) ?? null,
  version: Number(row.version),
  ownerId: row.owner_id ? String(row.owner_id) : null,
  publishedAt: isoOrNull(row.published_at),
  revision: Number(row.revision),
  updatedBy: String(row.updated_by),
  updatedAt: iso(row.updated_at),
});
const summaryRow = (row: Row): CircuitRunSummary => ({
  id: String(row.id),
  circuitId: String(row.circuit_id),
  circuitName: String(row.circuit_name ?? ""),
  version: row.version === null ? null : Number(row.version),
  name: String(row.name),
  source: row.source as CircuitRunSource,
  userId: String(row.user_id),
  status: row.status as CircuitRunStatus,
  reason: (row.reason as CircuitFailure | null) ?? null,
  steps: Number(row.steps),
  parentRunId: row.parent_run_id ? String(row.parent_run_id) : null,
  stoppedBy: row.stopped_by ? String(row.stopped_by) : null,
  createdAt: iso(row.created_at),
  finishedAt: isoOrNull(row.finished_at),
});

const SELECT_RUNS = sql`SELECT r.*, c.name AS circuit_name, p.run_id AS parent_run_id
  FROM circuit_runs r
  JOIN circuits c ON c.organization_id = r.organization_id AND c.id = r.circuit_id
  LEFT JOIN circuit_steps p ON p.organization_id = r.organization_id AND p.id = r.parent_step_id`;

/** Setup and history of circuits (ADR 0038). Every call checks the caller's profile. */
export class Circuits {
  constructor(
    readonly engine: CircuitEngine,
    private readonly options: {
      /** Whether the organization has the module; its record service knows. */
      moduleExists: (ctx: OrgContext, module: string) => Promise<boolean>;
    },
  ) {}

  private async managed<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    try {
      return await withOrg(ctx, async (tx) => {
        await requireProcessAdmin(tx, ctx);
        return work(tx);
      });
    } catch (error) {
      if (pgCode(error) === "23505") throw new ValidationError({ name: ["taken"] });
      throw error;
    }
  }

  private async row(tx: Transaction, ctx: OrgContext, id: string, revision?: number) {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(sql`SELECT * FROM circuits
            WHERE organization_id = ${ctx.orgId} AND id = ${id} FOR UPDATE`),
        )
      : [];
    if (!row) throw missing();
    const circuit = circuitRow(row);
    if (revision !== undefined && circuit.revision !== revision) throw stale();
    return circuit;
  }

  private async usesOf(tx: Transaction, orgId: string, id: string): Promise<CircuitUse[]> {
    return rowsOf(
      await tx.execute(sql`SELECT 'workflow' AS kind, id, name FROM workflow_rules
          WHERE organization_id = ${orgId} AND jsonb_path_exists(branches,
            '$.**.circuitId ? (@ == $id)', jsonb_build_object('id', ${id}::text))
        UNION ALL SELECT 'action', id, name FROM automation_actions
          WHERE organization_id = ${orgId} AND config->>'circuitId' = ${id}
        UNION ALL SELECT 'circuit', id, name FROM circuits
          WHERE organization_id = ${orgId} AND id <> ${id}
            AND ${circuitNames("circuitId", sql`${id}::uuid`)}
        ORDER BY 1, 3`),
    ).map((row) => ({
      kind: row.kind as CircuitUse["kind"],
      id: String(row.id),
      name: String(row.name),
    }));
  }

  list(ctx: OrgContext): Promise<ListedCircuit[]> {
    return this.managed(ctx, async (tx) => {
      const rows = rowsOf(
        await tx.execute(sql`SELECT c.*, r.created_at AS last_at, r.status AS last_status,
            (SELECT count(*) FROM circuit_runs o WHERE o.organization_id = c.organization_id
              AND o.circuit_id = c.id AND o.status = 'running') AS running
          FROM circuits c LEFT JOIN LATERAL (
            SELECT created_at, status FROM circuit_runs
            WHERE organization_id = c.organization_id AND circuit_id = c.id
            ORDER BY created_at DESC LIMIT 1) r ON true
          WHERE c.organization_id = ${ctx.orgId} ORDER BY lower(c.name), c.id`),
      );
      const listed: ListedCircuit[] = [];
      for (const row of rows)
        listed.push({
          ...circuitRow(row),
          uses: await this.usesOf(tx, ctx.orgId, String(row.id)),
          running: Number(row.running),
          lastRun: row.last_at
            ? { at: iso(row.last_at), status: row.last_status as CircuitRunStatus }
            : null,
        });
      return listed;
    });
  }

  get(ctx: OrgContext, id: string): Promise<Circuit> {
    return this.managed(ctx, (tx) => this.row(tx, ctx, id));
  }

  /** Circuits something else can start, by name. */
  choices(ctx: OrgContext): Promise<{ id: string; name: string }[]> {
    return this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT id, name FROM circuits WHERE organization_id = ${ctx.orgId}
          AND published IS NOT NULL ORDER BY lower(name), id`),
      ).map((row) => ({ id: String(row.id), name: String(row.name) })),
    );
  }

  /** A new circuit with one state that hands its data on; `state` is what that one is called. */
  create(ctx: OrgContext, input: unknown, state = "State 1"): Promise<Circuit> {
    const head = parse(circuitHeadSchema, input);
    return this.managed(ctx, async (tx) => {
      const [row] = rowsOf(
        await tx.execute(sql`INSERT INTO circuits
            (organization_id, name, description, draft, created_by, updated_by)
          VALUES (${ctx.orgId}, ${head.name}, ${head.description},
            ${JSON.stringify(emptyCircuit(state))}::jsonb, ${ctx.userId}, ${ctx.userId})
          RETURNING *`),
      );
      return circuitRow(row as Row);
    });
  }

  private async check(ctx: OrgContext, definition: CircuitDefinition, own: string) {
    const modules = new Set<string>();
    for (const name of new Set(
      definition.states.flatMap((state) => (state.kind === "record" ? [state.module] : [])),
    ))
      if (
        isAutomationModule(name) &&
        // Everybody who manages automation reads the data of a run (ADR 0046).
        !(await getAccessSnapshot(ctx)).teamModules?.has(name) &&
        (await this.options.moduleExists(ctx, name))
      )
        modules.add(name);
    const admin = await isFunctionAdmin(ctx);
    return (tx: Transaction) =>
      this.problems(tx, ctx, definition, own, (name) => modules.has(name), admin);
  }
  private async problems(
    tx: Transaction,
    ctx: OrgContext,
    definition: CircuitDefinition,
    own: string,
    moduleExists: (name: string) => boolean,
    admin: boolean,
  ) {
    // The rows stay locked until the circuit is stored, so a deletion waits and then finds it.
    const functions = new Map(
      rowsOf(
        await tx.execute(sql`SELECT id, category, arguments FROM functions
          WHERE organization_id = ${ctx.orgId} ORDER BY id FOR KEY SHARE`),
      ).flatMap((row) =>
        circuitFunction(row.category)
          ? [[String(row.id), row.arguments as FunctionArgument[]] as const]
          : [],
      ),
    );
    const circuits = new Set(
      rowsOf(
        await tx.execute(sql`SELECT id FROM circuits WHERE organization_id = ${ctx.orgId}
          AND published IS NOT NULL AND id <> ${own} ORDER BY id FOR KEY SHARE`),
      ).map((row) => String(row.id)),
    );
    finish(
      circuitProblems(definition, {
        functionOf: (id) => functions.get(id),
        circuitExists: (id) => circuits.has(id),
        moduleExists,
        admin,
      }),
    );
  }

  /** Stores what is being edited; what runs stays as it was published. */
  async saveDraft(
    ctx: OrgContext,
    id: string,
    revision: number,
    input: { head: unknown; definition: unknown },
  ): Promise<Circuit> {
    const head = parse(circuitHeadSchema, input.head);
    const definition = parse(circuitDefinitionSchema, input.definition);
    return this.managed(ctx, async (tx) => {
      await this.row(tx, ctx, id, revision);
      return this.change(
        tx,
        ctx,
        id,
        sql`name = ${head.name}, description = ${head.description},
          draft = ${JSON.stringify(definition)}::jsonb`,
      );
    });
  }

  /** Puts a version to work and switches it on; from then on it runs in the name of `ctx`. */
  async publish(
    ctx: OrgContext,
    id: string,
    revision: number,
    input: { head: unknown; definition: unknown },
  ): Promise<Circuit> {
    const head = parse(circuitHeadSchema, input.head);
    const definition = parse(circuitDefinitionSchema, input.definition);
    await this.get(ctx, id);
    const check = await this.check(ctx, definition, id);
    return this.managed(ctx, async (tx) => {
      await this.row(tx, ctx, id, revision);
      await check(tx);
      return this.change(
        tx,
        ctx,
        id,
        sql`name = ${head.name}, description = ${head.description},
          published = ${JSON.stringify(definition)}::jsonb, draft = NULL, active = true,
          version = version + 1, published_at = now(), owner_id = ${ctx.userId}`,
      );
    });
  }

  private async change(tx: Transaction, ctx: OrgContext, id: string, values: SQL) {
    const [row] = rowsOf(
      await tx.execute(sql`UPDATE circuits SET ${values}, revision = revision + 1,
          updated_by = ${ctx.userId}, updated_at = now()
        WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING *`),
    );
    return circuitRow(row as Row);
  }

  /** Goes back to what was published. */
  discardDraft(ctx: OrgContext, id: string, revision: number): Promise<Circuit> {
    return this.managed(ctx, async (tx) => {
      if (!(await this.row(tx, ctx, id, revision)).published) throw stale();
      return this.change(tx, ctx, id, sql`draft = NULL`);
    });
  }

  /** Off, nothing new starts; what is running goes on until somebody stops it. */
  setActive(ctx: OrgContext, id: string, active: boolean): Promise<Circuit> {
    return this.managed(ctx, async (tx) => {
      if (active && !(await this.row(tx, ctx, id)).published)
        throw new ConflictError(
          errorText("circuitUnpublished", "Publish the circuit before you switch it on."),
        );
      return this.change(tx, ctx, id, sql`active = ${active}`);
    });
  }

  /** Stops its runs and deletes it with its history, unless something still starts it. */
  remove(ctx: OrgContext, id: string): Promise<Circuit> {
    return this.managed(ctx, async (tx) => {
      const circuit = await this.row(tx, ctx, id);
      const uses = await this.usesOf(tx, ctx.orgId, id);
      if (uses.length) {
        const names = uses.map(({ name }) => name).join(", ");
        throw new ConflictError(
          errorText(
            "circuitInUse",
            `This circuit is started by: ${names}. Remove it there first.`,
            {
              names,
            },
          ),
        );
      }
      for (const row of rowsOf(
        await tx.execute(sql`SELECT id FROM circuit_runs WHERE organization_id = ${ctx.orgId}
          AND circuit_id = ${id} AND status = 'running' ORDER BY id`),
      ))
        await this.engine.stop(tx, ctx.orgId, String(row.id), ctx.userId);
      await tx.execute(
        sql`DELETE FROM circuits WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
      );
      return circuit;
    });
  }

  // Runs ----------------------------------------------------------------------------------------

  private async begin(tx: Transaction, ctx: OrgContext, run: NewRun): Promise<string> {
    if (dataSize(run.input) > CIRCUIT_LIMITS.data)
      throw new ValidationError({ input: ["too_large"] });
    if (!(await this.engine.room(tx, ctx.orgId))) throw full();
    try {
      return String(await this.engine.start(tx, ctx.orgId, run));
    } catch (error) {
      if (error instanceof UnusableValueError) throw new ValidationError({ input: ["invalid"] });
      throw error;
    }
  }

  /**
   * Runs the circuit as it stands in the editor, with the rights of the person who asks. What its
   * functions write is written: there is no trial copy of the records.
   */
  async test(
    ctx: OrgContext,
    id: string,
    input: { definition: unknown; input: unknown; name: string },
  ): Promise<{ circuit: Circuit; runId: string }> {
    const definition = parse(circuitDefinitionSchema, input.definition);
    const circuit = await this.get(ctx, id);
    const check = await this.check(ctx, definition, id);
    return this.managed(ctx, async (tx) => {
      await check(tx);
      const runId = await this.begin(tx, ctx, {
        circuitId: id,
        definition,
        version: null,
        source: "test",
        userId: ctx.userId,
        input: input.input,
        name: input.name.trim().slice(0, CIRCUIT_LIMITS.name),
      });
      return { circuit, runId };
    });
  }

  /** Starts it again from the beginning, as it is published now, in the name of `ctx`. */
  async rerun(ctx: OrgContext, runId: string): Promise<{ circuit: Circuit; runId: string }> {
    const run = await this.run(ctx, runId);
    if (!run.readable) throw new ForbiddenError();
    const circuit = await this.get(ctx, run.circuitId);
    const definition = run.version === null ? run.definition : circuit.published;
    if (!definition) throw stale();
    const check = await this.check(ctx, definition, circuit.id);
    return this.managed(ctx, async (tx) => {
      await check(tx);
      const [row] = rowsOf(
        await tx.execute(sql`SELECT input FROM circuit_runs
          WHERE organization_id = ${ctx.orgId} AND id = ${runId}`),
      );
      const id = await this.begin(tx, ctx, {
        circuitId: circuit.id,
        definition,
        version: run.version === null ? null : circuit.version,
        source: run.version === null ? "test" : "manual",
        userId: ctx.userId,
        input: row?.input ?? null,
        name: run.name,
      });
      return { circuit, runId: id };
    });
  }

  runs(ctx: OrgContext, filter: RunFilter = {}, limit = 100): Promise<CircuitRunSummary[]> {
    const { circuitId, status } = filter;
    if (circuitId !== undefined && !isUuid(circuitId)) return Promise.resolve([]);
    return this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`${SELECT_RUNS} WHERE r.organization_id = ${ctx.orgId}
          ${circuitId ? sql`AND r.circuit_id = ${circuitId}` : sql``}
          ${status ? sql`AND r.status = ${status}` : sql``}
          ORDER BY r.created_at DESC, r.id DESC LIMIT ${Math.min(Math.max(limit, 1), 200)}`),
      ).map(summaryRow),
    );
  }

  private async runRow(tx: Transaction, ctx: OrgContext, id: string): Promise<Row> {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(
            sql`${SELECT_RUNS} WHERE r.organization_id = ${ctx.orgId} AND r.id = ${id}`,
          ),
        )
      : [];
    if (!row) throw runMissing();
    return row;
  }

  /** Administrators see every run's data, others only what ran with their own rights. */
  private async readable(ctx: OrgContext, row: Row): Promise<boolean> {
    return row.user_id === ctx.userId || (await isFunctionAdmin(ctx));
  }

  run(ctx: OrgContext, id: string): Promise<CircuitRun> {
    return this.managed(ctx, async (tx) => {
      const row = await this.runRow(tx, ctx, id);
      const readable = await this.readable(ctx, row);
      const steps = rowsOf(
        await tx.execute(sql`SELECT s.*, p.number AS within, f.id AS function_run_id,
            c.id AS child_run_id
          FROM circuit_steps s
          LEFT JOIN circuit_steps p ON p.organization_id = s.organization_id AND p.id = s.parent_id
          LEFT JOIN function_runs f
            ON f.organization_id = s.organization_id AND f.circuit_step_id = s.id
          LEFT JOIN circuit_runs c ON c.organization_id = s.organization_id AND c.parent_step_id = s.id
          WHERE s.organization_id = ${ctx.orgId} AND s.run_id = ${id} ORDER BY s.number`),
      );
      const shown = (value: unknown) =>
        readable && value !== null && value !== undefined
          ? secretMask({ data: value }).arguments().data
          : null;
      return {
        ...summaryRow(row),
        definition: row.definition as CircuitDefinition,
        message: readable && row.message !== null ? String(row.message) : null,
        input: shown(row.input),
        output: shown(row.output),
        readable,
        log: steps.map(
          (step): CircuitStep => ({
            id: String(step.id),
            number: Number(step.number),
            within: step.within === null ? null : Number(step.within),
            item: step.item === null ? null : Number(step.item),
            stateId: String(step.state_id),
            attempt: Number(step.attempt),
            status: step.status as StepStatus,
            settled: step.settled === true,
            nextState: step.next_state ? String(step.next_state) : null,
            reason: (step.reason as CircuitFailure | null) ?? null,
            message: readable && step.message !== null ? String(step.message) : null,
            input: shown(step.input),
            output: shown(step.output),
            dueAt: isoOrNull(step.due_at),
            createdAt: iso(step.created_at),
            finishedAt: isoOrNull(step.finished_at),
            functionRunId: step.function_run_id ? String(step.function_run_id) : null,
            childRunId: step.child_run_id ? String(step.child_run_id) : null,
          }),
        ),
      };
    });
  }

  /** Stops a run with everything it started; whoever manages automation may do so. */
  stop(ctx: OrgContext, id: string): Promise<CircuitRunSummary> {
    return this.managed(ctx, async (tx) => {
      await this.outer(tx, ctx, id);
      if (!(await this.engine.stop(tx, ctx.orgId, id, ctx.userId)))
        throw new ConflictError(errorText("circuitRunOver", "This run is over already."));
      return summaryRow(await this.runRow(tx, ctx, id));
    });
  }

  /** Goes on where it failed or was stopped, with the rights it had. */
  retry(ctx: OrgContext, id: string): Promise<CircuitRunSummary> {
    return this.managed(ctx, async (tx) => {
      if (!(await this.readable(ctx, await this.outer(tx, ctx, id)))) throw new ForbiddenError();
      if (!(await this.engine.room(tx, ctx.orgId))) throw full();
      if (!(await this.engine.retry(tx, ctx.orgId, id)))
        throw new ConflictError(
          errorText("circuitRunGoes", "Only a run that failed or was stopped can go on."),
        );
      return summaryRow(await this.runRow(tx, ctx, id));
    });
  }

  /** A run another one waits for is stopped and continued with that one. */
  private async outer(tx: Transaction, ctx: OrgContext, id: string): Promise<Row> {
    const row = await this.runRow(tx, ctx, id);
    if (row.parent_step_id)
      throw new ConflictError(
        errorText("circuitRunInner", "Another run waits for this one. Open that run instead."),
      );
    return row;
  }
}

/** Starts circuits for the rules (ADR 0013). */
export interface CircuitStarter {
  /** Null when it is gone or switched off. */
  find(
    tx: Transaction,
    orgId: string,
    id: string,
  ): Promise<(Pick<NewRun, "definition" | "version" | "userId"> & { name: string }) | null>;
  room: CircuitEngine["room"];
  start: CircuitEngine["start"];
}
/** The published circuit as a rule starts it: in the name of whoever published it. */
export const findCircuit: CircuitStarter["find"] = async (tx, orgId, id) => {
  const [row] = isUuid(id)
    ? rowsOf(
        await tx.execute(sql`SELECT name, published, version, owner_id FROM circuits
          WHERE organization_id = ${orgId} AND id = ${id} AND active`),
      )
    : [];
  return row
    ? {
        name: String(row.name),
        definition: row.published as CircuitDefinition,
        version: Number(row.version),
        userId: String(row.owner_id),
      }
    : null;
};
