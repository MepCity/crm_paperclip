import { afterEach, expect, it, vi } from "vitest";
import { runEach } from "./recovery";

afterEach(() => vi.restoreAllMocks());

it.each(["redistribution", "forecast freeze"])("goes on when the %s fails", async (failing) => {
  const report = vi.spyOn(console, "error").mockImplementation(() => {});
  const done: string[] = [];
  const part = (name: string) => async () => {
    if (name === failing) throw new Error(name);
    done.push(name);
  };
  await runEach({
    redistribution: part("redistribution"),
    "forecast freeze": part("forecast freeze"),
    last: part("last"),
  });
  expect(done).toHaveLength(2);
  expect(done).toContain("last");
  expect(done).not.toContain(failing);
  expect(report).toHaveBeenCalledWith(`automation: ${failing} failed`, expect.any(Error));
});
