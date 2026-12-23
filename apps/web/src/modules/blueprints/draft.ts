import {
  type BlueprintDefinition,
  type BlueprintTransition,
  type DuringItem,
  startsFrom,
} from "@crm/core/blueprints/model";
import {
  type ActionDraft,
  type ConditionDraft,
  conditionCriteria,
  conditionDraft,
  newKey,
} from "@/modules/automation-rules/draft";

type FieldItem = Extract<DuringItem, { kind: "field" }>;

/** An entry of a transition's form; its value check is edited as condition rows. */
export type DuringDraft =
  | Exclude<DuringItem, { kind: "field" }>
  | (Omit<FieldItem, "validation"> & {
      validation: { criteria: ConditionDraft; message: string } | null;
    });

export interface TransitionDraft extends Omit<BlueprintTransition, "before" | "during" | "after"> {
  owners: BlueprintTransition["before"]["owners"];
  criteria: ConditionDraft;
  during: readonly DuringDraft[];
  after: readonly ActionDraft[];
}

export interface ProcessDraft extends Pick<BlueprintDefinition, "continuous" | "states"> {
  criteria: ConditionDraft;
  transitions: readonly TransitionDraft[];
}

export const processDraft = (definition: BlueprintDefinition): ProcessDraft => ({
  criteria: conditionDraft(definition.criteria),
  continuous: definition.continuous,
  states: definition.states,
  transitions: definition.transitions.map(({ before, during, after, ...transition }) => ({
    ...transition,
    owners: before.owners,
    criteria: conditionDraft(before.criteria),
    during: during.map((item) =>
      item.kind === "field"
        ? {
            ...item,
            validation: item.validation && {
              criteria: conditionDraft(item.validation.criteria),
              message: item.validation.message,
            },
          }
        : item,
    ),
    after: after.map((action) => ({ key: newKey(), action })),
  })),
});

export const processDefinition = (draft: ProcessDraft): BlueprintDefinition =>
  ({
    criteria: conditionCriteria(draft.criteria),
    continuous: draft.continuous,
    states: [...draft.states],
    transitions: draft.transitions.map(({ owners, criteria, during, after, ...transition }) => ({
      ...transition,
      before: { owners, criteria: conditionCriteria(criteria) },
      during: during.map((item) => {
        if (item.kind !== "field") return item;
        const rows = item.validation && conditionCriteria(item.validation.criteria);
        return {
          ...item,
          validation: rows && { criteria: rows, message: item.validation?.message ?? "" },
        };
      }),
      after: after.map(({ action }) => action),
    })),
  }) as BlueprintDefinition;

export const NODE = { width: 160, stateHeight: 44, transitionHeight: 40 } as const;
export const GRID = 10;
const LIMIT = 4000;
/** Apart enough for a transition halfway between two states. */
const COLUMN = 360;
const ROW = 160;
const ROWS = 4;

/** Keeps a node on the canvas and on its dots. */
export const snap = (value: number) =>
  Math.min(LIMIT, Math.max(0, Math.round(value / GRID) * GRID));

type Point = { x: number; y: number };

/** The first place, column by column, where a new state covers no other node. */
function freePlace(draft: ProcessDraft): Point {
  const nodes: readonly Point[] = [...draft.states, ...draft.transitions];
  for (let index = 0; ; index++) {
    const at = { x: 40 + Math.floor(index / ROWS) * COLUMN, y: 20 + (index % ROWS) * ROW };
    const covered = nodes.some(
      ({ x, y }) => Math.abs(x - at.x) < NODE.width && Math.abs(y - at.y) < NODE.stateHeight,
    );
    if (!covered) return at;
  }
}

export function addState(draft: ProcessDraft, value: string, at?: Point): ProcessDraft {
  if (draft.states.some((state) => state.value === value)) return draft;
  const place = at ? { x: snap(at.x), y: snap(at.y) } : freePlace(draft);
  return { ...draft, states: [...draft.states, { value, ...place }] };
}

