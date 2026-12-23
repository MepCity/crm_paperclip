import { mergeToken } from "@crm/core/mail/merge";
import { expect, it } from "vitest";
import {
  type Block,
  blockHtml,
  blocksHtml,
  type ColumnsBlock,
  insertBlock,
  isBlockLayout,
  moveBlock,
  newBlock,
  readBlocks,
  removeBlock,
  setColumnCount,
  stepBlock,
  type TextBlock,
} from "./blocks";
import { GALLERY, layoutBlocks } from "./gallery-layouts";
import { losesSource } from "./source";

const texts = { text: "Hi", button: "Go" };
const website = mergeToken("Leads", "Website");
const imageId = "0192f0aa-1111-7222-8333-444455556666";
const text = (html: string): TextBlock => ({ ...(newBlock("text", texts) as TextBlock), html });
const columns = (...content: Block[][]) =>
  ({ ...newBlock("columns", texts), columns: content }) as ColumnsBlock;
/** The words of a layout; a list in brackets is a column. */
const outline = (blocks: readonly Block[]): unknown[] =>
  blocks.map((block) =>
    block.type === "columns"
      ? block.columns.map(outline)
      : block.type === "text"
        ? block.html
        : block.type,
  );

it("reads every kind of block back as it was written", () => {
  const blocks: Block[] = [
    text("<p>Hello <b>you</b></p>"),
    {
      ...newBlock("image", texts),
      imageId,
      alt: 'A "logo"',
      href: "https://example.com/",
    } as Block,
    { ...newBlock("button", texts), label: "Save & go", href: website } as Block,
    { ...newBlock("divider", texts), background: "#ffeeaa" },
    newBlock("spacer", texts),
    columns([text("left")], [text("right"), newBlock("divider", texts)]),
  ];
  const html = blocksHtml(blocks);
  expect(isBlockLayout(html)).toBe(true);
  const read = readBlocks(html);
  expect(read.map(({ type }) => type)).toEqual(blocks.map(({ type }) => type));
  expect(blocksHtml(read)).toBe(html);
  expect(read[2]).toMatchObject({ label: "Save & go", href: website });
});

it("reads every gallery layout back", () => {
  for (const layout of Object.values(GALLERY).flat()) {
    const blocks = layoutBlocks(layout, "Leads", ((key: string) => key) as never);
    const html = blocksHtml(blocks);
    expect(blocksHtml(readBlocks(html)), layout).toBe(html);
  }
});

it("keeps markup it does not know as text, and all of it", () => {
  const page = (inner: string) => `<div data-block="page">${inner}</div>`;
  const button = '<div data-block="button"><a>Go</a><i>extra</i></div>';
  const html = page(`${button}<table><tbody><tr><td>x</td></tr></tbody></table>loose`);
  const read = readBlocks(html);
  expect(read.map(({ type }) => type)).toEqual(["text", "text", "text"]);
  const again = blocksHtml(read);
  for (const piece of ["<i>extra</i>", "<td>x</td>", "loose"]) expect(again).toContain(piece);
  // Code that was laid out over several lines is still the same blocks.
  const spaced = blocksHtml([columns([text("a")], [text("b")])]).replaceAll("><", ">\n<");
  expect(outline(readBlocks(spaced))).toEqual([[["a"], ["b"]]]);
});

it("writes no unsafe link", () => {
  const button = { ...newBlock("button", texts), href: "javascript:alert(1)" } as Block;
  expect(blockHtml(button)).not.toContain("href");
});

it("moves a block by position, into a column and out again", () => {
  const [a, b] = [text("a"), text("b")];
  const row = columns([text("c")], [text("d")]);
  const blocks = [a, b, row];
  expect(outline(moveBlock(blocks, a.id, null, 2))).toEqual(["b", "a", [["c"], ["d"]]]);
  expect(outline(moveBlock(blocks, a.id, null, 1))).toEqual(outline(blocks));
  const inside = { columns: row.id, column: 1 };
  expect(outline(moveBlock(blocks, a.id, inside, 1))).toEqual(["b", [["c"], ["d", "a"]]]);
  // Columns do not go into a column.
  expect(outline(moveBlock(blocks, row.id, inside, 0))).toEqual(outline(blocks));
  expect(outline(insertBlock(blocks, columns([], []), inside, 0))).toEqual(outline(blocks));

  let moving: Block[] = blocks;
  const steps = [...Array(6)].map(() => {
    moving = stepBlock(moving, b.id, 1);
    return outline(moving);
  });
  expect(steps).toEqual([
    ["a", [["b", "c"], ["d"]]],
    ["a", [["c", "b"], ["d"]]],
    ["a", [["c"], ["b", "d"]]],
    ["a", [["c"], ["d", "b"]]],
    ["a", [["c"], ["d"]], "b"],
    ["a", [["c"], ["d"]], "b"],
  ]);
  for (let step = 0; step < 6; step++) moving = stepBlock(moving, b.id, -1);
  expect(outline(moving)).toEqual(["b", "a", [["c"], ["d"]]]);
});

it("keeps the content of a column that is taken away", () => {
  const row = columns([text("a")], [text("b")], [text("c")]);
  expect(outline([setColumnCount(row, 2)])).toEqual([[["a"], ["b", "c"]]]);
  expect(outline([setColumnCount(columns([text("a")], []), 3)])).toEqual([[["a"], [], []]]);
  expect(outline(removeBlock([row], row.columns[1]?.[0]?.id ?? ""))).toEqual([[["a"], [], ["c"]]]);
});

it("notices code that cleaning took out", () => {
  const same = '<p style="color: red">a</p><a href="https://a.example/">b</a>';
  expect(losesSource(same, same.replace("<a ", '<a target="_blank" '))).toBe(false);
  expect(losesSource(`${same}<script>x</script>`, same)).toBe(true);
  expect(losesSource('<p onclick="x()">a</p>', "<p>a</p>")).toBe(true);
  expect(losesSource('<p style="position: fixed">a</p>', "<p>a</p>")).toBe(true);
});
