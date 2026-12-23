import { build, field, row, stack } from "@crm/core/canvas/build";
import { type EditorDefinition, treeProblem } from "@crm/core/canvas/model";
import { describe, expect, it } from "vitest";
import { contrastProblems } from "./contrast-check";
import { type Box, findDrop } from "./drop";
import { EditorStore } from "./store";
import { clip, clipOf, insert, type Kind, move, remove, slotFor } from "./tree";

const PAGE = { gap: 8, maxWidth: null };
const DETAIL: Kind = { kind: "detail", listStyle: null };
const TABLE: Kind = { kind: "list", listStyle: "table" };
// p1 row [p2 Email, p3 Phone], p4 stack [p5 Company]
const design = (): EditorDefinition =>
  build(PAGE, [row([field("Email"), field("Phone")]), stack([field("Company")])]);
const rule = (targets: string[]) => ({
  id: "r1",
  name: "Rule",
  active: true,
  criteria: { groupOperator: "and" as const, group: [] },
  effect: { kind: "hide" as const },
  targets,
});

describe("moving parts", () => {
  it("moves within a container and into another one", () => {
    const first = move(design(), DETAIL, "p2", { parent: "p1", index: 2 });
    expect(first?.nodes.p1).toMatchObject({ children: ["p3", "p2"] });
    const second = move(design(), DETAIL, "p2", { parent: "p4", index: 1 });
    expect(second?.nodes.p1).toMatchObject({ children: ["p3"] });
    expect(second?.nodes.p4).toMatchObject({ children: ["p5", "p2"] });
  });
  it("refuses a place inside itself, a place that changes nothing and a wrong one", () => {
    expect(move(design(), DETAIL, "p1", { parent: "p1", index: 0 })).toBeNull();
    expect(move(design(), DETAIL, "p2", { parent: "p1", index: 1 })).toBeNull();
    const tabs = build(PAGE, [{ type: "tabs", children: [] }, field("Email")]);
    expect(move(tabs, DETAIL, "p2", { parent: "p1", index: 0 })).toBeNull();
  });
  it("takes a part out with what it holds and with its mentions in rules", () => {
    const left = remove({ ...design(), rules: [rule(["p2", "p5"])] }, "p1");
    expect(Object.keys(left.nodes).sort()).toEqual(["p4", "p5"]);
    expect(left.rules[0]).toMatchObject({ targets: ["p5"] });
  });
  it("copies with new names and leaves sealed parts behind", () => {
    const start = design();
    const sealed: EditorDefinition = {
      ...start,
      nodes: { ...start.nodes, p3: { id: "p3", type: "sealed" } },
    };
    const source = clip(sealed.nodes, "p1");
    expect(source && Object.keys(source.nodes).sort()).toEqual(["p1", "p2"]);
    const made = source && insert(sealed, DETAIL, { parent: null, index: 2 }, source);
    expect(made && treeProblem(made.definition, DETAIL)).toBeNull();
    expect(Object.keys(made?.definition.nodes ?? {})).toHaveLength(7);
    expect(clip(sealed.nodes, "p3")).toBeNull();
  });
  it("wraps a field that is dropped between the columns of a table", () => {
    const table = build(PAGE, [{ type: "column", children: [field("Email")] }]);
    const made = insert(table, TABLE, { parent: null, index: 1 }, clipOf([field("Phone")]));
    expect(made?.definition.nodes[made.id]?.type).toBe("column");
  });
  it("puts a part added by keyboard into the chosen container or behind the chosen part", () => {
    expect(slotFor(design(), DETAIL, "field", "p4")).toEqual({ parent: "p4", index: 1 });
    expect(slotFor(design(), DETAIL, "field", "p2")).toEqual({ parent: "p1", index: 1 });
    expect(slotFor(design(), DETAIL, "field", null)).toEqual({ parent: null, index: 2 });
  });
});

