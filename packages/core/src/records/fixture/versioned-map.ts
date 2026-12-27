// Registered symbols: the application's bundles hold this module more than once, and share stores.
/** Stands in a list of differences for a key that the version does not have. */
const ABSENT = Symbol.for("mepcity.records.versioned-map.absent");
const VERSIONED = Symbol.for("mepcity.records.versioned-map");
type Keys<V> = (value: V) => readonly string[];

interface Index<K, V> {
  keysOf: Keys<V>;
  byKey: Map<string, Set<K>>;
  keysByRow: Map<K, readonly string[]>;
}
interface Rows<K, V> {
  /** A deleted row leaves its place behind, so that it returns there when the delete is refused. */
  data: Map<K, V | typeof ABSENT>;
  /** How many places are empty. */
  empty: number;
  /** Of every row, or only of the `written` ones when the others are in the indexes of `base`. */
  indexes: Map<string, Index<K, V>>;
  /** The map that these rows were copied from, whose indexes go on, and the keys that differ. */
  base?: ReadonlyMap<K, V>;
  written: Set<K>;
}

function reindex<K, V>(index: Index<K, V>, key: K, value: V | undefined): void {
  const old = index.keysByRow.get(key) ?? [];
  const next = value === undefined ? [] : index.keysOf(value);
  if (old.length === next.length && old.every((name, i) => name === next[i])) return;
  for (const name of old) {
    const keys = index.byKey.get(name);
    keys?.delete(key);
    if (!keys?.size) index.byKey.delete(name);
  }
  for (const name of next) {
    const keys = index.byKey.get(name);
    if (keys) keys.add(key);
    else index.byKey.set(name, new Set([key]));
  }
  if (next.length) index.keysByRow.set(key, next);
  else index.keysByRow.delete(key);
}

function indexOf<K, V>(rows: Rows<K, V>, name: string, keysOf: Keys<V>): Index<K, V> {
  const { data, indexes, base, written } = rows;
  const known = indexes.get(name);
  if (known) return known;
  const index: Index<K, V> = { keysOf, byKey: new Map(), keysByRow: new Map() };
  for (const key of base ? written : data.keys()) {
    const value = data.get(key);
    if (value !== undefined && value !== ABSENT) reindex(index, key, value as V);
  }
  indexes.set(name, index);
  return index;
}

/**
 * A map whose copy costs nothing, for a unit of thousands of small writes (an import). All
 * versions share one real map that holds the newest; an older one knows what differs in the next.
 * Going back to an older version, as a refused write does, plays the differences back. So a write
 * costs what it changes and not what the module holds, and `changedKeys` names what it changed.
 *
 * Only the newest version can be written to. `release` hands the real map out at the end of the
 * unit; everything outside of a unit works with plain maps.
 */
export class VersionedMap<K, V> implements Map<K, V> {
  readonly [Symbol.toStringTag] = "VersionedMap";
  readonly [VERSIONED] = true;
  /** Also knows the maps that another copy of this module made. */
  static [Symbol.hasInstance](value: unknown): boolean {
    return typeof value === "object" && value !== null && VERSIONED in value;
  }
  /** Makes `structuredClone` fail instead of answering an empty object. */
  readonly uncloneable = () => {};
  private rows: Rows<K, V>;
  /** The version that replaced this one, and what this one has instead. */
  private next: VersionedMap<K, V> | undefined;
  private changes = new Map<K, V | typeof ABSENT>();
  private parent: VersionedMap<K, V> | undefined;
  private count = 0;
  private fixed = false;
  private touched = new Set<K>();
  private owned: { original: ReadonlyMap<K, V> | undefined; copy: (value: V) => V } | undefined;

  private constructor(rows: Rows<K, V>) {
    this.rows = rows;
  }
  private static rowsOf<K, V>(entries: Iterable<[K, V]>): Rows<K, V> {
    return { data: new Map(entries), empty: 0, indexes: new Map(), written: new Set() };
  }

  static from<K, V>(map: ReadonlyMap<K, V>): VersionedMap<K, V> {
    const rows = VersionedMap.rowsOf(map);
    if (!plainIndexes.get(map)?.open) {
      indexesToInherit(map);
      rows.base = map;
    }
    return new VersionedMap(rows);
  }

