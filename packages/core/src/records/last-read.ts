import type { FieldDataType, ListTypes, WrittenValues } from "./contract";
import { isJsonObject } from "./json";
import { canonicalJson } from "./same-value";
import { comparedNames, seenOf, valueKey } from "./write-conflict";

/**
 * A key that the objects of a list carry when it is handed to code. The gate writes what counts of
 * a row into it, as a server compares rows, and this memory adds which reading the object came
 * from. It goes along when code copies it, and never reaches the record service.
 */
export const READ_KEY = "$read";

/** Stands for the whole value beside the ids of rows. */
const WHOLE = Symbol();
/** What a write was measured by, by field and row. */
type Keys = Map<string, ReadonlyMap<unknown, string>>;
type Values = Readonly<Record<string, unknown>>;
type Request = readonly unknown[];
type Item = Values & { id: string };
/** One state of a value; `value` is undefined while a row is not there. */
interface Version {
  at: number;
  key: string;
  value: unknown;
  /** The code changed it into this itself, after which it goes on from there. */
  own: boolean;
  /** Stands for others that are forgotten, with a change of somebody else among them. */
  mixed?: boolean;
}
interface Field {
  since: number;
  /** Known of a list, once it held something. */
  type?: FieldDataType;
  /** The value, for every field but those with rows. */
  whole: Version[];
  /** Whether it holds rows, that the server compares one by one: it has marked them. */
  rows: boolean;
  items: Map<string, Version[]>;
}
interface Known {
  since: number;
  written: number;
  size: number;
  fields: Map<string, Field>;
}
/** A reading, and up to when the code knows of its own later writes. */
interface Reading {
  at: number;
  until: number;
}

const isItem = (value: unknown): value is Item =>
  isJsonObject(value) && typeof value.id === "string";
const isEmpty = (value: unknown): boolean =>
  value == null || (Array.isArray(value) && !value.length);
const objectsOf = (value: unknown): readonly Values[] =>
  Array.isArray(value) ? value.filter(isJsonObject) : [];
/** The state of its row, name of the memory, reading, end of the reading, place it was read at. */
const markOf = (item: Values): readonly string[] => String(item[READ_KEY] ?? "").split(".");
const isRow = (item: Values): boolean => markOf(item)[0] !== "";
const keyOf = (item: Values): string => markOf(item)[0] || canonicalJson(plain(item));
/** A list or an object without an id is made from a copy; other values are what the code says now. */
const isComposed = (value: unknown): boolean =>
  Array.isArray(value) || (isJsonObject(value) && !Object.hasOwn(value, "id"));

/** Short name of a field of a record, so that a list copied to another one is not taken for its own. */
function placeOf(key: string, name: string): string {
  let hash = 0;
  for (const char of `${key}/${name}`) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 2 ** 32;
  return hash.toString(36);
}
const last = (versions: readonly Version[]) => versions[versions.length - 1];

function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (!isJsonObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([name, item]) =>
      name === READ_KEY ? [] : [[name, plain(item)]],
    ),
  );
}

/**
 * The rule: a value is measured by what its reading held, or by what the code itself has written
 * since. A change of somebody else ends that, whether or not the code has been told of it.
 */
function base(versions: readonly Version[], { at, until }: Reading): Version | undefined {
  let index = versions.findLastIndex((version) => version.at <= at);
  if (index < 0) {
    const [first] = versions;
    if (!first?.own || first.at > until) return undefined;
    index = 0;
  }
  for (let next = versions[index + 1]; next?.own && next.at <= until; next = versions[index + 1])
    index++;
  return versions[index];
}

/**
 * The same for what has no mark and can come from any reading: only if all of them, but for the
 * code's own changes, held one state.
 */
function only(
  versions: readonly Version[],
  asked: number,
  from = versions[0]?.at ?? 0,
): Version | "unknown" | undefined {
  return versions.some(({ at, own, mixed }) => mixed || (at > from && at <= asked && !own))
    ? "unknown"
    : base(versions, { at: from, until: asked });
}

