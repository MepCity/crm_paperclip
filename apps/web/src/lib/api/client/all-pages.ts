interface Part<Row> {
  records: readonly Row[];
  moreRecords: boolean;
  /** The rows of the whole list, where the page tells it. */
  total?: number;
}

const ATTEMPTS = 5;

/**
 * Every page of a list as one. A row that is added or removed while the pages are read moves the
 * others between them, so when the number of rows does not fit, all is read again from the start.
 * The limit of this: one row removed and another added during one reading leave the number as it
 * was and are not noticed; only reading every long list twice would show them.
 */
export async function readAllPages<Page extends Part<unknown>>(
  read: (page: number) => Promise<Page>,
  keyOf: (row: Page["records"][number]) => string,
  /** The number of rows, for a list whose pages do not tell it. */
  count?: () => Promise<number>,
): Promise<{ pages: readonly Page[]; records: Page["records"][number][] }> {
  const first = await read(1);
  if (!first.moreRecords || !first.records.length)
    return { pages: [first], records: [...first.records] };
  let before: string | undefined;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const total = await count?.();
    const pages = [attempt || count ? await read(1) : first];
    for (let last = pages[0]; last?.moreRecords && last.records.length; last = pages.at(-1))
      pages.push(await read(pages.length + 1));
    const records = new Map(pages.flatMap((page) => page.records.map((row) => [keyOf(row), row])));
    const totals = count ? [total, await count()] : pages.map((page) => page.total);
    // The same twice is what the list holds, even where its number counts something else.
    const keys = [...records.keys()].join("\n");
    if (totals.every((known) => known === records.size) || keys === before)
      return { pages, records: [...records.values()] };
    before = keys;
  }
  throw new Error("The list changed while it was read.");
}
