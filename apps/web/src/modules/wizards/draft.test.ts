import {
  newButton,
  newScreen,
  newSection,
  screenFields,
  type WizardDefinition,
  type WizardScreen,
  wizardPath,
} from "@crm/core/wizards/model";
import { describe, expect, it } from "vitest";
import {
  addScreen,
  connect,
  inkOn,
  knownFields,
  moveItem,
  placeOf,
  removeItem,
  removeScreen,
  screenAt,
  stepOf,
} from "./draft";

const texts = { screen: "Screen", section: "Section" };
const empty: WizardDefinition = { home: "", screens: [] };
const two = () => {
  const first = addScreen(empty, { x: 13, y: 0 }, texts, ["Last_Name"]);
  const second = addScreen(first.definition, { x: 300, y: 0 }, texts, ["Last_Name"]);
  return { definition: second.definition, first: first.id, second: second.id };
};

describe("wizard draft", () => {
  it("asks the mandatory fields on the first screen, which starts the wizard", () => {
    const { definition, first } = two();
    expect(definition.home).toBe(first);
    expect(definition.screens.map(screenFields)).toEqual([["Last_Name"], []]);
    expect(definition.screens[0]?.x).toBe(20);
    expect(screenAt(definition, { x: 30, y: 10 })?.id).toBe(first);
  });
  it("keeps one linking button per screen and drops it with its target", () => {
    const { definition, first, second } = two();
    let next = connect(definition, first, second, "Next");
    next = connect(next, first, second, "Again");
    expect(next.screens[0]?.buttons.map(({ name, link }) => [name, link])).toEqual([
      ["Next", second],
    ]);
    expect(wizardPath(next)).toHaveLength(2);
    expect(connect(next, first, first, "x")).toBe(next);
    expect(removeScreen(next, second).screens[0]?.buttons).toEqual([]);
    expect(removeScreen(next, first).home).toBe(second);
    expect(connect(next, first, null, "").screens[0]?.buttons).toEqual([]);
  });
  it("moves an item inside its section and into the next one", () => {
    let screen: WizardScreen = newScreen("S", { x: 0, y: 0 }, [
      newSection("A", ["a", "b"]),
      newSection("B", ["c"]),
    ]);
    const id = screen.sections[0]?.items[0]?.id ?? "";
    const order = () =>
      screen.sections.map(({ items }) => items.map((i) => "field" in i && i.field));
    const step = (by: -1 | 1) => {
      const to = stepOf(screen, id, by);
      if (to) screen = moveItem(screen, id, to);
      return to;
    };
    step(1);
    expect(order()).toEqual([["b", "a"], ["c"]]);
    step(1);
    expect(order()).toEqual([["b"], ["a", "c"]]);
    step(1);
    expect(order()).toEqual([["b"], ["c", "a"]]);
    expect(step(1)).toBeUndefined();
    step(-1);
    step(-1);
    expect(order()).toEqual([["b", "a"], ["c"]]);
    expect(placeOf(screen, id)).toEqual({ section: 0, index: 1 });
  });
  it("takes a removed field out of the rules", () => {
    const screen = newScreen("S", { x: 0, y: 0 }, [newSection("A", ["a", "b"])]);
    screen.rules.push({
      id: "r",
      on: "create",
      criteria: { rows: [], pattern: "" },
      showFields: ["a", "b"],
      showSections: [],
      showTexts: [],
      requireFields: ["a"],
      setValues: [{ field: "a", value: "x" }],
      lockFields: [],
      lockExcept: [],
    });
    const left = removeItem(screen, screen.sections[0]?.items[0]?.id ?? "");
    expect(left.rules[0]).toMatchObject({ showFields: ["b"], requireFields: [], setValues: [] });
  });
  it("knows only what was asked by then", () => {
    const { definition, first, second } = two();
    const linked = connect(definition, first, second, "Next");
    const [one, other] = linked.screens as [WizardScreen, WizardScreen];
    other.buttons.push(newButton("Save", { save: true }));
    other.sections[0]?.items.push({ kind: "field", id: "c", field: "City" });
    const companions = { City: ["Zip"] };
    expect([...knownFields(linked, one, companions)]).toEqual(["Last_Name"]);
    expect([...knownFields(linked, other, companions)]).toEqual(["Last_Name", "City", "Zip"]);
  });
  it("writes in black on a light button and in white on a dark one", () => {
    expect(inkOn("#ffffff")).toBe("#1b2333");
    expect(inkOn("#2c66dd")).toBe("#ffffff");
  });
});