/** Equal to no value, so that the server reports whatever is different from what is sent. */
const UNKNOWN = { [READ_KEY]: "unknown" };

/**
 * What code has read and written of each record, so that its `update` tells the server what it
 * started from even when the code does not (ADR 0034, "Two people at once"). The server compares.
 */
export class LastRead {
  private readonly records = new Map<string, Known>();
  private readonly turns = new Map<string, Promise<unknown>>();
  private readonly name = Math.random().toString(36).slice(2, 10);
  private size = 0;
  private clock = 0;

  constructor(private readonly limits = { records: 1_000, size: 8_000_000 }) {}

  /** The moment a request is made, for one that waits before it comes here. */
  now(): number {
    return ++this.clock;
  }

  /**
   * Passes a request on, an `update` with what was seen, and learns from the answer. `send` gives
   * the answer as the code will get it.
   */
  async ask<Answer extends object>(
    given: Request,
    send: (request: Request) => Promise<Answer>,
    asked = this.now(),
  ): Promise<Answer> {
    const [operation, module, id, values] = given;
    // A called function gets the rows with their marks: it shares this memory.
    const request = operation === "call" ? given : given.map(plain);
    if (
      operation === "update" &&
      typeof module === "string" &&
      typeof id === "string" &&
      isJsonObject(values)
    ) {
      const key = `${module}/${id}`;
      // One write after the other, so that each knows what became of those before it.
      const turn = (this.turns.get(key) ?? Promise.resolve()).then(() =>
        this.update(key, request, values, asked, send),
      );
      const settled = turn.catch(() => undefined);
      this.turns.set(key, settled);
      try {
        return await turn;
      } finally {
        if (this.turns.get(key) === settled) this.turns.delete(key);
      }
    }
    const { types, ...heard } = (await send(request)) as Answer & { types?: ListTypes };
    const answer = heard as unknown as Answer;
    const value = "value" in answer ? answer.value : null;
    const listed = operation === "related" ? given[3] : module;
    if (operation === "get" || operation === "create") {
      const read = this.learn(module, value, asked, types);
      return read === value ? answer : { ...answer, value: read };
    }
    if ((operation !== "search" && operation !== "related") || !isJsonObject(value)) return answer;
    if (!Array.isArray(value.records)) return answer;
    const records = value.records.map((record) => this.learn(listed, record, asked, types));
    return { ...answer, value: { ...value, records } };
  }

  private async update<Answer extends object>(
    key: string,
    [operation, module, id, sent, given]: Request,
    marked: Values,
    asked: number,
    send: (request: Request) => Promise<Answer>,
  ): Promise<Answer> {
    const values = sent as Values;
    const options = isJsonObject(given) ? given : {};
    const keys: Keys = new Map();
    let seen: Values | null = null;
    if (options.seen === undefined || isJsonObject(options.seen)) {
      const named = seenOf(values, options.seen ?? {});
      // What the code names stands by itself, also one half of a discount.
      const alone = comparedNames(named);
      const rest = Object.entries(this.seen(key, marked, asked, keys));
      seen = {
        ...Object.fromEntries(rest.filter(([name]) => !alone.has(name))),
        ...(plain(named) as Values),
      };
      for (const name of alone) keys.delete(name);
      const fields = this.records.get(key)?.fields;
      for (const [name, value] of Object.entries(named))
        keys.set(
          name,
          new Map([
            [WHOLE, valueKey(name, fields?.get(name)?.type, plain(value))],
            ...objectsOf(value).map((item) => [item.id, keyOf(item)] as const),
          ]),
        );
    }
    const answer = await send(
      seen && Object.keys(seen).length
        ? [operation, module, id, values, { ...options, seen }]
        : [operation, module, id, values, ...(given === undefined ? [] : [given])],
    );
    // What it changed is for this memory only.
    const { written, types, ...shown } = answer as Answer & {
      written?: WrittenValues;
      types?: ListTypes;
      value?: unknown;
    };
    return {
      ...shown,
      ...(isItem(shown.value)
        ? {
            value: this.keep(key, shown.value, asked, types, { written: written ?? {}, keys }),
          }
        : {}),
    } as Answer;
  }

