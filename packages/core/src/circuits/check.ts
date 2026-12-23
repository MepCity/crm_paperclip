import { type FunctionArgument, fitsArgument } from "../functions/model";
import { type CircuitDefinition, type CircuitState, linesOf } from "./model";

export interface CircuitChecks {
  /** The function's arguments; undefined when it is gone or not meant for circuits. */
  functionOf: (id: string) => readonly FunctionArgument[] | undefined;
  /** Whether another circuit can be started: published and there. */
  circuitExists: (id: string) => boolean;
  moduleExists: (name: string) => boolean;
  /** Only administrators have functions run in their name. */
  admin: boolean;
}

/** States reached from some, their own lines included. */
function reach(
  states: ReadonlyMap<string, CircuitState>,
  from: readonly (string | null)[],
  skip?: string,
): Set<string> {
  const seen = new Set<string>();
  const open = [...from];
  while (open.length) {
    const id = open.pop();
    const state = id && !seen.has(id) ? states.get(id) : undefined;
    if (!state) continue;
    seen.add(state.id);
    for (const line of linesOf(state))
      if (!(state.id === skip && (line.kind === "path" || line.kind === "item")))
        open.push(line.to);
  }
  return seen;
}

const crosses = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].some((id) => b.has(id));

/** What stands in the way of running a circuit, by the place it is at. */
export function circuitProblems(
  { start, states }: CircuitDefinition,
  { functionOf, circuitExists, moduleExists, admin }: CircuitChecks,
): Record<string, string[]> {
  const problems: Record<string, string[]> = {};
  const add = (at: string, code: string) => {
    problems[at] = [...new Set([...(problems[at] ?? []), code])];
  };
  const byId = new Map(states.map((state) => [state.id, state]));
  if (!start || !byId.has(start)) add("start", "start");
  const names = new Map<string, number>();
  for (const { name } of states) names.set(name, (names.get(name) ?? 0) + 1);

  for (const [index, state] of states.entries()) {
    const at = `states.${index}`;
    if ((names.get(state.name) ?? 0) > 1) add(at, "repeated_name");
    const lines = linesOf(state);
    if (lines.some(({ to }) => to !== null && !byId.has(to))) add(at, "target");
    switch (state.kind) {
      case "function": {
        const known = functionOf(state.functionId);
        if (!known) add(at, "function");
        else if (
          state.arguments.some(({ name, from }) => {
            const argument = known.find((candidate) => candidate.name === name);
            return !argument || (from.kind === "value" && !fitsArgument(argument.type, from.value));
          })
        )
          add(at, "function_arguments");
        if (!admin) add(at, "function_admin");
        break;
      }
      case "circuit":
        if (!circuitExists(state.circuitId)) add(at, "circuit");
        break;
      case "record":
        if (!moduleExists(state.module)) add(at, "module");
        break;
      case "branch":
        // Without a way on, data that no condition expects would end the run without a word.
        if (!state.otherwise) add(at, "otherwise");
        if (state.cases.some(({ to }) => !to)) add(at, "case_target");
        break;
      case "parallel":
      case "batch": {
        const starts = state.kind === "batch" ? [state.start] : state.paths.map((p) => p.start);
        if (starts.some((id) => !id)) {
          add(at, "path_start");
          break;
        }
        // A path ends by itself. A state that is also reached from outside, or from another path,
        // would run once for each of them.
        const inside = starts.map((id) => reach(byId, [id]));
        const outside = reach(byId, [start, "to" in state ? state.to : null], state.id);
        if (
          inside.some(
            (own, position) =>
              crosses(own, outside) ||
              inside.some((other, place) => place > position && crosses(own, other)),
          )
        )
          add(at, "path_shared");
        break;
      }
    }
  }
  return problems;
}
