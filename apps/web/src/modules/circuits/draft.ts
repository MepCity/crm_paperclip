import {
  type CircuitDefinition,
  type CircuitState,
  type CircuitUse,
  linesOf,
  type StateKind,
  withLine,
} from "@crm/core/circuits/model";
import { freePlace } from "@/components/flow/layout";

const FLOW = { inputPath: "$", resultPath: "$", outputPath: "$", to: null };
const FAILURE = { onFailure: { retries: 0, delaySeconds: 10, fallback: null } };

/** An id no state or part of one has yet. */
export function freeId(prefix: string, taken: readonly string[]): string {
  let number = 1;
  while (taken.includes(`${prefix}${number}`)) number++;
  return `${prefix}${number}`;
}

export function newState(
  kind: StateKind,
  { id, name, x, y }: Pick<CircuitState, "id" | "name" | "x" | "y">,
): CircuitState {
  const common = { id, name, x, y };
  switch (kind) {
    case "function":
      return { kind, ...common, functionId: "", arguments: [], ...FLOW, ...FAILURE };
    case "circuit":
      return { kind, ...common, circuitId: "", ...FLOW, ...FAILURE };
    case "record":
      return {
        kind,
        ...common,
        module: "",
        recordPath: "$.id",
        ...FLOW,
        resultPath: "$.record",
        ...FAILURE,
      };
    case "user":
      return { kind, ...common, userPath: null, ...FLOW, resultPath: "$.user", ...FAILURE };
    case "organization":
      return { kind, ...common, ...FLOW, resultPath: "$.organization" };
    case "pass":
      return { kind, ...common, ...FLOW };
    case "branch":
      return { kind, ...common, cases: [newCase([])], otherwise: null };
    case "parallel":
      return {
        kind,
        ...common,
        paths: [
          { id: "p1", start: null },
          { id: "p2", start: null },
        ],
        ...FLOW,
        ...FAILURE,
      };
    case "batch":
      return {
        kind,
        ...common,
        itemsPath: "$.items",
        start: null,
        together: 1,
        ...FLOW,
        ...FAILURE,
      };
    case "wait":
      return { kind, ...common, until: { kind: "time", amount: 1, unit: "hours" }, to: null };
    case "success":
      return { kind, ...common, outputPath: "$" };
    case "failure":
      return { kind, ...common, error: name, message: "" };
  }
}
export const newCondition = () => ({ path: "$", comparator: "equal" as const, value: "" });
export const newCase = (taken: readonly string[]) => ({
  id: freeId("c", taken),
  match: "all" as const,
  conditions: [newCondition()],
  to: null,
});

const boxes = ({ states }: CircuitDefinition) =>
  states.map((state) => ({ x: state.x, y: state.y, outlets: linesOf(state) }));

/** Adds a state after the selected one, and leads that one's first free line to it. */
export function addState(
  definition: CircuitDefinition,
  kind: StateKind,
  nameOf: (number: number) => string,
  after: string | null,
): { definition: CircuitDefinition; id: string } {
  const { states } = definition;
  const from = states.find((state) => state.id === after) ?? states.at(-1);
  let number = states.length + 1;
  while (states.some(({ name }) => name === nameOf(number))) number++;
  const id = freeId(
    "s",
    states.map((state) => state.id),
  );
  const state = newState(kind, {
    id,
    name: nameOf(number),
    ...freePlace(boxes(definition), from),
  });
  const free = from && linesOf(from).find(({ kind: line, to }) => line !== "failure" && !to);
  return {
    id,
    definition: {
      start: definition.start ?? id,
      states: [
        ...states.map((item) =>
          free && item.id === from?.id ? withLine(item, free.id, id) : item,
        ),
        state,
      ],
    },
  };
}

export const replaceState = (
  definition: CircuitDefinition,
  state: CircuitState,
): CircuitDefinition => ({
  ...definition,
  states: definition.states.map((item) => (item.id === state.id ? state : item)),
});

/** Takes a state out with the lines that led to it. */
export function removeState({ start, states }: CircuitDefinition, id: string): CircuitDefinition {
  const left = states
    .filter((state) => state.id !== id)
    .map((state) =>
      linesOf(state)
        .filter(({ to }) => to === id)
        .reduce((next, line) => withLine(next, line.id, null), state),
    );
  return { start: start === id ? (left[0]?.id ?? null) : start, states: left };
}

/** The address of whatever starts a circuit. */
export const pathOfUse = ({ kind, id }: CircuitUse): string =>
  kind === "workflow"
    ? `workflow-rules/${id}`
    : kind === "circuit"
      ? `circuits/${id}`
      : "actions/others";

/** Text as JSON; undefined when it cannot be read. */
export function readJson(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}
