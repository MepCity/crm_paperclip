import { build } from "@crm/core/canvas/build";
import type { QueryResult } from "@crm/core/queries";
import {
  type ComponentDefinition,
  type ComponentQuery,
  componentProblems,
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

it("asks with the empty value of a query that does not run when the page opens", async () => {
  const asks = (queries: ComponentQuery[]) => {
    const asked: [string, Record<string, string>][] = [];
    const ask = async ({ name }: ComponentQuery, params: Record<string, string>) => {
      asked.push([name, params]);
      return answer("Ada");
    };
    const definition = component(queries);
    expect(componentProblems(definition).filter(({ code }) => code === "loop")).toEqual([]);
    const run = new ComponentRun(definition, {}, ask);
    run.start();
    return { run, asked };
  };
  const event = { run: "event", onLoad: true } as const;
  const a = query("a", { ...event, params: { n: "{{ b.count }}" } });
  const b = query("b", { run: "auto", onLoad: false, params: { n: "{{ a.count }}" } });
  const two = asks([a, b]);
  await vi.advanceTimersByTimeAsync(100);
  expect(two.asked).toEqual([["a", { n: "0" }]]);
  expect(two.run.snapshot().answers.a?.loading).toBe(false);
  // Also through others: "a" waits for nothing of "c", which "b" does not pass on yet.
  const c = query("c", { ...event, params: { n: "{{ a.count }}" } });
  const three = asks([a, { ...b, params: { n: "{{ c.count }}" } }, c]);
  await vi.advanceTimersByTimeAsync(100);
  expect(three.asked.map(([name]) => name)).toEqual(["a", "c"]);
});

it("always comes to rest, whichever queries build on each other", async () => {
  let seed = 7;
  const random = (below: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % below;
  };
  const names = ["one", "two", "three", "four"];
  for (let round = 0; round < 400; round++) {
    const queries = names.slice(0, 2 + random(3)).map((name, _index, all) =>
      query(name, {
        run: random(2) ? "auto" : "event",
        onLoad: random(3) > 0,
        params: Object.fromEntries(
          all.filter(() => !random(3)).map((other) => [other, `{{ ${other}.count }}`]),
        ),
      }),
    );
    let count = 0;
    const ask = vi.fn(async () => answer(...Array.from({ length: ++count }, String)));
    const run = new ComponentRun(component(queries), {}, ask);
    const rests = async (what: string) => {
      ask.mockClear();
      await vi.advanceTimersByTimeAsync(100);
      const waiting = Object.values(run.snapshot().answers).filter(({ loading }) => loading);
      expect(waiting, `${what} ${JSON.stringify(queries)}`).toEqual([]);
      expect(ask.mock.calls.length, `${what} ${JSON.stringify(queries)}`).toBeLessThan(20);
    };
    run.start();
    await rests("start");
    for (const { name } of queries) {
      void run.run(name);
      await rests(name);
    }
    run.refresh();
    await rests("refresh");
    run.stop();
  }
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

const searching = (more: readonly ComponentQuery[] = [], first: Partial<ComponentQuery> = {}) =>
  component([
    query("one", { params: { text: "{{ search.value }}" }, delay: 300, ...first }),
    ...more,
  ]);

it("forgets the chosen row once its query asks for something else, and only that row", async () => {
  const { ask, asked } = server();
  const base = searching([query("other")]);
  const definition = {
    ...base,
    design: build({ gap: 8, maxWidth: null }, [
      elementDraft({
        ...{ kind: "input", key: "search", label: { text: "Search" }, input: "text" },
        ...{ options: [], start: "" },
      }),
      elementDraft({ kind: "table", key: "rows", query: "one", columns: [], rows: 10 }),
      elementDraft({ kind: "table", key: "others", query: "other", columns: [], rows: 10 }),
    ]),
  };
  const run = new ComponentRun(definition, {}, ask);
  run.start();
  await settle();
  asked[0]?.done(answer("Ada"));
  asked[1]?.done(answer("Bo"));
  await settle();
  run.select("rows", "0", { Name: "Ada" });
  run.select("others", "0", { Name: "Bo" });
  run.set("search", "Ali");
  // Neither while it waits to ask, nor after the refusal.
  expect(run.snapshot().selected.rows).toBeNull();
  await vi.advanceTimersByTimeAsync(300);
  asked[2]?.fail(new Error("offline"));
  await settle();
  expect(run.snapshot().scope).toMatchObject({
    ...{ one: { count: 0, failed: true }, rows: { selected: null } },
    others: { selected: { Name: "Bo" } },
  });
});

it("forgets the chosen row when a query that waits for a button is asked and fails", async () => {
  const { ask, asked } = server();
  const run = new ComponentRun(searching([], { run: "event", onLoad: false }), {}, ask);
  run.start();
  void run.run("one");
  asked[0]?.done(answer("Ada"));
  await settle();
  run.select("rows", "0", { Name: "Ada" });
  // The rows on the screen stay the ones that were asked for.
  run.set("search", "Ali");
  expect(run.snapshot().selected.rows?.row).toEqual({ Name: "Ada" });
  void run.run("one");
  expect(run.snapshot().selected.rows).toBeNull();
  // Chosen from the rows that are still on the screen.
  run.select("rows", "0", { Name: "Ada" });
  asked[1]?.fail(new Error("offline"));
  await settle();
  expect(run.snapshot().selected.rows).toBeNull();
});

it.each(["before", "after"])(
  "feeds no query with a late answer (%s it in the list)",
  async (at) => {
    const { ask, asked } = server();
    const one = query("one", { params: { text: "{{ search.value }}" }, delay: 300 });
    const two = query("two", {
      params: { name: "{{ one.result[0].Name }}", text: "{{ search.value }}" },
    });
    const run = new ComponentRun(component(at === "before" ? [two, one] : [one, two]), {}, ask);
    const texts = () => asked.map(({ name, params }) => [name, ...Object.values(params)]);
    run.start();
    run.set("search", "A");
    await vi.advanceTimersByTimeAsync(300);
    expect(texts()).toEqual([["one", "A"]]);
    run.set("search", "B");
    asked[0]?.done(answer("Ada"));
    await vi.advanceTimersByTimeAsync(50);
    expect(run.snapshot().answers.one?.rows).toEqual([]);
    // Back to what was asked before: that answer was let go of, so it is asked anew.
    run.set("search", "A");
    await vi.advanceTimersByTimeAsync(300);
    run.set("search", "C");
    await vi.advanceTimersByTimeAsync(300);
    expect(texts()).toEqual([
      ["one", "A"],
      ["one", "A"],
      ["one", "C"],
    ]);
    // The answers come in the wrong order.
    asked[2]?.done(answer("Cem"));
    await settle();
    asked[1]?.done(answer("Ada"));
    await settle();
    expect(texts().slice(3)).toEqual([["two", "Cem", "C"]]);
    expect(run.snapshot().answers.one?.rows).toEqual([{ Name: "Cem" }]);
  },
);

it("holds a whole chain back until the first query of it has answered anew", async () => {
  const { ask, asked } = server();
  const run = new ComponentRun(
    searching([
      query("two", { params: { a: "{{ one.count }}" } }),
      query("three", { params: { a: "{{ two.count }}", b: "{{ search.value }}" } }),
    ]),
    {},
    ask,
  );
  const names = () => asked.map(({ name }) => name).join(" ");
  run.start();
  await settle();
  asked[0]?.done(answer("a"));
  await settle();
  expect(names()).toBe("one two");
  run.set("search", "x");
  asked[1]?.done(answer("late"));
  await vi.advanceTimersByTimeAsync(300);
  expect(names()).toBe("one two one");
  asked[2]?.done(answer("b"));
  await settle();
  // The same count as before, but its answer was let go of.
  expect(names()).toBe("one two one two");
  asked[3]?.done(answer("c"));
  await settle();
  expect(names()).toBe("one two one two three");
  asked[4]?.done(answer("d"));
  await settle();
  // Told that something changed: each once, in their order.
  run.refresh();
  await settle();
  expect(names()).toBe("one two one two three one");
  asked[5]?.done(answer("e"));
  await settle();
  asked[6]?.done(answer("f"));
  await settle();
  expect(names()).toBe("one two one two three one two three");
});

it("fills start values that name the person when the person arrives, never over typed text", async () => {
  const { ask } = server();
  const input = (key: string, start: string) =>
    elementDraft({
      ...{ kind: "input", key, label: { text: key }, input: "text" },
      ...{ options: [], start },
    });
  const definition = {
    ...component([]),
    design: build({ gap: 8, maxWidth: null }, [
      input("id", "{{ user.id }}"),
      input("name", "{{ user.name }}"),
      input("typed", "{{ user.name }}"),
      input("emptied", "{{ user.name }}"),
    ]),
  };
  const run = new ComponentRun(definition, {}, ask);
  run.meet({ id: "u1", name: "" });
  expect(run.snapshot().inputs).toEqual({ id: "u1", name: "", typed: "", emptied: "" });
  run.set("typed", "Mine");
  run.set("emptied", "x");
  run.set("emptied", "");
  run.meet({ id: "u1", name: "Ada" });
  expect(run.snapshot().inputs).toEqual({ id: "u1", name: "Ada", typed: "Mine", emptied: "" });
});

/** Two queries, the second with what the first gives; a table of each. */
const chained = (second: Partial<ComponentQuery>, between: readonly ComponentQuery[] = []) => {
  const last = between.at(-1)?.name ?? "one";
  return {
    ...component([
      query("one", { params: { text: "{{ search.value }}" }, delay: 300 }),
      ...between,
      query("two", { params: { name: `{{ ${last}.result[0].Name }}` }, ...second }),
    ]),
    design: build({ gap: 8, maxWidth: null }, [
      elementDraft({
        ...{ kind: "input", key: "search", label: { text: "Search" }, input: "text" },
        ...{ options: [], start: "" },
      }),
      elementDraft({ kind: "table", key: "rows", query: "one", columns: [], rows: 10 }),
      elementDraft({ kind: "table", key: "more", query: "two", columns: [], rows: 10 }),
    ]),
  };
};

it.each<[string, Partial<ComponentQuery>, readonly ComponentQuery[]]>([
  ["the query before it", {}, []],
  ["a query two steps before it", {}, [query("mid", { params: { n: "{{ one.count }}" } })]],
  ["the query before it, though a button starts it", { run: "event" }, []],
  ["the row chosen in another table", { params: { id: "{{ rows.selected.Name }}" } }, []],
])("forgets a chosen row while %s is asked anew", async (_, second, between) => {
  const { ask, asked } = server();
  const run = new ComponentRun(chained(second, between), {}, ask);
  const answerAll = async () => {
    for (let at = 0; at < asked.length; at++) {
      asked[at]?.done(answer("Ada"));
      await settle();
    }
  };
  run.start();
  await settle();
  await answerAll();
  run.select("rows", "0", { Name: "Ada" });
  await settle();
  await answerAll();
  run.select("more", "0", { Name: "Old" });
  expect(run.snapshot().scope.more).toEqual({ selected: { Name: "Old" } });

  run.set("search", "Ali");
  expect(run.snapshot().scope.more).toEqual({ selected: null });
  // Chosen from the old rows while the new ones are on their way: over once they are there.
  await vi.advanceTimersByTimeAsync(300);
  run.select("more", "0", { Name: "Old" });
  await answerAll();
  expect(run.snapshot().scope.more).toEqual({ selected: null });
  // Nothing it builds on changes any more: this one stays.
  run.select("more", "0", { Name: "New" });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(run.snapshot().scope.more).toEqual({ selected: { Name: "New" } });
});

const LONGEST_CHAIN = 20;
it("looks at each query once, however many ways lead to it", () => {
  const { ask } = server();
  const queries = Array.from({ length: LONGEST_CHAIN }, (_, at) =>
    query(`q${at}`, {
      onLoad: false,
      params: Object.fromEntries(
        ["a", "b", "c", "d"].map((name) => [name, at ? `{{ q${at - 1}.count }}` : "1"]),
      ),
    }),
  );
  const run = new ComponentRun(component(queries), {}, ask);
  const began = process.cpuUsage().user;
  run.start();
  run.set("search", "Ada");
  // Twenty steps with four ways each took hours.
  expect(process.cpuUsage().user - began).toBeLessThan(1_000_000);
  expect(ask).not.toHaveBeenCalled();
});
