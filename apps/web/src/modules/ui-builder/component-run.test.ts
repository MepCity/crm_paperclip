import { build } from "@crm/core/canvas/build";
import type { QueryResult } from "@crm/core/queries";
import {
  type ComponentDefinition,
  type ComponentQuery,
  emptyComponent,
} from "@crm/core/ui-components/model";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ComponentRun } from "./component-run";
import { elementDraft } from "./templates";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const query = (name: string, more: Partial<ComponentQuery> = {}): ComponentQuery => ({
  ...{ name, query: `Stored_${name}`, params: {}, run: "auto", onLoad: true, delay: 0 },
  ...more,
});
const component = (queries: readonly ComponentQuery[]): ComponentDefinition => ({
  ...emptyComponent(),
  design: build({ gap: 8, maxWidth: null }, [
    elementDraft({
      ...{ kind: "input", key: "search", label: { text: "Search" }, input: "text" },
      ...{ options: [], start: "{{ city }}" },
    }),
    elementDraft({
      ...{ kind: "input", key: "open", label: { text: "Open" }, input: "checkbox" },
      ...{ options: [], start: "true" },
    }),
    elementDraft({ kind: "table", key: "rows", query: "one", columns: [], rows: 10 }),
  ]),
  variables: [{ name: "city", label: "City", type: "text", required: false, sample: "" }],
  queries,
});
const answer = (...names: string[]): QueryResult => ({
  columns: [{ key: "Name", field: null }],
  rows: names.map((name) => [name]),
  more: false,
});
/** A server that answers when the test says so. */
function server() {
  const asked: {
    name: string;
    params: Record<string, string>;
    done: (r: QueryResult) => void;
    fail: (e: Error) => void;
  }[] = [];
  const ask = vi.fn(
    (item: ComponentQuery, params: Record<string, string>) =>
      new Promise<QueryResult>((done, fail) => {
        asked.push({ name: item.name, params, done, fail });
      }),
  );
  return { ask, asked };
}
const settle = () => vi.advanceTimersByTimeAsync(0);

it("starts with its variables and waits after typing before it asks again", async () => {
  const { ask, asked } = server();
  const run = new ComponentRun(
    component([query("one", { params: { text: "{{ search.value }}" }, delay: 300 })]),
    { city: "Ankara" },
    ask,
  );
  expect(run.snapshot().inputs).toEqual({ search: "Ankara", open: true });
  run.start();
  await settle();
  expect(asked.map(({ params }) => params)).toEqual([{ text: "Ankara" }]);
  asked[0]?.done(answer("Ada"));
  await settle();
  expect(run.snapshot().scope.one).toMatchObject({ result: [{ Name: "Ada" }], count: 1 });

  run.set("search", "I");
  await vi.advanceTimersByTimeAsync(200);
  run.set("search", "Iz");
  await vi.advanceTimersByTimeAsync(299);
  expect(ask).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(asked[1]?.params).toEqual({ text: "Iz" });
  // A change of something the query does not name asks nothing.
  run.set("open", false);
  await vi.advanceTimersByTimeAsync(1000);
  expect(ask).toHaveBeenCalledTimes(2);
});

it("keeps the newest answer and lets go of the row that was chosen before", async () => {
  const { ask, asked } = server();
  const run = new ComponentRun(component([query("one")]), {}, ask);
  run.start();
  await settle();
  void run.run("one");
  asked[1]?.done(answer("New"));
  await settle();
  run.select("rows", "0", { Name: "New" });
  expect(run.snapshot().scope.rows).toEqual({ selected: { Name: "New" } });
  asked[0]?.done(answer("Old"));
  await settle();
  expect(run.snapshot().scope).toMatchObject({
    ...{ one: { result: [{ Name: "New" }] }, rows: { selected: { Name: "New" } } },
  });
  run.refresh();
  asked[2]?.done(answer("Third"));
  await settle();
  expect(run.snapshot().scope.rows).toEqual({ selected: null });
});

it("asks a query that builds on another one when that has answered", async () => {
  const { ask, asked } = server();
  const run = new ComponentRun(
    component([
      query("two", { params: { count: "{{ one.count }}" } }),
      query("one"),
      query("later", { run: "event", onLoad: false }),
    ]),
    {},
    ask,
  );
  run.start();
  await settle();
  expect(asked.map(({ name }) => name)).toEqual(["one"]);
  asked[0]?.done(answer("a", "b"));
  await settle();
  expect(asked.slice(1).map(({ name, params }) => [name, params])).toEqual([
    ["two", { count: "2" }],
  ]);
  void run.run("later");
  expect(asked[2]?.name).toBe("later");
});

it("tells why an answer failed, and does not run in circles", async () => {
  const { ask, asked } = server();
  const run = new ComponentRun(
    component([
      query("one"),
      query("x", { params: { a: "{{ y.count }}" } }),
      query("y", { params: { a: "{{ x.count }}" } }),
    ]),
    {},
    ask,
    (error) => (error as Error).message,
  );
  run.start();
  await settle();
  expect(asked.map(({ name }) => name)).toEqual(["one"]);
  asked[0]?.fail(new Error("Closed"));
  await settle();
  expect(run.snapshot().answers.one).toMatchObject({
    loading: false,
    failed: { message: "Closed" },
  });
});

it("rests after it is stopped and can start anew", async () => {
  const { ask, asked } = server();
  const run = new ComponentRun(component([query("one")]), {}, ask);
  run.start();
  run.stop();
  await settle();
  expect(ask).not.toHaveBeenCalled();
  run.start();
  await settle();
  run.stop();
  asked[0]?.done(answer("late"));
  await settle();
  expect(run.snapshot().scope.one).toMatchObject({ count: 0 });
  run.set("nothing", "x");
  expect(run.snapshot().inputs).not.toHaveProperty("nothing");
});
