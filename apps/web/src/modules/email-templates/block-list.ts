/** A block of any layout editor. A block of the type `columns` holds a list per column. */
export interface BlockNode {
  id: string;
  type: string;
}

export const newId = () => crypto.randomUUID();

const COLUMNS = "columns";
/** The lists inside a columns block; null for every other block. */
const columnsOf = <B extends BlockNode>(block: B): readonly (readonly B[])[] | null =>
  block.type === COLUMNS
    ? (block as unknown as { columns: readonly (readonly B[])[] }).columns
    : null;
const withColumns = <B extends BlockNode>(block: B, columns: readonly (readonly B[])[]): B => ({
  ...block,
  columns,
});

/** A list of blocks: the page itself, or one column of a columns block. */
export type Place = { columns: string; column: number } | null;

export const samePlace = (a: Place, b: Place) =>
  a === b || (a !== null && b !== null && a.columns === b.columns && a.column === b.column);

export function blocksAt<B extends BlockNode>(blocks: readonly B[], place: Place): readonly B[] {
  if (!place) return blocks;
  const owner = blocks.find((block) => block.id === place.columns);
  return (owner && columnsOf(owner)?.[place.column]) ?? [];
}

function changeAt<B extends BlockNode>(
  blocks: readonly B[],
  place: Place,
  change: (list: readonly B[]) => readonly B[],
): B[] {
  if (!place) return [...change(blocks)];
  return blocks.map((block) => {
    const columns = block.id === place.columns ? columnsOf(block) : null;
    return columns
      ? withColumns(
          block,
          columns.map((column, index) => (index === place.column ? change(column) : column)),
        )
      : block;
  });
}

export function findBlock<B extends BlockNode>(
  blocks: readonly B[],
  id: string,
): { block: B; place: Place; index: number } | null {
  for (const [index, block] of blocks.entries()) {
    if (block.id === id) return { block, place: null, index };
    for (const [column, list] of (columnsOf(block) ?? []).entries()) {
      const at = list.findIndex((entry) => entry.id === id);
      const found = list[at];
      if (found) return { block: found, place: { columns: block.id, column }, index: at };
    }
  }
  return null;
}

export const insertBlock = <B extends BlockNode>(
  blocks: readonly B[],
  block: B,
  place: Place,
  index: number,
): B[] =>
  // Columns inside columns would be too narrow to read.
  block.type === COLUMNS && place
    ? [...blocks]
    : changeAt(blocks, place, (list) => [...list.slice(0, index), block, ...list.slice(index)]);

export function removeBlock<B extends BlockNode>(blocks: readonly B[], id: string): B[] {
  const found = findBlock(blocks, id);
  return found
    ? changeAt(blocks, found.place, (list) => list.filter((block) => block.id !== id))
    : [...blocks];
}

export function updateBlock<B extends BlockNode>(blocks: readonly B[], next: B): B[] {
  const found = findBlock(blocks, next.id);
  return found
    ? changeAt(blocks, found.place, (list) =>
        list.map((block) => (block.id === next.id ? next : block)),
      )
    : [...blocks];
}

/** Puts a block before position `index` of a list, counted while it is still in its old place. */
export function moveBlock<B extends BlockNode>(
  blocks: readonly B[],
  id: string,
  place: Place,
  index: number,
): B[] {
  const found = findBlock(blocks, id);
  if (!found || (found.block.type === COLUMNS && place)) return [...blocks];
  const shift = samePlace(found.place, place) && found.index < index ? 1 : 0;
  return insertBlock(removeBlock(blocks, id), found.block, place, index - shift);
}

/** One step up or down, through the columns on the way unless the block stays on the page itself. */
export function stepBlock<B extends BlockNode>(
  blocks: readonly B[],
  id: string,
  step: 1 | -1,
  isPageOnly: (type: B["type"]) => boolean = () => false,
): B[] {
  const found = findBlock(blocks, id);
  if (!found) return [...blocks];
  const { block, place, index } = found;
  const list = blocksAt(blocks, place);
  const beside = list[index + step];
  const inside = beside && columnsOf(beside);
  const start = (target: Place) => (step > 0 ? 0 : blocksAt(blocks, target).length);
  if (beside && inside && block.type !== COLUMNS && !isPageOnly(block.type)) {
    const target = { columns: beside.id, column: step > 0 ? 0 : inside.length - 1 };
    return moveBlock(blocks, id, target, start(target));
  }
  if (beside) return moveBlock(blocks, id, place, step > 0 ? index + 2 : index - 1);
  if (!place) return [...blocks];
  const owner = blocks.findIndex((entry) => entry.id === place.columns);
  const columns = blocks[owner] ? (columnsOf(blocks[owner])?.length ?? 0) : 0;
  const next = { ...place, column: place.column + step };
  if (next.column >= 0 && next.column < columns) return moveBlock(blocks, id, next, start(next));
  return moveBlock(blocks, id, null, step > 0 ? owner + 1 : owner);
}

/** Fewer columns keep their content: it moves into the last one that stays. */
export function setColumnCount<C extends { columns: unknown[][] }>(block: C, count: number): C {
  const kept = block.columns.slice(0, count);
  while (kept.length < count) kept.push([]);
  const rest = block.columns.slice(count).flat();
  const last = kept[count - 1] ?? [];
  return { ...block, columns: [...kept.slice(0, -1), [...last, ...rest]] };
}

export function copyBlock<B extends BlockNode>(block: B): B {
  const columns = columnsOf(block);
  const copy = { ...block, id: newId() };
  return columns
    ? withColumns(
        copy,
        columns.map((column) => column.map((leaf) => ({ ...leaf, id: newId() }))),
      )
    : copy;
}
