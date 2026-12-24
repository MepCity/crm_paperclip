import { useReducer, useRef } from "react";

const STEPS_MAX = 200;
/** Changes of the same thing within this time are one step back. */
const TOGETHER_MS = 900;

interface History<Value> {
  value: Value;
  past: readonly Value[];
  future: readonly Value[];
  last: { what: string; at: number } | null;
  /** Counts steps back and forth: what keeps a text of its own has to read it again. */
  jumps: number;
}
type Step<Value> =
  | { change: (value: Value) => Value; what?: string | undefined; at: number }
  | "undo"
  | "redo";

export function stepHistory<Value>(state: History<Value>, step: Step<Value>): History<Value> {
  const { value, past, future, jumps } = state;
  if (step === "undo") {
    const before = past.at(-1);
    if (before === undefined) return state;
    return {
      value: before,
      past: past.slice(0, -1),
      future: [value, ...future],
      last: null,
      jumps: jumps + 1,
    };
  }
  if (step === "redo") {
    const [next, ...rest] = future;
    if (next === undefined) return state;
    return { value: next, past: [...past, value], future: rest, last: null, jumps: jumps + 1 };
  }
  const next = step.change(value);
  if (next === value) return state;
  const goesOn =
    step.what !== undefined &&
    state.last?.what === step.what &&
    step.at - state.last.at < TOGETHER_MS;
  return {
    value: next,
    past: goesOn ? past : [...past, value].slice(-STEPS_MAX),
    future: [],
    last: step.what === undefined ? null : { what: step.what, at: step.at },
    jumps,
  };
}

export const startHistory = <Value>(value: Value): History<Value> => ({
  value,
  past: [],
  future: [],
  last: null,
  jumps: 0,
});

/** A value with its steps back and forth. `what` joins quick changes of the same thing. */
export function useHistory<Value>(initial: () => Value) {
  const [state, dispatch] = useReducer(
    (current: History<Value>, step: Step<Value>) => stepHistory(current, step),
    undefined,
    () => startHistory(initial()),
  );
  const start = useRef(state.value);
  return {
    value: state.value,
    jumps: state.jumps,
    changed: state.value !== start.current,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    change: (change: (value: Value) => Value, what?: string) =>
      dispatch({ change, what, at: Date.now() }),
    undo: () => dispatch("undo"),
    redo: () => dispatch("redo"),
  };
}
