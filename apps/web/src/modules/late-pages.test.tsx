import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PagesAhead } from "./late-pages";

const asked = vi.hoisted(() => [] as string[]);
const params = vi.hoisted(() => ({ moduleTab: "Contacts" }));
const fetched = vi.hoisted(() => (name: string) => () => {
  asked.push(name);
  return {};
});
vi.mock("next/navigation", () => ({ useParams: () => params }));
vi.mock("./contacts/record-page", fetched("record page of contacts"));
vi.mock("./leads/record-page", fetched("record page of leads"));
vi.mock("./pages/form", fetched("form"));
vi.mock("./pages/list", fetched("list"));

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  asked.length = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  params.moduleTab = "Contacts";
});

test("the pages people open next are fetched once the page has had its time", async () => {
  render(<PagesAhead />);
  await vi.advanceTimersByTimeAsync(1400);
  expect(asked).toEqual([]);
  await vi.advanceTimersByTimeAsync(200);
  vi.useRealTimers();
  await vi.waitFor(() =>
    expect([...asked].sort()).toEqual(["form", "list", "record page of contacts"]),
  );
});

test("nothing is fetched ahead for who saves data, or once the page is left", async () => {
  vi.stubGlobal("navigator", { connection: { saveData: true } });
  render(<PagesAhead />);
  await vi.advanceTimersByTimeAsync(5000);
  vi.unstubAllGlobals();
  const { unmount } = render(<PagesAhead />);
  unmount();
  await vi.advanceTimersByTimeAsync(5000);
  expect(asked).toEqual([]);
});