/** Takes a state off the canvas, with the transitions that have no other start or end. */
export function removeState(draft: ProcessDraft, value: string): ProcessDraft {
  return {
    ...draft,
    states: draft.states.filter((state) => state.value !== value),
    transitions: draft.transitions.flatMap((transition) => {
      const from = transition.from.filter((state) => state !== value);
      const keeps = transition.to !== value && (transition.fromAll || from.length > 0);
      return keeps ? [{ ...transition, from }] : [];
    }),
  };
}

export function addTransition(
  draft: ProcessDraft,
  from: string,
  to: string,
  name: string,
): { draft: ProcessDraft; id: string } {
  const start = draft.states.find(({ value }) => value === from);
  const end = draft.states.find(({ value }) => value === to);
  if (!start || !end) throw new Error("A transition connects states of the canvas.");
  const id = newKey();
  // Beside its state when it leads back to it, else halfway; parallel ones do not cover each other.
  const place =
    from === to
      ? { x: start.x + NODE.width + 40, y: start.y }
      : { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  while (
    draft.transitions.some(
      ({ x, y }) =>
        Math.abs(x - place.x) < NODE.width && Math.abs(y - place.y) < NODE.transitionHeight,
    )
  )
    place.y += NODE.transitionHeight + GRID;
  const transition: TransitionDraft = {
    id,
    name,
    color: "blue",
    description: "",
    common: false,
    fromAll: false,
    from: [from],
    to,
    x: snap(place.x),
    y: snap(place.y),
    owners: [{ kind: "record_owner" }],
    criteria: { all: true, rows: [], pattern: "" },
    during: [],
    after: [],
  };
  return { draft: { ...draft, transitions: [...draft.transitions, transition] }, id };
}

export interface Edge {
  key: string;
  transitionId: string;
  dashed: boolean;
  arrow: boolean;
  start: Point;
  end: Point;
}

const middle = ({ x, y }: Point, height: number): Point => ({
  x: x + NODE.width / 2,
  y: y + height / 2,
});

/** Where the line from a node's middle towards another point leaves the node. */
function border(from: Point, height: number, towards: Point): Point {
  const dx = towards.x - from.x;
  const dy = towards.y - from.y;
  if (!dx && !dy) return from;
  const scale = Math.min(
    dx ? NODE.width / 2 / Math.abs(dx) : Number.POSITIVE_INFINITY,
    dy ? height / 2 / Math.abs(dy) : Number.POSITIVE_INFINITY,
  );
  return { x: from.x + dx * scale, y: from.y + dy * scale };
}

/** The lines of the canvas. "All states" is only named on the transition, not drawn. */
export function edgesOf({ states, transitions }: ProcessDraft): Edge[] {
  return transitions.flatMap((transition) => {
    const center = middle(transition, NODE.transitionHeight);
    const line = (key: string, state: Point, leads: boolean): Edge => {
      const other = middle(state, NODE.stateHeight);
      const near = border(center, NODE.transitionHeight, other);
      const far = border(other, NODE.stateHeight, center);
      return {
        key: `${transition.id}:${key}`,
        transitionId: transition.id,
        dashed: transition.common,
        arrow: leads,
        start: leads ? near : far,
        end: leads ? far : near,
      };
    };
    const target = states.find(({ value }) => value === transition.to);
    return [
      ...(transition.fromAll
        ? []
        : states
            .filter(({ value }) => transition.from.includes(value))
            .map((state) => line(`from:${state.value}`, state, false))),
      ...(target ? [line("to", target, true)] : []),
    ];
  });
}

export const canvasSize = ({ states, transitions }: ProcessDraft) => {
  const nodes: readonly Point[] = [...states, ...transitions];
  return {
    width: Math.max(900, ...nodes.map(({ x }) => x + NODE.width + 80)),
    height: Math.max(640, ...nodes.map(({ y }) => y + 140)),
  };
};

/** Transitions that start from a state, for the state's panel. */
export const leavingState = (draft: ProcessDraft, value: string) =>
  draft.transitions.filter((transition) => startsFrom(transition, value));
