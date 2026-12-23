import { z } from "zod";
import { isPath, ROOT } from "./data";

export const CIRCUIT_LIMITS = {
  states: 100,
  name: 120,
  /** Paths of one parallel state and items of one batch. */
  paths: 10,
  items: 100,
  /** Items of a batch that run at the same time. */
  together: 10,
  /** Longest wait, as in the reference. */
  waitDays: 30,
  retries: 5,
  /** Steps a run makes before it is stopped as endless. */
  steps: 500,
  /** Circuits inside circuits. */
  depth: 5,
  /** Bytes a state may take or give as JSON. */
  data: 128 * 1024,
  /** Runs of an organization that are not over yet, and new ones in ten minutes. */
  open: 1_000,
  starts: 1_000,
  keepDays: 90,
} as const;

export const STATE_KINDS = [
  "function",
  "circuit",
  "record",
  "user",
  "organization",
  "pass",
  "branch",
  "parallel",
  "batch",
  "wait",
  "success",
  "failure",
] as const;
export type StateKind = (typeof STATE_KINDS)[number];

export const COMPARATORS = [
  "equal",
  "not_equal",
  "less_than",
  "less_equal",
  "greater_than",
  "greater_equal",
  "contains",
  "not_contains",
  "starts_with",
  "ends_with",
  "is_empty",
  "is_not_empty",
] as const;
export type Comparator = (typeof COMPARATORS)[number];

const id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const target = id.nullable();
const path = z.string().max(500).refine(isPath, "path");
/** A list index cannot be written to: only whole values and keys. */
const resultPath = path.refine((text) => !text.includes("["), "path").nullable();

const common = {
  id,
  name: z.string().trim().min(1, "required").max(80),
  x: z.number().finite().min(0).max(20_000),
  y: z.number().finite().min(0).max(20_000),
};
/** What a state takes of the data, where its result goes and what it hands on. */
const flow = {
  inputPath: path.default(ROOT),
  resultPath: resultPath.default(ROOT),
  outputPath: path.default(ROOT),
  to: target,
};
/** What happens when a state fails. */
export const troubleSchema = z.object({
  retries: z.number().int().min(0).max(CIRCUIT_LIMITS.retries),
  delaySeconds: z.number().int().min(1).max(86_400),
  fallback: target,
});
const trouble = {
  onFailure: troubleSchema.default({ retries: 0, delaySeconds: 10, fallback: null }),
};

const conditionSchema = z.object({
  path,
  comparator: z.enum(COMPARATORS),
  value: z.string().max(1000),
});

export const stateSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("function"),
    ...common,
    functionId: z.string().max(40),
    /** Arguments left out start with their defaults. */
    arguments: z
      .array(
        z.object({
          name: z.string().min(1).max(50),
          from: z.discriminatedUnion("kind", [
            z.object({ kind: z.literal("path"), path }),
            z.object({ kind: z.literal("value"), value: z.json() }),
          ]),
        }),
      )
      .max(20),
    ...flow,
    ...trouble,
  }),
  z.object({
    kind: z.literal("circuit"),
    ...common,
    circuitId: z.string().max(40),
    ...flow,
    ...trouble,
  }),
  z.object({
    kind: z.literal("record"),
    ...common,
    module: z.string().max(100),
    /** Where the record's id stands in the data. */
    recordPath: path,
    ...flow,
    ...trouble,
  }),
  z.object({
    kind: z.literal("user"),
    ...common,
    /** Where the person's id stands; null is the person the run belongs to. */
    userPath: path.nullable(),
    ...flow,
    ...trouble,
  }),
  z.object({ kind: z.literal("organization"), ...common, ...flow }),
  z.object({
    kind: z.literal("pass"),
    ...common,
    /** Put in at the result path; without it the data goes on as it came. */
    value: z.json().optional(),
    ...flow,
  }),
  z.object({
    kind: z.literal("branch"),
    ...common,
    cases: z
      .array(
        z.object({
          id,
          match: z.enum(["all", "any"]),
          conditions: z.array(conditionSchema).min(1).max(10),
          to: target,
        }),
      )
      .min(1)
      .max(10),
    otherwise: target,
  }),
  z.object({
    kind: z.literal("parallel"),
    ...common,
    paths: z
      .array(z.object({ id, start: target }))
      .min(2)
      .max(CIRCUIT_LIMITS.paths),
    ...flow,
    ...trouble,
  }),
  z.object({
    kind: z.literal("batch"),
    ...common,
    itemsPath: path,
    start: target,
    together: z.number().int().min(1).max(CIRCUIT_LIMITS.together),
    ...flow,
    ...trouble,
  }),
  z.object({
    kind: z.literal("wait"),
    ...common,
    until: z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("time"),
        amount: z.number().int().min(1).max(100_000),
        unit: z.enum(["seconds", "minutes", "hours", "days"]),
      }),
      /** A moment in the data, such as a date a function gave back. */
      z.object({ kind: z.literal("path"), path }),
    ]),
    to: target,
  }),
  z.object({ kind: z.literal("success"), ...common, outputPath: path.default(ROOT) }),
  z.object({
    kind: z.literal("failure"),
    ...common,
    error: z.string().trim().min(1, "required").max(100),
    message: z.string().trim().max(1000),
  }),
]);
export type CircuitState = z.infer<typeof stateSchema>;
export type StateOf<K extends StateKind> = Extract<CircuitState, { kind: K }>;
export type OnFailure = z.infer<typeof troubleSchema>;
export type CircuitCase = StateOf<"branch">["cases"][number];
export type CircuitArgument = StateOf<"function">["arguments"][number];

