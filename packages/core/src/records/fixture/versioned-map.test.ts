import { describe, expect, it, vi } from "vitest";
import {
  changedKeys,
  indexedRows,
  indexedRowsOf,
  openRows,
  prepareIndex,
  settleRows,
  trackedCopy,
  VersionedMap,
} from "./versioned-map";

type Row = { id: string; group: string };
const row = (id: string, group: string): Row => ({ id, group });
const groupOf = ({ group }: Row) => (group ? [group] : []);
const seed = () => new Map(["a", "b", "c", "d"].map((id) => [id, row(id, "one")]));

/** The same numbers on every run. */
function numbers(state: number) {
  return (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
}

describe("a map with versions", () => {
  it("reads like a copy of the map after any row of writes, deletes and refusals", () => {
    for (let run = 0; run < 60; run++) {
      const next = numbers(run + 1);
      let plain = new Map(Array.from({ length: 12 }, (_, i) => [`r${i}`, row(`r${i}`, "one")]));
      let current = VersionedMap.from(plain);
      let added = 0;
      for (let write = 0; write < 40; write++) {
        const before = plain;
        const prior = current;
        plain = new Map(plain);
        current = current.fork();
        for (let step = next(4); step >= 0; step--) {
          const ids = [...plain.keys()];
          const id = next(3) && ids.length ? (ids[next(ids.length)] as string) : `n${added++}`;
          if (next(4) === 0) {
            expect(current.delete(id)).toBe(plain.delete(id));
          } else {
            const value = row(id, ["one", "two", "three", ""][next(4)] as string);
            plain.set(id, value);
            current.set(id, value);
          }
        }
        expect([...current]).toEqual([...plain]);
        expect(current.size).toBe(plain.size);
        expect([...prior]).toEqual([...before]);
        expect(prior.size).toBe(before.size);
        const changed = changedKeys(prior, current);
        const differing = [...new Set([...before.keys(), ...plain.keys()])].filter(
          (id) => before.get(id) !== plain.get(id),
        );
        if (changed) expect(changed).toEqual(expect.arrayContaining(differing));
        for (const [map, rows] of [
          [prior, before],
          [current, plain],
        ] as const)
          for (const group of ["one", "two", "three", "none"])
            expect(new Set(indexedRows(map, "group", groupOf, group))).toEqual(
              new Set([...rows.values()].filter((item) => item.group === group)),
            );
        // A refused write goes back to the version before, which is then written to again.
        if (next(3) === 0) {
          plain = before;
          current = prior;
        }
      }
      expect([...current.release()]).toEqual([...plain]);
    }
  });

  it("returns a deleted row to its place when the delete is refused", () => {
    const first = VersionedMap.from(seed());
    first.fork().delete("b");
    expect([...first.fork().keys()]).toEqual(["a", "b", "c", "d"]);
  });

  it("names what a write changed without looking at the other rows", () => {
    const first = VersionedMap.from(seed());
    const second = first.fork();
    second.set("b", row("b", "two"));
    second.set("e", row("e", "two"));
    second.delete("a");
    expect(changedKeys(first, second)).toEqual(["b", "e", "a"]);
    expect(changedKeys(new Map(), second)).toBeUndefined();
  });

  it("finds rows by what they became when they were changed in place", () => {
    const first = VersionedMap.from(seed());
    expect(indexedRows(first, "group", groupOf, "one")).toHaveLength(4);
    const second = first.fork();
    second.ownRows(first, (value) => ({ ...value }));
    (second.get("c") as Row).group = "two";
    expect(first.get("c")).toEqual(row("c", "one"));
    expect(indexedRows(second, "group", groupOf, "two")).toEqual([row("c", "two")]);
    expect(indexedRows(second.fork(), "group", groupOf, "one").map(({ id }) => id)).toEqual([
      "a",
      "b",
      "d",
    ]);
  });

  it("refuses writes to a replaced version and copies that would lose the rows", () => {
    const first = VersionedMap.from(seed());
    first.fork();
    expect(() => first.set("a", row("a", "two"))).toThrow("replaced version");
    expect(() => structuredClone(first)).toThrow();
  });
});

describe("the indexes of plain maps", () => {
  it("find in every copy, old and new, what looking through it finds", () => {
    for (let seed = 1; seed <= 20; seed++) {
      let state = seed;
      const below = (count: number) => {
        state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
        return state % count;
      };
      const groups = ["one", "two", "three"];
      const newRow = () => row(`r${below(30)}`, groups[below(3)] as string);
      const maps: Map<string, Row>[] = [new Map([newRow(), newRow()].map((one) => [one.id, one]))];
      const check = (map: Map<string, Row>) => {
        for (const group of groups)
          expect(new Set(indexedRows(map, "group", groupOf, group))).toEqual(
            new Set([...map.values()].filter((one) => one.group === group)),
          );
      };
      for (let step = 0; step < 40; step++) {
        // Also from an older one, as after a write that was refused.
        const prior = maps[
          maps.length - 1 - (below(5) ? 0 : below(maps.length))
        ] as (typeof maps)[0];
        if (below(3)) check(prior);
        const copy = trackedCopy(prior);
        for (let change = below(4); change >= 0; change--) {
          const next = newRow();
          if (below(4)) copy.set(next.id, next);
          else copy.delete(next.id);
          if (!below(3)) check(copy);
        }
        maps.push(copy);
        check(maps[below(maps.length)] as (typeof maps)[0]);
      }
      for (const map of maps) check(map);
    }
  });

  it("read every row once and then only what a write changed", () => {
    let asked = 0;
    const counted = (one: Row) => {
      asked++;
      return groupOf(one);
    };
    let map = new Map(
      Array.from({ length: 1_000 }, (_, index) => [`r${index}`, row(`r${index}`, `g${index}`)]),
    );
    indexedRows(map, "counted", counted, "g1");
    expect(asked).toBeLessThan(1_010);
    asked = 0;
    for (let write = 0; write < 20; write++) {
      map = trackedCopy(map);
      map.set(`r${write}`, row(`r${write}`, "new"));
      expect(indexedRows(map, "counted", counted, "new")).toHaveLength(write + 1);
    }
    expect(asked).toBeLessThan(500);
  });

  it("notice a map that was changed without a copy", () => {
    const map = new Map([["a", row("a", "one")]]);
    expect(indexedRows(map, "group", groupOf, "one")).toHaveLength(1);
    map.set("b", row("b", "one"));
    expect(indexedRows(map, "group", groupOf, "one")).toHaveLength(2);
  });

  it("wait until the rows that a write may change in place are settled", () => {
    const map = openRows([["a", row("a", "one")] as const]);
    expect(indexedRows(map, "group", groupOf, "one")).toHaveLength(1);
    map.set("a", row("a", "two"));
    expect(indexedRows(map, "group", groupOf, "two")).toHaveLength(1);
    expect(indexedRowsOf(map, "group", groupOf, new Set(["one", "two"]))).toHaveLength(1);
    settleRows(map);
    expect(indexedRowsOf(map, "group", groupOf, new Set(["one", "two"]))).toHaveLength(1);
    expect(indexedRows(map, "group", groupOf, "two")).toHaveLength(1);
    expect(indexedRows(trackedCopy(map), "group", groupOf, "two")).toHaveLength(1);
  });

  it("go on from unit to unit without reading every row again", () => {
    let asked = 0;
    const counted = (one: Row) => {
      asked++;
      return groupOf(one);
    };
    let map = new Map(
      Array.from({ length: 1_000 }, (_, index) => [`r${index}`, row(`r${index}`, `g${index}`)]),
    );
    indexedRows(map, "counted", counted, "g1");
    asked = 0;
    for (let unit = 0; unit < 20; unit++) {
      let version = VersionedMap.from(map).fork();
      version.set(`r${unit}`, row(`r${unit}`, "new"));
      version.set(`n${unit}`, row(`n${unit}`, "new"));
      version = version.fork();
      version.delete(`n${unit}`);
      expect(indexedRows(version, "counted", counted, "new")).toHaveLength(unit + 1);
      expect(indexedRows(version, "counted", counted, `g${unit}`)).toHaveLength(0);
      map = version.release();
      expect(indexedRows(map, "counted", counted, "new")).toHaveLength(unit + 1);
      // Written to in between by an ordinary write.
      map = trackedCopy(map);
      map.set(`r${500 + unit}`, row(`r${500 + unit}`, "other"));
      expect(indexedRows(map, "counted", counted, "other")).toHaveLength(unit + 1);
    }
    expect(asked).toBeLessThan(2_000);
  });

  it("find after units and writes in any order what looking through finds", () => {
    for (let run = 0; run < 60; run++) {
      const next = numbers(run + 7);
      let map: Map<string, Row> = new Map(seed());
      for (let round = 0; round < 12; round++) {
        const unit = next(3) > 0;
        let copy: Map<string, Row> = unit ? VersionedMap.from(map).fork() : trackedCopy(map);
        for (let step = next(8); step >= 0; step--) {
          const id = `r${next(9)}`;
          if (next(3)) copy.set(id, row(id, ["one", "two", ""][next(3)] as string));
          else copy.delete(id);
          if (copy instanceof VersionedMap && !next(3)) copy = copy.fork();
          for (const group of ["one", "two"])
            expect(
              indexedRows(copy, "group", groupOf, group)
                .map(({ id }) => id)
                .sort(),
            ).toEqual(
              [...copy.values()].flatMap((one) => (one.group === group ? [one.id] : [])).sort(),
            );
        }
        map = copy instanceof VersionedMap ? copy.release() : copy;
        for (const group of ["one", "two"])
          expect(
            indexedRows(map, "group", groupOf, group)
              .map(({ id }) => id)
              .sort(),
          ).toEqual(
            [...map.values()].flatMap((one) => (one.group === group ? [one.id] : [])).sort(),
          );
      }
    }
  });

  it("go on after a unit", () => {
    const first = VersionedMap.from(seed());
    expect(indexedRows(first, "group", groupOf, "two")).toHaveLength(0);
    const second = first.fork();
    second.set("b", row("b", "two"));
    second.delete("a");
    const plain = second.release();
    const unused = () => {
      throw new Error("The index is there already.");
    };
    expect(indexedRows(plain, "group", unused, "none")).toEqual([]);
    expect(indexedRows(plain, "group", groupOf, "two")).toEqual([row("b", "two")]);
    expect(indexedRows(plain, "group", groupOf, "one")).toHaveLength(2);
  });
});

/** The application's bundles hold the module more than once, and the store of one serves all. */
describe("an index that is made ahead", () => {
  it("lets others work meanwhile and answers later questions without another look", async () => {
    const rows = new Map(
      Array.from({ length: 200 }, (_, i) => [`r${i}`, row(`r${i}`, `g${i % 3}`)]),
    );
    const expected = [...rows.values()].filter(({ group }) => group === "g1");
    const keysOf = vi.fn(groupOf);
    let pauses = 0;
    await prepareIndex(rows, "group", keysOf, async () => {
      pauses++;
    });
    expect(pauses).toBeGreaterThan(5);
    expect(keysOf).toHaveBeenCalledTimes(200);
    expect(indexedRows(rows, "group", keysOf, "g1")).toEqual(expected);
    keysOf.mockClear();
    await prepareIndex(rows, "group", keysOf, () => undefined);
    expect(keysOf).not.toHaveBeenCalled();
  });
});

describe("a map that another copy of the module made", () => {
  it("is known, looked up and compared like one of its own", async () => {
    vi.resetModules();
    const other = await import("./versioned-map");
    expect(other.VersionedMap).not.toBe(VersionedMap);
    const first = VersionedMap.from(seed());
    expect(other.indexedRows(first, "group", groupOf, "two")).toEqual([]);
    // Not an index of the state that it had when it was first asked.
    first.set("b", row("b", "two"));
    expect(other.indexedRows(first, "group", groupOf, "two")).toEqual([row("b", "two")]);
    const second = first.fork();
    second.set("c", row("c", "two"));
    second.delete("d");
    expect(other.changedKeys(first, second)).toEqual(["c", "d"]);
    expect(other.indexedRows(first, "group", groupOf, "one")).toHaveLength(3);
    expect(first).toBeInstanceOf(other.VersionedMap);
    expect(new Map()).not.toBeInstanceOf(VersionedMap);
  });

  it("goes with the refusal of a commit, which the store has to know", async () => {
    vi.resetModules();
    const { RecordsChangedError, ConflictError } = await import("../../errors");
    vi.resetModules();
    const other = await import("../../errors");
    expect(new RecordsChangedError()).toBeInstanceOf(other.RecordsChangedError);
    expect(new ConflictError("Taken.")).not.toBeInstanceOf(other.RecordsChangedError);
  });
});

describe("a copy for one ordinary write", () => {
  it("names the rows it wrote and deleted, a returned one last", () => {
    const first = seed();
    const copy = trackedCopy(first);
    copy.set("b", row("b", "two")).set("e", row("e", "two"));
    copy.delete("a");
    copy.set("a", row("a", "two"));
    copy.delete("d");
    copy.delete("nobody");
    expect(changedKeys(first, copy)).toEqual(["b", "e", "a", "d"]);
    expect([...copy.keys()]).toEqual(["b", "c", "e", "a"]);
    expect(first).toEqual(seed());
    // Only against what it was copied from.
    expect(changedKeys(seed(), copy)).toBeUndefined();
    expect(changedKeys(first, trackedCopy(copy))).toBeUndefined();
    copy.clear();
    expect(new Set(changedKeys(first, copy))).toEqual(new Set(["a", "b", "c", "d", "e"]));
    expect(structuredClone(trackedCopy(first))).toEqual(first);
  });
});

describe("a copy of a large map", () => {
  const large = () =>
    new Map(Array.from({ length: 50_000 }, (_, i) => [`k${i}`, { group: `g${i % 7}`, i }]));

  it("answers and orders like an ordinary copy, from copy to copy", () => {
    let map: Map<string, { group: string; i: number }> = large();
    let plain = new Map(map);
    const versions: [typeof map, typeof map][] = [];
    let seed = 7;
    const next = (below: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % below;
    };
    for (let round = 0; round < 60; round++) {
      versions.push([map, plain]);
      map = trackedCopy(map);
      plain = new Map(plain);
      for (let step = 0; step < 40; step++) {
        // A small range, so that keys are changed, deleted and put back again and again.
        const key = `k${49_900 + next(400)}`;
        if (next(3)) {
          const row = { group: `g${next(9)}`, i: next(1_000) };
          expect(map.set(key, row)).toBe(map);
          plain.set(key, row);
        } else expect(map.delete(key)).toBe(plain.delete(key));
        expect([map.get(key), map.has(key), map.size]).toEqual([
          plain.get(key),
          plain.has(key),
          plain.size,
        ]);
      }
    }
    versions.push([map, plain]);
    for (const [one, other] of versions.filter((_, i) => i % 12 === 0)) {
      expect(one.size).toBe(other.size);
      expect([...one].flat()).toEqual([...other].flat());
      expect([...one.keys()]).toEqual([...other.keys()]);
      expect([...one.values()]).toEqual([...other.values()]);
      const groupOf = ({ group }: { group: string }) => [group];
      const found = (rows: typeof map) =>
        indexedRows(rows, "group", groupOf, "g8")
          .map(({ i }) => i)
          .sort();
      expect(found(one)).toEqual(found(other));
    }
    const [last, lastPlain] = versions.at(-1) ?? [];
    last?.clear();
    expect([last?.size, [...(last ?? [])], lastPlain?.size !== 0]).toEqual([0, [], true]);
  });

  it("knows what changed and costs little", () => {
    const first = large();
    let map: Map<string, { group: string; i: number }> = first;
    const start = performance.now();
    for (let i = 0; i < 3_000; i++) {
      const copy = trackedCopy(map);
      copy.set(`new${i}`, { group: "new", i });
      expect(changedKeys(map, copy)).toEqual([`new${i}`]);
      map = copy;
    }
    // Ordinary copies take over ten times as long.
    expect(performance.now() - start).toBeLessThan(3_000);
    expect([map.size, first.size]).toEqual([53_000, 50_000]);
  });
});