describe("the editor's steps", () => {
  const store = (now = () => 0) => new EditorStore(design(), DETAIL, false, now);
  it("goes back and forth, and knows what is saved", () => {
    const editor = store();
    const start = editor.get();
    editor.select("p2");
    editor.remove("p2");
    expect(editor.snapshot()).toMatchObject({ selected: "p3", canUndo: true, dirty: true });
    editor.undo();
    expect(editor.get()).toBe(start);
    expect(editor.snapshot()).toMatchObject({ selected: "p2", canRedo: true, dirty: false });
    editor.redo();
    editor.markSaved(editor.get());
    expect(editor.snapshot().dirty).toBe(false);
    editor.undo();
    expect(editor.snapshot().dirty).toBe(true);
  });
  it("counts quick changes of one thing as one step", () => {
    let at = 0;
    const editor = store(() => at);
    for (const caption of ["A", "Ab", "Abc"]) {
      at += 100;
      editor.patch("p2", { caption: { text: caption } }, "caption");
    }
    at += 2000;
    editor.patch("p2", { caption: { text: "Abcd" } }, "caption");
    editor.undo();
    expect(editor.get().nodes.p2).toMatchObject({ caption: { text: "Abc" } });
    editor.undo();
    expect(editor.get().nodes.p2).not.toHaveProperty("caption");
  });
  it("steps out of a container at its edge", () => {
    const editor = store();
    editor.step("p2", 1);
    expect(editor.get().nodes.p1).toMatchObject({ children: ["p3", "p2"] });
    editor.step("p2", 1);
    expect(editor.get().root).toEqual(["p1", "p2", "p4"]);
    expect(editor.step("p4", 1)).toBe(false);
  });
  it("keeps what somebody changed while it was being saved unsaved", () => {
    const editor = store();
    editor.patch("p2", { label: "top" });
    const sent = editor.get();
    editor.patch("p2", { label: "left" });
    editor.markSaved(sent);
    expect(editor.snapshot().dirty).toBe(true);
  });
});

describe("where a dragged part goes", () => {
  const boxes: Record<string, Box> = {
    sheet: { left: 0, top: 0, right: 400, bottom: 300 },
    p1: { left: 20, top: 20, right: 380, bottom: 100 },
    p2: { left: 40, top: 40, right: 180, bottom: 80 },
    p3: { left: 200, top: 40, right: 360, bottom: 80 },
    p4: { left: 20, top: 120, right: 380, bottom: 200 },
    p5: { left: 40, top: 130, right: 360, bottom: 190 },
  };
  const at = (x: number, y: number, hit: string | null, type = "field" as const, id?: string) =>
    findDrop(
      design(),
      DETAIL,
      { type, id },
      { x, y },
      hit,
      (part) => boxes[part ?? "sheet"] ?? null,
    );
  it("finds the gap next to the nearest part", () => {
    expect(at(170, 60, "p2")?.slot).toEqual({ parent: "p1", index: 1 });
    expect(at(60, 60, "p2")?.slot).toEqual({ parent: "p1", index: 0 });
    expect(at(100, 185, "p5")?.slot).toEqual({ parent: "p4", index: 1 });
  });
  it("means the place beside a container at its rim", () => {
    expect(at(200, 122, "p4")?.slot).toEqual({ parent: null, index: 1 });
  });
  it("never goes into the dragged part itself", () => {
    expect(at(170, 60, "p2", "field", "p1")?.slot.parent).toBeNull();
  });
});

describe("contrast", () => {
  it("names text that is hard to read on what lies under it", () => {
    const dark = build(PAGE, [
      stack([field("Email", { label: "top", valueStyle: { color: "#ffffff" } })], {
        style: { background: "#312e81" },
      }),
      { type: "section", children: [field("Phone", { valueStyle: { color: "#ffffff" } })] },
    ]);
    expect(contrastProblems(dark).map(({ id, spot }) => [id, spot])).toEqual([
      ["p2", "label"],
      ["p4", "value"],
    ]);
  });
});
