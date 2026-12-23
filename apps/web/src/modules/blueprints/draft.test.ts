import { definitionSchema, emptyDefinition } from "@crm/core/blueprints/model";
import { expect, it } from "vitest";
import {
  addState,
  addTransition,
  edgesOf,
  type ProcessDraft,
  processDefinition,
  processDraft,
  removeState,
} from "./draft";

const start = (...values: string[]): ProcessDraft =>
  values.reduce((draft, value) => addState(draft, value), processDraft(emptyDefinition()));

it("keeps everything it does not edit when a process goes through the editor", () => {
  const { draft } = addTransition(start("New", "Contacted"), "New", "Contacted", "Call");
  const definition = processDefinition(draft);
  definition.transitions[0]?.during.push(
    {
      kind: "field",
      id: "city",
      field: "City",
      required: true,
      validation: {
        criteria: { rows: [{ field: "City", comparator: "equal", value: "Bursa" }], pattern: "1" },
        message: "Only Bursa.",
      },
    },
    { kind: "note", id: "note", required: false },
  );
  definition.transitions[0]?.after.push({ kind: "add_tags", tags: ["Called"] });
  expect(definitionSchema.parse(definition)).toEqual(definition);
  expect(processDefinition(processDraft(definition))).toEqual(definition);
});

it("places new states and parallel transitions beside each other", () => {
  let draft = start("New", "Contacted", "Lost", "Junk");
  expect(new Set(draft.states.map(({ x, y }) => `${x}:${y}`)).size).toBe(4);
  expect(addState(draft, "New")).toBe(draft);
  draft = addTransition(draft, "New", "Contacted", "Call").draft;
  draft = addTransition(draft, "New", "Contacted", "Write").draft;
  draft = addTransition(draft, "New", "New", "Again").draft;
  expect(new Set(draft.transitions.map(({ x, y }) => `${x}:${y}`)).size).toBe(3);
});

it("removes a state with the transitions that lose their start or end", () => {
  let draft = start("New", "Contacted", "Lost");
  draft = addTransition(draft, "New", "Contacted", "Call").draft;
  draft = addTransition(draft, "Contacted", "Lost", "Give up").draft;
  const shared = draft.transitions[1];
  if (!shared) throw new Error("missing");
  draft = {
    ...draft,
    transitions: [
      ...draft.transitions,
      { ...shared, id: "both", common: true, from: ["New", "Contacted"] },
    ],
  };
  const left = removeState(draft, "Contacted");
  expect(left.states.map(({ value }) => value)).toEqual(["New", "Lost"]);
  expect(left.transitions.map(({ id, from }) => [id, from])).toEqual([["both", ["New"]]]);
});

it("draws a line from every start and an arrow to the end", () => {
  const { draft } = addTransition(start("New", "Contacted"), "New", "Contacted", "Call");
  expect(edgesOf(draft).map(({ arrow }) => arrow)).toEqual([false, true]);
  const all = draft.transitions.map((item) => ({ ...item, common: true, fromAll: true }));
  expect(edgesOf({ ...draft, transitions: all })).toHaveLength(1);
});