  /** What the server measures the values by; `keys` hears it of the items of a list. */
  private seen(key: string, values: Values, asked: number, keys: Keys): Values {
    const known = this.records.get(key);
    const result: Record<string, unknown> = {};
    for (const name of comparedNames(values)) {
      const field = known?.fields.get(name);
      const value = values[name];
      const items = objectsOf(value);
      const place = placeOf(key, name);
      const readings = items.map((item) => this.reading(item, place, asked, known?.since));
      const marks = readings.filter((reading) => reading !== null);
      if (!field && !marks.length) continue;
      const first = marks.length ? marks.reduce((a, b) => (b.at < a.at ? b : a)) : null;
      const held = new Map<unknown, string>();
      keys.set(name, held);
      if (!field?.rows && !items.some(isRow)) {
        const states = field?.whole ?? [];
        const composed = [value, ...states.map((state) => state.value)].some(isComposed);
        const state = first
          ? (base(states, first) ?? "unknown")
          : composed
            ? only(states, asked)
            : base(states, { at: asked, until: Number.POSITIVE_INFINITY });
        if (state === "unknown") result[name] = UNKNOWN;
        else if (state) {
          result[name] = state.value;
          held.set(WHOLE, state.key);
        }
        continue;
      }
      if (!isEmpty(value) && items.length !== (value as Request).length) continue;
      const sent = new Map(items.map((item, index) => [item.id, readings[index] ?? null] as const));
      const rows = new Map<unknown, unknown>();
      for (const id of new Set([...(field?.items.keys() ?? []), ...sent.keys()])) {
        const versions = field?.items.get(id as string) ?? [];
        const reading = sent.get(id) ?? (sent.has(id) ? null : first);
        // One that is not sent can also come from a reading before it was there.
        const from = sent.has(id) ? undefined : field?.since;
        const state = reading ? base(versions, reading) : only(versions, asked, from);
        if (state && state !== "unknown") {
          if (state.value !== undefined) rows.set(id, state.value);
          held.set(id, state.key);
        } else if (state || sent.get(id)) rows.set(id, { id });
      }
      result[name] = [...rows.values()];
    }
    return result;
  }

  /** The reading that a mark names. One that is forgotten is before everything that is known. */
  private reading(
    item: Values,
    place: string,
    asked: number,
    since = Number.POSITIVE_INFINITY,
  ): Reading | null {
    const [, name, at, until, from] = markOf(item);
    if (name !== this.name || from !== place) return null;
    if (Number(at) < since) return { at: -1, until: -1 };
    return { at: Number(at), until: until ? Number(until) : asked };
  }

  private learn(module: unknown, record: unknown, asked: number, types?: ListTypes): unknown {
    return isItem(record) ? this.keep(`${module}/${record.id}`, record, asked, types) : record;
  }

