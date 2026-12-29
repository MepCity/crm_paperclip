import { isJsonObject } from "./json";
import { sameValue } from "./same-value";

type Fields = Readonly<Record<string, unknown>>;
type Request = readonly unknown[];
interface Known {
  fields: Fields;
  size: number;
  /** When its own code last wrote it; an answer to an earlier question is older than that. */
  written: number;
}

const idOf = (value: unknown): unknown => (isJsonObject(value) ? value.id : value);
const rowsOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const isList = (value: unknown) => rowsOf(value).some(isJsonObject);

/** A value as code may write it back: a record by its id alone, a number as text. */
function plain(value: unknown): unknown {
  if (value == null || value === "") return null;
  if (Array.isArray(value)) return value.map(plain);
  if (!isJsonObject(value)) return String(value);
  if (typeof value.id === "string") return value.id;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, plain(item)]));
}

const unchanged = (sent: unknown, before: unknown) =>
  !isJsonObject(sent) ||
  !isJsonObject(before) ||
  Object.entries(sent).every(([name, value]) => sameValue(plain(value), plain(before[name])));

/**
 * The rows of a list the code knows of after its own write. The server keeps rows that others
 * changed or added meanwhile; the code may go on with its old copy, so these are not taken for seen.
 */
function ownRows(before: unknown, sent: unknown, stored: unknown): unknown {
  if (!isList(before) && !isList(stored)) return stored;
  const known = new Map(rowsOf(before).map((row) => [idOf(row), row]));
  const kept = new Map(rowsOf(stored).map((row) => [idOf(row), row]));
  const ids = new Set(rowsOf(sent).map(idOf));
  const own = rowsOf(sent).flatMap((row) => {
    const id = idOf(row);
    if (id == null) return [];
    const base = known.get(id);
    const seenRow = base !== undefined && unchanged(row, base) ? base : kept.get(id);
    return seenRow === undefined ? [] : [seenRow];
  });
  // Rows without an id were new. The server puts them before those of others.
  const added = rowsOf(stored).filter((row) => !known.has(idOf(row)) && !ids.has(idOf(row)));
  return [...own, ...added.slice(0, rowsOf(sent).filter((row) => idOf(row) == null).length)];
}

function weight(value: unknown): number {
  if (typeof value === "string") return value.length + 8;
  if (typeof value !== "object" || value === null) return 8;
  let sum = 8;
  for (const name in value) sum += name.length + weight((value as Record<string, unknown>)[name]);
  return sum;
}

/**
 * What code read last of each record, so that its `update` tells the server what it saw even when
 * the code does not: changes of others are then kept or reported instead of written over. A field
 * it never read is written as it is. An `update` can name the values itself (`seen`), or say with
 * `seen: null` that it means to write over.
 */
export class LastRead {
  private readonly records = new Map<string, Known>();
  private readonly turns = new Map<string, Promise<unknown>>();
  private size = 0;
  private clock = 0;

  constructor(private readonly limits = { records: 1_000, size: 4_000_000 }) {}

  /** Passes a request on, an `update` with what was seen, and learns from the answer. */
  async ask<Answer extends object>(
    request: Request,
    send: (request: Request) => Promise<Answer>,
  ): Promise<Answer> {
    const [operation, module, id, values] = request;
    if (operation === "update" && typeof id === "string" && isJsonObject(values)) {
      const key = `${module}/${id}`;
      // Two writes of one record at once must not take each other for somebody else's.
      const turn = (this.turns.get(key) ?? Promise.resolve()).then(() =>
        this.update(key, request, values, send),
      );
      const settled = turn.catch(() => undefined);
      this.turns.set(key, settled);
      try {
        return await turn;
      } finally {
        if (this.turns.get(key) === settled) this.turns.delete(key);
      }
    }
    const asked = ++this.clock;
    const answer = await send(request);
    const value = "value" in answer ? answer.value : null;
    if (operation === "get" || operation === "create") this.learn(module, value, asked);
    else if (operation === "search" && isJsonObject(value))
      for (const record of rowsOf(value.records)) this.learn(module, record, asked);
    return answer;
  }

  private async update<Answer extends object>(
    key: string,
    [operation, module, id, , given]: Request,
    values: Fields,
    send: (request: Request) => Promise<Answer>,
  ): Promise<Answer> {
    const options = isJsonObject(given) ? given : {};
    const known = this.records.get(key)?.fields ?? {};
    const names = Object.keys(values);
    const seen: unknown =
      options.seen !== undefined
        ? options.seen
        : Object.fromEntries(
            names.filter((name) => Object.hasOwn(known, name)).map((name) => [name, known[name]]),
          );
    const told = isJsonObject(seen) && Object.keys(seen).length > 0;
    const answer = await send(
      told
        ? [operation, module, id, values, { ...options, seen }]
        : [operation, module, id, values, ...(given === undefined ? [] : [given])],
    );
    const stored = "value" in answer ? answer.value : null;
    if (!isJsonObject(stored)) return answer;
    const fields: Record<string, unknown> = { ...known, ...stored };
    // The code goes on with the list it has read, also when it wrote only other fields.
    for (const [name, before] of Object.entries(this.records.get(key)?.fields ?? {}))
      if (isList(before) || isList(stored[name])) fields[name] = before;
    for (const name of names)
      if (Object.hasOwn(stored, name))
        fields[name] =
          told && Object.hasOwn(seen, name)
            ? ownRows(seen[name], values[name], stored[name])
            : stored[name];
    this.keep(key, fields, ++this.clock);
    return answer;
  }

  private learn(module: unknown, record: unknown, asked: number): void {
    if (!isJsonObject(record) || typeof record.id !== "string") return;
    const key = `${module}/${record.id}`;
    const known = this.records.get(key);
    if (known && known.written > asked) return;
    this.keep(key, known ? { ...known.fields, ...record } : record, known?.written ?? 0);
  }

  private keep(key: string, fields: Fields, written: number): void {
    const size = weight(fields);
    this.size += size - (this.records.get(key)?.size ?? 0);
    // The end of the map holds what was used last.
    this.records.delete(key);
    this.records.set(key, { fields, size, written });
    for (const [oldest, { size: freed }] of this.records) {
      if (this.records.size <= this.limits.records && this.size <= this.limits.size) return;
      this.records.delete(oldest);
      this.size -= freed;
    }
  }
}
