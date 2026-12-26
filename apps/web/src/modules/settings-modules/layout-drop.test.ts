// @vitest-environment jsdom
import { expect, it } from "vitest";
import { layoutDropAt } from "./layout-drop";

function measured(parent: Element, selector: string, [x, y, width, height]: number[]) {
  const item = parent.querySelector<HTMLElement>(selector);
  if (!item) throw new Error(`Missing ${selector}`);
  item.getBoundingClientRect = () => new DOMRect(x, y, width, height);
}

function canvas() {
  const canvas = document.createElement("div");
  canvas.innerHTML = `
    <div data-section-drop="0"></div>
    <section data-section="image"><div data-column="0"></div></section>
    <div data-section-drop="2"></div>
    <section data-section="main" data-field-drop>
      <div data-column="0"><div data-field-id="first"></div><div data-field-id="second"></div></div>
      <div data-column="1"><div data-field-id="third"></div></div>
    </section>
    <div data-section-drop="3"></div>
  `;
  measured(canvas, '[data-section="image"]', [100, 50, 300, 50]);
  measured(canvas, '[data-section="main"]', [100, 120, 300, 160]);
  measured(canvas, '[data-field-drop] [data-column="0"]', [100, 145, 145, 130]);
  measured(canvas, '[data-field-drop] [data-column="1"]', [255, 145, 145, 130]);
  measured(canvas, '[data-field-id="first"]', [100, 145, 145, 40]);
  measured(canvas, '[data-field-id="second"]', [100, 189, 145, 40]);
  measured(canvas, '[data-field-id="third"]', [255, 145, 145, 40]);
  return canvas;
}

it("finds section boundaries from each half and below the entire form", () => {
  const root = canvas();
  const item = { type: "newSection" } as const;
  expect(layoutDropAt(root, item, { x: 120, y: 62 }).destination).toEqual({
    type: "section",
    index: 0,
  });
  expect(layoutDropAt(root, item, { x: 120, y: 156 }).destination).toEqual({
    type: "section",
    index: 2,
  });
  expect(layoutDropAt(root, item, { x: 120, y: 219 }).destination).toEqual({
    type: "section",
    index: 3,
  });
  expect(layoutDropAt(root, item, { x: 120, y: 460 }).destination).toEqual({
    type: "section",
    index: 3,
  });
});

it("places in the closest editable column at the nearest row boundary", () => {
  const root = canvas();
  const item = { type: "newField", kind: "text" } as const;
  expect(layoutDropAt(root, item, { x: 125, y: 95 }).destination).toEqual({
    type: "column",
    position: { section: "main", column: 0, before: "first" },
  });
  expect(layoutDropAt(root, item, { x: 125, y: 175 }).destination).toEqual({
    type: "column",
    position: { section: "main", column: 0, before: "second" },
  });
  expect(layoutDropAt(root, item, { x: 365, y: 340 }).destination).toEqual({
    type: "column",
    position: { section: "main", column: 1 },
  });
  expect(layoutDropAt(document.createElement("div"), item, { x: 125, y: 175 }).destination).toEqual(
    { type: "column" },
  );
});