  /** A version to write to; this one stays as it is. */
  fork(): VersionedMap<K, V> {
    this.restore();
    this.settleIndexes();
    this.touched.clear();
    this.count = this.size;
    const next = new VersionedMap(this.rows);
    next.parent = this;
    this.next = next;
    this.changes = new Map();
    this.parent = undefined;
    this.owned = undefined;
    this.fixed = true;
    return next;
  }

  /** The keys that this version changed since `prior`, when it was made from it. */
  changedSince(prior: unknown): K[] | undefined {
    if (!(prior instanceof VersionedMap) || prior.next !== this) return undefined;
    return [...prior.changes.keys()];
  }

  /**
   * From now on every row that is read is a copy of its own, which the reader may change in
   * place; `original` tells which rows this write has not replaced yet.
   */
  ownRows(original: ReadonlyMap<K, V> | undefined, copy: (value: V) => V): void {
    this.owned = { original, copy };
  }

  /** The values for which `keysOf` names `key`. The index `name` is kept from version to version. */
  find(name: string, keysOf: Keys<V>, key: string): V[] {
    const newest = this.newest();
    newest.settleIndexes();
    const { rows } = newest;
    const candidates = new Set(
      rows.base ? (plainKeys(rows.base, name, keysOf, key) as Iterable<K>) : [],
    );
    for (const id of indexOf(rows, name, keysOf).byKey.get(key) ?? []) candidates.add(id);
    for (let version: VersionedMap<K, V> = this; version.next; version = version.next)
      for (const changed of version.changes.keys()) candidates.add(changed);
    return [...candidates].flatMap((id) => {
      const value = newest === this ? this.stored(id) : this.get(id);
      return value !== undefined && keysOf(value).includes(key) ? [value] : [];
    });
  }

  /** The real map; no version can be used afterwards. */
  release(): Map<K, V> {
    this.restore();
    this.settleIndexes();
    const { data, empty, indexes, base, written } = this.rows;
    if (empty) for (const [key, value] of data) if (value === ABSENT) data.delete(key);
    // What the unit has indexed serves the readers after it.
    plainIndexes.set(data, {
      names: new Map<string, PlainIndex>(
        base
          ? []
          : [...indexes].map(([name, { keysOf, byKey }]) => [
              name,
              { keysOf: keysOf as Keys<unknown>, byKey, added: 0 },
            ]),
      ),
      size: data.size,
      ...(base ? { prior: { indexes: indexesToInherit(base), touched: written } } : {}),
    });
    if (base) indexesToInherit(data);
    this.rows = VersionedMap.rowsOf<K, V>([]);
    this.fixed = true;
    return data as Map<K, V>;
  }

