/** Stands in a list of differences for a key that the version does not have. */
const ABSENT = Symbol("absent");
type Keys<V> = (value: V) => readonly string[];

interface Index<K, V> {
  keysOf: Keys<V>;
  byKey: Map<string, Set<K>>;
  keysByRow: Map<K, readonly string[]>;
}
interface Rows<K, V> {
  data: Map<K, V>;
  indexes: Map<string, Index<K, V>>;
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

function indexOf<K, V>({ data, indexes }: Rows<K, V>, name: string, keysOf: Keys<V>): Index<K, V> {
  const known = indexes.get(name);
  if (known) return known;
  const index: Index<K, V> = { keysOf, byKey: new Map(), keysByRow: new Map() };
  for (const [key, value] of data) reindex(index, key, value);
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

  static from<K, V>(map: ReadonlyMap<K, V>): VersionedMap<K, V> {
    return new VersionedMap({ data: new Map(map), indexes: new Map() });
  }

  /** A version to write to; this one stays as it is. */
  fork(): VersionedMap<K, V> {
    this.restore();
    this.settleIndexes();
    this.touched.clear();
    const next = new VersionedMap(this.rows);
    next.parent = this;
    this.count = this.rows.data.size;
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
    const candidates = new Set(indexOf(newest.rows, name, keysOf).byKey.get(key));
    for (let version: VersionedMap<K, V> = this; version.next; version = version.next)
      for (const changed of version.changes.keys()) candidates.add(changed);
    return [...candidates].flatMap((id) => {
      const value = newest === this ? this.rows.data.get(id) : this.get(id);
      return value !== undefined && (newest === this || keysOf(value).includes(key)) ? [value] : [];
    });
  }

  /** The real map; no version can be used afterwards. */
  release(): Map<K, V> {
    this.restore();
    const { data } = this.rows;
    this.rows = { data: new Map(), indexes: new Map() };
    this.fixed = true;
    return data;
  }

  get size(): number {
    return this.next ? this.count : this.rows.data.size;
  }
  get(key: K): V | undefined {
    let version: VersionedMap<K, V> = this;
    for (; version.next; version = version.next) {
      const value = version.changes.get(key);
      if (value !== undefined) return value === ABSENT ? undefined : (value as V);
    }
    const value = version.rows.data.get(key);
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
    return version.rows.data.has(key);
  }
  set(key: K, value: V): this {
    this.assertNewest();
    const { data, indexes } = this.rows;
    const parent = this.parent;
    if (parent && !parent.changes.has(key))
      parent.changes.set(key, data.has(key) ? (data.get(key) as V) : ABSENT);
    data.set(key, value);
    this.touched.add(key);
    for (const index of indexes.values()) reindex(index, key, value);
    return this;
  }
  delete(key: K): boolean {
    this.assertNewest();
    if (!this.rows.data.has(key)) return false;
    // Played back, the row would return at the end; its version keeps the order on its own.
    this.parent?.separate();
    this.parent = undefined;
    this.rows.data.delete(key);
    this.touched.delete(key);
    for (const index of this.rows.indexes.values()) reindex(index, key, undefined);
    return true;
  }
  clear(): void {
    for (const key of [...this.keys()]) this.delete(key);
  }
  *entries(): MapIterator<[K, V]> {
    if (!this.next) {
      if (!this.owned) return yield* this.rows.data.entries();
      for (const key of this.rows.data.keys()) yield [key, this.get(key) as V];
      return;
    }
    const changes = new Map<K, V | typeof ABSENT>();
    let version: VersionedMap<K, V> = this;
    for (; version.next; version = version.next)
      for (const [key, value] of version.changes) if (!changes.has(key)) changes.set(key, value);
    const { data } = version.rows;
    for (const [key, value] of data) {
      const own = changes.get(key);
      if (own === undefined) yield [key, value];
      else if (own !== ABSENT) yield [key, own as V];
    }
    for (const [key, own] of changes) if (own !== ABSENT && !data.has(key)) yield [key, own as V];
  }
  *keys(): MapIterator<K> {
    if (!this.next) return yield* this.rows.data.keys();
    for (const [key] of this.entries()) yield key;
  }
  *values(): MapIterator<V> {
    if (!this.next && !this.owned) return yield* this.rows.data.values();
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
  /** Rows may have been changed in place since they were set. */
  private settleIndexes(): void {
    const { data, indexes } = this.rows;
    if (indexes.size)
      for (const key of this.touched)
        for (const index of indexes.values()) reindex(index, key, data.get(key));
  }
  /** Gives this version a map of its own. */
  private separate(): void {
    this.rows = { data: new Map(this.entries()), indexes: new Map() };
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
      child.count = data.size;
      for (const [key, value] of older.changes) {
        inverse.set(key, data.has(key) ? (data.get(key) as V) : ABSENT);
        if (value === ABSENT) data.delete(key);
        else data.set(key, value as V);
        for (const index of indexes.values())
          reindex(index, key, value === ABSENT ? undefined : (value as V));
      }
      child.changes = inverse;
      child.next = older;
      child.parent = undefined;
      child.owned = undefined;
      older.next = undefined;
      older.changes = new Map();
      older.rows = rows;
    }
    this.touched.clear();
  }
}

/** What `current` changed since `prior`, when that is known without comparing every row. */
export function changedKeys<K>(
  prior: ReadonlyMap<K, unknown> | undefined,
  current: ReadonlyMap<K, unknown> | undefined,
): readonly K[] | undefined {
  return current instanceof VersionedMap ? current.changedSince(prior) : undefined;
}

const plainRows = new WeakMap<object, Rows<unknown, unknown>>();
/**
 * The rows for which `keysOf` names `key`, through an index. Only for maps of a unit and those
 * published before it: a plain map must not change any more.
 */
export function indexedRows<K, V>(
  map: ReadonlyMap<K, V>,
  name: string,
  keysOf: Keys<V>,
  key: string,
): V[] {
  if (map instanceof VersionedMap) return map.find(name, keysOf, key);
  const rows = (plainRows.get(map) ?? { data: map, indexes: new Map() }) as Rows<K, V>;
  plainRows.set(map, rows as Rows<unknown, unknown>);
  const keys = indexOf(rows, name, keysOf).byKey.get(key) ?? [];
  return [...keys].flatMap((id) => map.get(id) ?? []);
}
