import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HEAVY_READ_WAIT_MS, HEAVY_READS, heavyRead, waitedForConnection } from "./heavy-reads";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Reads that end when they are told to. */
function reads(count: number, waitMs?: number, orgId = "one") {
  const started: number[] = [];
  const ends: ((failure?: Error) => void)[] = [];
  const results = Array.from({ length: count }, (_, index) =>
    heavyRead(
      orgId,
      () =>
        new Promise<number>((resolve, reject) => {
          started.push(index);
          ends[index] = (failure) => (failure ? reject(failure) : resolve(index));
        }),
      waitMs,
    ),
  );
  for (const result of results) result.catch(() => {});
  return { started, ends, results };
}
const settle = () => vi.advanceTimersByTimeAsync(0);

it("runs a few at once and the others in the order they came", async () => {
  const { started, ends, results } = reads(5);
  await settle();
  expect(started).toEqual([0, 1].slice(0, HEAVY_READS));
  ends[1]?.();
  await settle();
  expect(started).toEqual([0, 1, 2]);
  // One that fails gives its place back as well.
  ends[0]?.(new Error("broken"));
  await settle();
  expect(started).toEqual([0, 1, 2, 3]);
  await expect(results[0]).rejects.toThrow("broken");
  ends[2]?.();
  ends[3]?.();
  await settle();
  ends[4]?.();
  expect(await results[4]).toBe(4);
  // All places are free again.
  expect(await Promise.all([1, 2, 3].map((value) => heavyRead("one", async () => value)))).toEqual([
    1, 2, 3,
  ]);
});

it("lets organizations take turns, however much one of them asks", async () => {
  const many = reads(6);
  const other = reads(2, undefined, "two");
  const third = reads(1, undefined, "three");
  await settle();
  const order: string[] = [];
  const seen = () =>
    [many.started, other.started, third.started].map((started) => started.length).join(" ");
  for (const [who, index] of [
    [many, 0],
    [many, 1],
    [many, 2],
    [other, 0],
    [third, 0],
    [many, 3],
    [other, 1],
    [many, 4],
    [many, 5],
  ] as const) {
    order.push(seen());
    who.ends[index]?.();
    await settle();
  }
  expect(order).toEqual([
    ...["2 0 0", "3 0 0", "3 1 0", "3 1 1", "4 1 1", "4 2 1", "5 2 1", "6 2 1", "6 2 1"],
  ]);
  await Promise.all([...many.results, ...other.results, ...third.results]);
});

it("turns away who would wait too long, and keeps no place for them", async () => {
  const { started, ends, results } = reads(3);
  const patient = reads(1, Number.POSITIVE_INFINITY);
  await vi.advanceTimersByTimeAsync(HEAVY_READ_WAIT_MS);
  await expect(results[2]).rejects.toMatchObject({ code: "busy", messageKey: "busy" });
  expect(patient.started).toEqual([]);
  ends[0]?.();
  await settle();
  expect(patient.started).toEqual([0]);
  expect(started).toEqual([0, 1]);
  ends[1]?.();
  patient.ends[0]?.();
  expect(await patient.results[0]).toBe(0);
});

it("knows a request that got no database connection in time", () => {
  const timeout = new Error("timeout exceeded when trying to connect");
  expect(waitedForConnection(timeout)).toBe(true);
  expect(waitedForConnection(new Error("Failed query", { cause: timeout }))).toBe(true);
  const late = new Error("Connection terminated due to connection timeout");
  expect(waitedForConnection(new Error("Failed query", { cause: late }))).toBe(true);
  expect(waitedForConnection(new Error("Failed query", { cause: "no" }))).toBe(false);
  expect(waitedForConnection(undefined)).toBe(false);
});