  get size(): number {
    return this.next ? this.count : this.rows.data.size - this.rows.empty;
  }
  get(key: K): V | undefined {
    let version: VersionedMap<K, V> = this;
    for (; version.next; version = version.next) {
      const value = version.changes.get(key);
      if (value !== undefined) return value === ABSENT ? undefined : (value as V);
    }
    const value = version.stored(key);
    if (value === undefined || !this.owned || this.next) return value;
    if (this.owned.original?.get(key) !== value) return value;
    const own = this.owned.copy(value);
    this.set(key, own);
    return own;
  }
  has(key: K): boolean {
    let version: VersionedMap<K, V> = this;
    for (; version.next; version = version.next) {
      const value = version.changes.get(key);
      if (value !== undefined) return value !== ABSENT;
    }
    return version.stored(key) !== undefined;
  }
  set(key: K, value: V): this {
    this.assertNewest();
    const { data, indexes } = this.rows;
    if (data.get(key) === ABSENT) {
      // A row that comes back goes to the end; the version before keeps the old place by itself.
      this.parent?.separate();
      this.parent = undefined;
      data.delete(key);
      this.rows.empty--;
    }
    this.remember(key);
    data.set(key, value);
    this.touched.add(key);
    this.rows.written.add(key);
    for (const index of indexes.values()) reindex(index, key, value);
    return this;
  }
  delete(key: K): boolean {
    this.assertNewest();
    if (this.stored(key) === undefined) return false;
    this.remember(key);
    this.rows.data.set(key, ABSENT);
    this.rows.empty++;
    this.rows.written.add(key);
    this.touched.delete(key);
    for (const index of this.rows.indexes.values()) reindex(index, key, undefined);
    return true;
  }
  clear(): void {
    for (const key of [...this.keys()]) this.delete(key);
  }
  *entries(): MapIterator<[K, V]> {
    if (!this.next) {
      for (const [key, value] of this.rows.data)
        if (value !== ABSENT) yield [key, (this.owned ? this.get(key) : value) as V];
      return;
    }
    const changes = new Map<K, V | typeof ABSENT>();
    let version: VersionedMap<K, V> = this;
    for (; version.next; version = version.next)
      for (const [key, value] of version.changes) if (!changes.has(key)) changes.set(key, value);
    const { data } = version.rows;
    for (const [key, value] of data) {
      const own = changes.get(key);
      if (own === undefined) {
        if (value !== ABSENT) yield [key, value as V];
      } else if (own !== ABSENT) yield [key, own as V];
    }
    for (const [key, own] of changes) if (own !== ABSENT && !data.has(key)) yield [key, own as V];
  }
  *keys(): MapIterator<K> {
    if (!this.next) {
      for (const [key, value] of this.rows.data) if (value !== ABSENT) yield key;
      return;
    }
    for (const [key] of this.entries()) yield key;
  }
  *values(): MapIterator<V> {
    for (const [, value] of this.entries()) yield value;
  }
  [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }
  forEach(work: (value: V, key: K, map: Map<K, V>) => void, self?: unknown): void {
    for (const [key, value] of this.entries()) work.call(self, value, key, this);
  }
  getOrInsert(key: K, value: V): V {
    if (!this.has(key)) this.set(key, value);
    return this.get(key) as V;
  }
  getOrInsertComputed(key: K, compute: (key: K) => V): V {
    if (!this.has(key)) this.set(key, compute(key));
    return this.get(key) as V;
  }

  private assertNewest(): void {
    if (this.next || this.fixed) throw new Error("A replaced version of a map cannot change.");
  }
  private newest(): VersionedMap<K, V> {
    let version: VersionedMap<K, V> = this;
    while (version.next) version = version.next;
    return version;
  }
  /** The row as the shared map holds it. */
  private stored(key: K): V | undefined {
    const value = this.rows.data.get(key);
    return value === ABSENT ? undefined : (value as V | undefined);
  }
  /** Notes for the version before what it has under a key that is about to change. */
  private remember(key: K): void {
    const changes = this.parent?.changes;
    if (changes && !changes.has(key)) changes.set(key, this.stored(key) ?? ABSENT);
  }
  /** Rows may have been changed in place since they were set. */
  private settleIndexes(): void {
    const { indexes } = this.rows;
    if (indexes.size)
      for (const key of this.touched)
        for (const index of indexes.values()) reindex(index, key, this.stored(key));
  }
  /** Gives this version a map of its own. */
  private separate(): void {
    this.rows = VersionedMap.rowsOf(this.entries());
    this.next = undefined;
    this.changes = new Map();
  }
  /** Makes the shared map hold this version again. */
  private restore(): void {
    const newer: VersionedMap<K, V>[] = [];
    for (let version = this.next; version; version = version.next) newer.push(version);
    if (!newer.length) return;
    const { rows } = newer.at(-1) as VersionedMap<K, V>;
    const { data, indexes } = rows;
    while (newer.length) {
      const child = newer.pop() as VersionedMap<K, V>;
      const older = newer.at(-1) ?? this;
      const inverse: typeof this.changes = new Map();
      child.count = child.size;
      child.next = older;
      for (const [key, value] of older.changes) {
        const newerValue = data.get(key) ?? ABSENT;
        inverse.set(key, newerValue);
        if (newerValue === ABSENT && value !== ABSENT && data.has(key)) rows.empty--;
        if (value !== ABSENT) data.set(key, value);
        else if (data.delete(key) && newerValue === ABSENT) rows.empty--;
        for (const index of indexes.values())
          reindex(index, key, value === ABSENT ? undefined : (value as V));
      }
      child.changes = inverse;
      child.parent = undefined;
      child.owned = undefined;
      older.next = undefined;
      older.changes = new Map();
      older.rows = rows;
    }
    this.touched.clear();
  }
}

