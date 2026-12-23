import { emptyKiosk } from "@crm/core/kiosks/model";
import { expect, it } from "vitest";
import { addElement, connect, nextId, removeElement } from "./draft";

const texts = { name: (count: number) => `Part ${count}`, button: "Next", branch: "Branch" };

it("joins a new element to the open line of the selected one", () => {
  const screen = addElement(emptyKiosk(), "screen", texts, null);
  expect(screen.definition.start).toBe("screen1");
  const action = addElement(screen.definition, "action", texts, screen.id);
  const [first, second] = action.definition.elements;
  expect(first).toMatchObject({ name: "Part 1", buttons: [{ next: "action1" }] });
  expect(second).toMatchObject({ name: "Part 2" });
  expect(second?.x).toBeGreaterThan(first?.x ?? 0);
});

it("leads the first step of a loop back to the loop", () => {
  const loop = addElement(emptyKiosk(), "loop", texts, null);
  const { definition } = addElement(loop.definition, "action", texts, loop.id);
  expect(definition.elements).toMatchObject([
    { id: "loop1", body: "action1", next: null },
    { id: "action1", next: "loop1" },
  ]);
});

it("takes the lines to a removed element away and never uses an id twice at once", () => {
  let { definition } = addElement(emptyKiosk(), "screen", texts, null);
  definition = addElement(definition, "action", texts, "screen1").definition;
  definition = connect(definition, "action1", "next", "screen1");
  expect(nextId(definition, "action")).toBe("action2");
  const rest = removeElement(definition, "screen1");
  expect(rest).toMatchObject({ start: "action1", elements: [{ id: "action1", next: null }] });
});
