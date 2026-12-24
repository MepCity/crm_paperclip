import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HEAVY_READ_WAIT_MS, HEAVY_READS, heavyRead, waitedForConnection } from "./heavy-reads";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Reads that end when they are told to. */
function reads(count: number, waitMs?: number) {
  const started: number[] = [];
  const ends: ((failure?: Error) => void)[] = [];
  const results = Array.from({ length: count }, (_, index) =>
    heavyRead(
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
  expect(await Promise.all([1, 2, 3].map((value) => heavyRead(async () => value)))).toEqual([
    1, 2, 3,
  ]);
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
  expect(waitedForConnection(new Error("Failed query", { cause: "no" }))).toBe(false);
  expect(waitedForConnection(undefined)).toBe(false);
});