/** Which rows had which key at some time. A lookup compares each row it finds, so more is fine. */
interface PlainIndex {
  keysOf: Keys<unknown>;
  /** Most keys name one row, which then stands without a set around it: that saves much memory. */
  byKey: Map<string, unknown>;
  /** Entries added since it was built; the ones they replaced are still there. */
  added: number;
}
/**
 * The indexes of a plain map. A write replaces the map (`trackedCopy`), and the copy goes on with
 * the indexes of the one before it: it adds what the write changed instead of reading every row.
 */
interface PlainIndexes {
  names: Map<string, PlainIndex>;
  /** The size of a map that nobody tracks: another one means that it was changed after all. */
  size?: number;
  /** Until the next copy is made: the indexes of the map before, and what this one changed. */
  prior?: { indexes: PlainIndexes; touched: ReadonlySet<unknown> };
  /** Rows may still change in place, unseen by an index: every lookup goes through all rows. */
  open?: true;
}
const PLAIN = Symbol.for("mepcity.records.plain-indexes");
const shared = globalThis as { [PLAIN]?: WeakMap<object, PlainIndexes> };
shared[PLAIN] ??= new WeakMap();
const plainIndexes = shared[PLAIN];
const MAX_ADDED = 5_000;

const isWorn = (index: PlainIndex, rows: number) => index.added > Math.max(MAX_ADDED, rows / 4);

function addKeys(index: PlainIndex, id: unknown, value: unknown): void {
  for (const key of index.keysOf(value)) {
    const ids = index.byKey.get(key);
    if (ids instanceof Set ? ids.has(id) : ids === id) continue;
    if (ids instanceof Set) ids.add(id);
    else index.byKey.set(key, ids === undefined ? id : new Set([ids, id]));
    index.added++;
  }
}
/** The indexes that a copy of `map` goes on with; `map` itself does not change any more. */
function indexesToInherit<K, V>(map: ReadonlyMap<K, V>): PlainIndexes {
  const own: PlainIndexes = plainIndexes.get(map) ?? { names: new Map(), size: map.size };
  plainIndexes.set(map, own);
  const { prior } = own;
  if (!prior) return own;
  for (const [name, index] of prior.indexes.names) {
    if (own.names.has(name) || isWorn(index, map.size)) continue;
    for (const id of prior.touched) {
      const value = map.get(id as K);
      if (value !== undefined) addKeys(index, id, value);
    }
    own.names.set(name, index);
  }
  delete own.prior;
  return own;
}
/** A map whose rows a running write may change in place; `settleRows` ends that. */
export function openRows<K, V>(entries: Iterable<[K, V]>): Map<K, V> {
  const map = new Map(entries);
  plainIndexes.set(map, { names: new Map(), open: true });
  return map;
}
/** From now on the rows of the map stay as they are and can be indexed. */
export function settleRows(map: ReadonlyMap<unknown, unknown>): void {
  if (plainIndexes.get(map)?.open) plainIndexes.delete(map);
}
/** Whether a running write may change rows in place, so that every lookup looks at all of them. */
export const hasOpenRows = (map: ReadonlyMap<unknown, unknown>): boolean =>
  plainIndexes.get(map)?.open === true;
const TRACKED = Symbol.for("mepcity.records.tracked-map");
interface Tracking {
  /** Weak, or every state would keep the one before it. */
  prior: WeakRef<object>;
  touched: Set<unknown>;
}
const LAYERED = Symbol.for("mepcity.records.layered-map");
/** From this size on a copy shares the rows, as in the history of an organization. */
const LARGE = 50_000;
/** So many differences are carried from copy to copy before all rows are written out again. */
const MAX_LAYER = 1_000;

/**
 * A copy of a large map that costs what differs and not what the map holds. The rows of `base`
 * are shared and never change; the order is that of an ordinary copy with the same changes.
 * `structuredClone` does not see the rows: copy the values, not the map.
 */
class LayeredMap<K, V> extends Map<K, V> {
  readonly [LAYERED] = true;
  readonly base: ReadonlyMap<K, V>;
  /** Rows of `base` that have another value here. */
  readonly changed: Map<K, V>;
  /** Rows of `base` that are not there, or that returned at the end. */
  readonly gone: Set<K>;
  readonly added: Map<K, V>;

