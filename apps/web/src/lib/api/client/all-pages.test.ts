import { expect, test } from "vitest";
import { readAllPages } from "./all-pages";

const PER_PAGE = 2;
/** A list that changes just before the given reads. */
function changing(rows: string[], changes: Record<number, (rows: string[]) => void>, told = true) {
  let reads = 0;
  const read = async (page: number) => {
    reads += 1;
    changes[reads]?.(rows);
    const end = page * PER_PAGE;
    const records = rows.slice(end - PER_PAGE, end).map((id) => ({ id }));
    return { records, moreRecords: rows.length > end, ...(told ? { total: rows.length } : {}) };
  };
  return { read, count: told ? undefined : async () => rows.length, reads: () => reads };
}
const ids = async ({ read, count }: ReturnType<typeof changing>) =>
  (await readAllPages(read, ({ id }) => id, count)).records.map(({ id }) => id);

test.each([true, false])(
  "skips no row when one is removed between pages (total on page: %s)",
  async (told) => {
    for (const at of [2, 3]) {
      const list = changing(["a", "b", "c", "d", "e"], { [at]: (rows) => rows.shift() }, told);
      expect(await ids(list)).toEqual(["b", "c", "d", "e"]);
    }
  },
);

test.each([true, false])("has a row that is added meanwhile (total on page: %s)", async (told) => {
  const list = changing(["a", "b", "c", "d"], { 2: (rows) => rows.unshift("z") }, told);
  expect(await ids(list)).toEqual(["z", "a", "b", "c", "d"]);
});

test("reads a list of one page once", async () => {
  const list = changing(["a", "b"], {}, false);
  expect(await ids(list)).toEqual(["a", "b"]);
  expect(list.reads()).toBe(1);
});

test("takes the same rows twice for the list when its number counts something else", async () => {
  const { read } = changing(["a", "b", "c"], {}, false);
  const { records } = await readAllPages(
    read,
    ({ id }) => id,
    async () => 7,
  );
  expect(records).toHaveLength(3);
});

test("fails instead of leaving rows out of a list that never stands still", async () => {
  let next = 0;
  const grow = (rows: string[]) => rows.unshift(`new ${next++}`);
  const every = Object.fromEntries(Array.from({ length: 99 }, (_, index) => [index + 1, grow]));
  await expect(ids(changing(["a", "b", "c"], every))).rejects.toThrow();
});