export const circuitHeadSchema = z.object({
  name: z.string().trim().min(1, "required").max(CIRCUIT_LIMITS.name),
  description: z.string().trim().max(1000),
});
export const circuitDefinitionSchema = z.object({
  start: target,
  states: z
    .array(stateSchema)
    .max(CIRCUIT_LIMITS.states)
    .refine((states) => new Set(states.map((state) => state.id)).size === states.length),
});
export type CircuitHead = z.infer<typeof circuitHeadSchema>;
export type CircuitDefinition = z.infer<typeof circuitDefinitionSchema>;

/** What a new circuit holds, as in the reference: one state that hands the data on. */
export const emptyCircuit = (name: string): CircuitDefinition => ({
  start: "s1",
  states: [
    {
      kind: "pass",
      id: "s1",
      name,
      x: 60,
      y: 60,
      inputPath: ROOT,
      resultPath: ROOT,
      outputPath: ROOT,
      to: null,
    },
  ],
});

/** A line that leaves a state. `next` is the ordinary one, the others carry the id of their part. */
export interface CircuitLine {
  id: string;
  kind: "next" | "case" | "otherwise" | "path" | "item" | "failure";
  to: string | null;
}
export function linesOf(state: CircuitState): CircuitLine[] {
  const lines: CircuitLine[] = [];
  if (state.kind === "branch")
    lines.push(
      ...state.cases.map((item): CircuitLine => ({ id: item.id, kind: "case", to: item.to })),
      { id: "otherwise", kind: "otherwise", to: state.otherwise },
    );
  if (state.kind === "parallel")
    lines.push(
      ...state.paths.map((item): CircuitLine => ({ id: item.id, kind: "path", to: item.start })),
    );
  if (state.kind === "batch") lines.push({ id: "item", kind: "item", to: state.start });
  if ("to" in state) lines.push({ id: "next", kind: "next", to: state.to });
  if ("onFailure" in state)
    lines.push({ id: "failure", kind: "failure", to: state.onFailure.fallback });
  return lines;
}

/** The state with one of its lines leading elsewhere. */
export function withLine(state: CircuitState, line: string, to: string | null): CircuitState {
  if (line === "failure" && "onFailure" in state)
    return { ...state, onFailure: { ...state.onFailure, fallback: to } };
  if (line === "next" && "to" in state) return { ...state, to };
  if (state.kind === "branch")
    return line === "otherwise"
      ? { ...state, otherwise: to }
      : {
          ...state,
          cases: state.cases.map((item) => (item.id === line ? { ...item, to } : item)),
        };
  if (state.kind === "parallel")
    return {
      ...state,
      paths: state.paths.map((item) => (item.id === line ? { ...item, start: to } : item)),
    };
  return state.kind === "batch" && line === "item" ? { ...state, start: to } : state;
}

export interface Circuit extends CircuitHead {
  id: string;
  active: boolean;
  draft: CircuitDefinition | null;
  published: CircuitDefinition | null;
  /** Zero until it is published. */
  version: number;
  ownerId: string | null;
  publishedAt: string | null;
  revision: number;
  updatedBy: string;
  updatedAt: string;
}
export type CircuitStatus = "draft" | "active" | "inactive";
export const circuitStatus = ({
  active,
  published,
}: Pick<Circuit, "active"> & { published: unknown }): CircuitStatus =>
  published ? (active ? "active" : "inactive") : "draft";

export interface CircuitUse {
  kind: "workflow" | "action" | "circuit";
  id: string;
  name: string;
}

export const RUN_STATUSES = ["running", "done", "failed", "stopped"] as const;
export type CircuitRunStatus = (typeof RUN_STATUSES)[number];
export const RUN_SOURCES = ["test", "manual", "automation", "circuit"] as const;
export type CircuitRunSource = (typeof RUN_SOURCES)[number];
/** Why a state or a run failed; the interface has a sentence for each. */
export const FAILURES = [
  /** A failure state was reached. */
  "failure_state",
  "function_failed",
  "function_gone",
  "arguments",
  "circuit_failed",
  "circuit_gone",
  "loop_limit",
  "too_many_runs",
  "record_unavailable",
  "user_gone",
  "no_access",
  "path_failed",
  "path_empty",
  "not_a_list",
  "too_many_items",
  "too_large",
  "wait_time",
  "step_limit",
  "interrupted",
] as const;
export type CircuitFailure = (typeof FAILURES)[number];

export interface CircuitRunSummary {
  id: string;
  circuitId: string;
  circuitName: string;
  version: number | null;
  name: string;
  source: CircuitRunSource;
  userId: string;
  status: CircuitRunStatus;
  reason: CircuitFailure | null;
  steps: number;
  /** The run whose state waits for this one. */
  parentRunId: string | null;
  stoppedBy: string | null;
  createdAt: string;
  finishedAt: string | null;
}
export type StepStatus = "ready" | "waiting" | "done" | "failed" | "stopped";
export interface CircuitStep {
  id: string;
  number: number;
  /** Number of the parallel or batch step it belongs to. */
  within: number | null;
  item: number | null;
  stateId: string;
  attempt: number;
  status: StepStatus;
  settled: boolean;
  nextState: string | null;
  reason: CircuitFailure | null;
  message: string | null;
  input: unknown;
  output: unknown;
  dueAt: string | null;
  createdAt: string;
  finishedAt: string | null;
  functionRunId: string | null;
  childRunId: string | null;
}
export interface CircuitRun extends CircuitRunSummary {
  definition: CircuitDefinition;
  message: string | null;
  input: unknown;
  output: unknown;
  /** False when the data belongs to somebody else's rights: then it is left out. */
  readable: boolean;
  log: CircuitStep[];
}