  constructor(map: ReadonlyMap<K, V>) {
    super();
    // Also of another copy of this module.
    const layers = LAYERED in map ? (map as LayeredMap<K, V>) : undefined;
    const small =
      layers && layers.changed.size + layers.gone.size + layers.added.size <= MAX_LAYER
        ? layers
        : undefined;
    this.base = small ? small.base : layers ? new Map(layers) : map;
    this.changed = new Map(small?.changed);
    this.gone = new Set(small?.gone);
    this.added = new Map(small?.added);
  }

  override get size(): number {
    // The constructor of `Map` may ask before there are layers.
    return this.base ? this.base.size - this.gone.size + this.added.size : 0;
  }
  private inBase(key: K): boolean {
    return this.base.has(key) && !this.gone.has(key);
  }
  override has(key: K): boolean {
    return this.added.has(key) || this.inBase(key);
  }
  override get(key: K): V | undefined {
    if (this.added.has(key)) return this.added.get(key);
    if (this.changed.has(key)) return this.changed.get(key);
    return this.gone.has(key) ? undefined : this.base.get(key);
  }
  override set(key: K, value: V): this {
    (this.inBase(key) ? this.changed : this.added).set(key, value);
    return this;
  }
  override delete(key: K): boolean {
    if (this.added.delete(key)) return true;
    if (!this.inBase(key)) return false;
    this.changed.delete(key);
    this.gone.add(key);
    return true;
  }
  override clear(): void {
    for (const key of [...this.keys()]) this.delete(key);
  }
  override *entries(): MapIterator<[K, V]> {
    if (!this.changed.size && !this.gone.size) yield* this.base;
    else
      for (const entry of this.base) {
        const [key] = entry;
        if (this.changed.has(key)) yield [key, this.changed.get(key) as V];
        else if (!this.gone.has(key)) yield entry;
      }
    yield* this.added;
  }
  override *keys(): MapIterator<K> {
    if (!this.gone.size) yield* this.base.keys();
    else for (const key of this.base.keys()) if (!this.gone.has(key)) yield key;
    yield* this.added.keys();
  }
  override *values(): MapIterator<V> {
    if (!this.changed.size && !this.gone.size) {
      yield* this.base.values();
      yield* this.added.values();
    } else for (const [, value] of this.entries()) yield value;
  }
  override [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }
  override forEach(work: (value: V, key: K, map: Map<K, V>) => void, self?: unknown): void {
    for (const [key, value] of this.entries()) work.call(self, value, key, this);
  }
}

/** A copy of a map for one write, which `changedKeys` can compare with the original. */
export function trackedCopy<K, V>(map: ReadonlyMap<K, V>): Map<K, V> {
  const copy = map.size >= LARGE ? new LayeredMap(map) : new Map(map);
  const touched = new Set<K>();
  const indexes: PlainIndexes = {
    names: new Map(),
    prior: { indexes: indexesToInherit(map), touched },
  };
  const { prototype } = copy instanceof LayeredMap ? LayeredMap : Map;
  // On the copy itself: a subclass would fill its rows one by one through its own `set`.
  const own = (name: string, value: unknown) => Object.defineProperty(copy, name, { value });
  own("set", (key: K, value: V) => {
    // A row that returns goes to the end, and so does its key.
    if (!copy.has(key)) touched.delete(key);
    touched.add(key);
    for (const index of indexes.names.values()) addKeys(index, key, value);
    return prototype.set.call(copy, key, value);
  });
  own("delete", (key: K) => {
    if (copy.has(key)) touched.add(key);
    return prototype.delete.call(copy, key);
  });
  own("clear", () => {
    for (const key of [...copy.keys()]) copy.delete(key);
  });
  const tracking: Tracking = { prior: new WeakRef(map), touched };
  Object.defineProperty(copy, TRACKED, { value: tracking });
  plainIndexes.set(copy, indexes);
  return copy;
}

/** What `current` changed since `prior`, when that is known without comparing every row. */
export function changedKeys<K>(
  prior: ReadonlyMap<K, unknown> | undefined,
  current: ReadonlyMap<K, unknown> | undefined,
): readonly K[] | undefined {
  if (current instanceof VersionedMap) return current.changedSince(prior);
  const tracking = (current as { [TRACKED]?: Tracking } | undefined)?.[TRACKED];
  if (!tracking || !prior || tracking.prior.deref() !== prior) return undefined;
  return [...tracking.touched] as K[];
}

