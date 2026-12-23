import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { IdleSignOut } from "./idle-sign-out";

const MINUTE = 60_000;
const ask = vi.fn();
const assign = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  ask.mockResolvedValue({ status: 204 });
  vi.stubGlobal("fetch", ask);
  vi.stubGlobal("location", { pathname: "/crm/acme/tab/Leads", search: "?page=2", assign });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const methods = () => ask.mock.calls.map(([, init]) => init.method);

test("tells the server about use, at most once a minute", async () => {
  render(<IdleSignOut minutes={10} />);
  fireEvent.keyDown(window);
  fireEvent.pointerDown(window);
  expect(methods()).toEqual(["POST"]);
  await wait(MINUTE);
  fireEvent.keyDown(window);
  expect(methods()).toEqual(["POST", "POST"]);
});

test("asks after the time without use, and leaves only when the server says it is over", async () => {
  render(<IdleSignOut minutes={5} />);
  await wait(5 * MINUTE);
  expect(ask).not.toHaveBeenCalled();
  await wait(MINUTE);
  // Another tab of the same session was used: this one stays.
  expect(methods()).toContain("GET");
  expect(assign).not.toHaveBeenCalled();
  ask.mockResolvedValue({ status: 401 });
  await wait(MINUTE);
  expect(assign).toHaveBeenCalledWith("/sign-in?next=%2Fcrm%2Facme%2Ftab%2FLeads%3Fpage%3D2");
});

test("a lost connection signs nobody out", async () => {
  ask.mockRejectedValue(new Error("offline"));
  render(<IdleSignOut minutes={5} />);
  await wait(7 * MINUTE);
  expect(assign).not.toHaveBeenCalled();
});