  /** Notes the answer and gives it back with its marks. */
  private keep(
    key: string,
    record: Item,
    asked: number,
    types: ListTypes = {},
    write?: { written: WrittenValues; keys: Keys },
  ): Item {
    const at = ++this.clock;
    let known = this.records.get(key);
    // Asked before a write of the code's own: nobody can say whether it is from before or after.
    const late = !write && known !== undefined && known.written > asked;
    if (!known) {
      known = { since: at, written: 0, size: 0, fields: new Map() };
    }
    this.records.delete(key);
    this.records.set(key, known);
    const mark = late ? `${this.name}.${asked}.${asked}` : `${this.name}.${at}.`;
    const shown: Record<string, unknown> = {};
    const before = known.size;
    // Half a discount that was read alone is not to be compared with an earlier other half.
    if (!late)
      for (const name of comparedNames(record))
        if (!Object.hasOwn(record, name)) known.fields.delete(name);
    for (const [name, value] of Object.entries(record)) {
      const items = objectsOf(value);
      const place = placeOf(key, name);
      shown[name] = items.length
        ? (value as Request).map((item) =>
            isJsonObject(item)
              ? { ...item, [READ_KEY]: `${markOf(item)[0]}.${mark}.${place}` }
              : item,
          )
        : value;
      if (name === "id" || late) continue;
      const field: Field = known.fields.get(name) ?? {
        ...{ since: at, whole: [], rows: false, items: new Map() },
      };
      known.fields.set(name, field);
      if (Object.hasOwn(types, name)) field.type = types[name];
      const written = write?.written ?? {};
      const wrote = Object.hasOwn(written, name) ? written[name] : false;
      const note = (
        versions: Version[],
        own: boolean,
        next: Omit<Version, "at" | "own">,
        replaced?: string,
      ) => {
        const previous = last(versions);
        if (previous?.key === next.key) {
          // Read back by a question that ran beside the write.
          if (own && previous.at > asked) previous.own = true;
          return;
        }
        // The code wrote on a state that it held already, but that somebody else had restored.
        if (own && previous && replaced !== undefined && replaced !== previous.key)
          versions.push({ at, own: false, key: replaced, value: undefined });
        versions.push({ at, own, ...next });
        known.size += next.key.length + weight(next.value);
      };
      const held = write?.keys.get(name);
      const replaced = (id: unknown) => held && (held.get(id) ?? "");
      field.rows ||= items.some(isRow);
      if (!field.rows)
        note(
          field.whole,
          Boolean(wrote),
          { key: valueKey(name, field.type, plain(value)), value: plain(value) },
          held?.get(WHOLE),
        );
      const own = Array.isArray(wrote) ? new Set<string>(wrote) : wrote;
      const mine = (id: string) => (own instanceof Set ? own.has(id) : Boolean(own));
      const there = new Set<string>();
      for (const item of items) {
        if (!isRow(item) || !isItem(item)) continue;
        there.add(item.id);
        const versions = field.items.get(item.id) ?? [];
        field.items.set(item.id, versions);
        note(versions, mine(item.id), { key: keyOf(item), value: plain(item) }, replaced(item.id));
      }
      for (const [id, versions] of field.items)
        if (!there.has(id)) note(versions, mine(id), { key: "", value: undefined }, replaced(id));
    }
    if (write) known.written = at;
    if (known.size > this.limits.size / 4) this.shorten(known, at);
    this.size += known.size - before;
    for (const [oldest, { size }] of this.records) {
      if (this.records.size <= this.limits.records && this.size <= this.limits.size) break;
      // The record in use stays, however large: a write of it could not go through otherwise.
      if (oldest === key) break;
      this.records.delete(oldest);
      this.size -= size;
    }
    return shown as Item;
  }

  /** Forgets all but the last state; what was read earlier counts as unknown from now on. */
  private shorten(known: Known, at: number): void {
    known.since = at;
    known.size = 0;
    const only = (versions: Version[]) => {
      const version = last(versions);
      if (!version) return;
      const mixed = versions.some((one, index) => one.mixed || (index > 0 && !one.own));
      versions.splice(0, versions.length, { ...version, at, mixed });
      known.size += version.key.length + weight(version.value);
    };
    for (const field of known.fields.values()) {
      field.since = at;
      only(field.whole);
      for (const [id, versions] of field.items) {
        only(versions);
        if (last(versions)?.value === undefined) field.items.delete(id);
      }
    }
  }
}

function weight(value: unknown): number {
  if (typeof value === "string") return value.length + 8;
  if (typeof value !== "object" || value === null) return 8;
  let sum = 8;
  for (const name in value) sum += name.length + weight((value as Record<string, unknown>)[name]);
  return sum;
}
