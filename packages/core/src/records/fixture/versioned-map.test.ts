import { describe, expect, it, vi } from "vitest";
import { changedKeys, indexedRows, trackedCopy, VersionedMap } from "./versioned-map";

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

/** The application's bundles hold the module more than once, and the store of one serves all. */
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