/**
 * The rows for which `keysOf` names `key`, through an index; `name` stands for `keysOf`. Only for
 * maps of a unit and stored ones: the rows of a plain map must not be changed in place.
 */
export function indexedRows<K, V>(
  map: ReadonlyMap<K, V>,
  name: string,
  keysOf: Keys<V>,
  key: string,
): V[] {
  if (map instanceof VersionedMap) return map.find(name, keysOf, key);
  if (plainIndexes.get(map)?.open)
    return [...map.values()].filter((value) => keysOf(value).includes(key));
  const rows: V[] = [];
  for (const id of plainKeys(map, name, keysOf, key)) {
    const value = map.get(id as K);
    if (value !== undefined && keysOf(value).includes(key)) rows.push(value);
  }
  return rows;
}
/** The index that a plain map has or goes on with, and the ids whose rows it may not know yet. */
function plainIndex<K, V>(map: ReadonlyMap<K, V>, name: string) {
  const own: PlainIndexes = plainIndexes.get(map) ?? { names: new Map(), size: map.size };
  plainIndexes.set(map, own);
  if (own.size !== undefined && own.size !== map.size) {
    own.names.clear();
    delete own.prior;
    own.size = map.size;
  }
  const usable = (index: PlainIndex | undefined) =>
    index && !isWorn(index, map.size) ? index : undefined;
  let index = usable(own.names.get(name));
  let changed: ReadonlySet<unknown> = NO_KEYS;
  if (!index && own.prior && own.prior.touched.size <= MAX_ADDED) {
    index = usable(own.prior.indexes.names.get(name));
    changed = own.prior.touched;
  }
  return { own, index, changed };
}
/**
 * Makes the index `name` of a stored map, unless it is there, and lets others work meanwhile: the
 * first question would look at every row without a pause. The map must not change any more.
 */
export async function prepareIndex<K, V>(
  map: ReadonlyMap<K, V>,
  name: string,
  keysOf: Keys<V>,
  pause: () => Promise<void> | undefined,
): Promise<void> {
  if (map instanceof VersionedMap || plainIndexes.get(map)?.open) return;
  const { own, index: known } = plainIndex(map, name);
  if (known) return;
  const index: PlainIndex = { keysOf: keysOf as Keys<unknown>, byKey: new Map(), added: 0 };
  let seen = 0;
  for (const [id, value] of map) {
    addKeys(index, id, value);
    const wait = seen++ % ROWS_PER_LOOK ? undefined : pause();
    if (wait) await wait;
  }
  index.added = 0;
  // Somebody who could not wait may have made it.
  if (!own.names.has(name)) own.names.set(name, index);
}
/** How many rows are looked at before the clock is. */
const ROWS_PER_LOOK = 32;
/** The ids that an index of a plain map names for `key`; their rows may have another by now. */
function plainKeys<K, V>(
  map: ReadonlyMap<K, V>,
  name: string,
  keysOf: Keys<V>,
  key: string,
): ReadonlySet<unknown> {
  let { own, index, changed } = plainIndex(map, name);
  if (!index) {
    index = { keysOf: keysOf as Keys<unknown>, byKey: new Map(), added: 0 };
    for (const [id, value] of map) addKeys(index, id, value);
    index.added = 0;
    own.names.set(name, index);
    changed = NO_KEYS;
  }
  const ids = index.byKey.get(key);
  const known = ids instanceof Set ? ids : ids === undefined ? NO_KEYS : [ids];
  return new Set([...known, ...changed]);
}
/** The same for several keys; the rows of an open map are gone through once for all of them. */
export function indexedRowsOf<K, V>(
  map: ReadonlyMap<K, V>,
  name: string,
  keysOf: Keys<V>,
  keys: ReadonlySet<string>,
): V[] {
  if (plainIndexes.get(map)?.open)
    return [...map.values()].filter((value) => keysOf(value).some((key) => keys.has(key)));
  return [...keys].flatMap((key) => indexedRows(map, name, keysOf, key));
}
const NO_KEYS: ReadonlySet<unknown> = new Set();
