import type { QueryResult } from "@crm/core/queries";
import {
  type ComponentDefinition,
  type ComponentQuery,
  componentProblems,
  elementsOf,
  fillTemplate,
  pathsIn,
  type Scope,
} from "@crm/core/ui-components/model";

export type Row = Readonly<Record<string, unknown>>;
export interface Answer {
  loading: boolean;
  /** Why the last try gave nothing; `null` in it: no sentence of its own. */
  failed: { message: string | null } | null;
  result: QueryResult | null;
  /** The rows by the names of their columns, as expressions read them. */
  rows: readonly Row[];
}
export interface RunSnapshot {
  inputs: Readonly<Record<string, string | boolean>>;
  answers: Readonly<Record<string, Answer>>;
  /** The chosen row of a table or list, with what tells it from the others. */
  selected: Readonly<Record<string, { id: string; row: Row } | null>>;
  scope: Scope;
}
export type Ask = (query: ComponentQuery, params: Record<string, string>) => Promise<QueryResult>;
type Values = Readonly<Record<string, string | number | boolean | null>>;

const NOTHING: Answer = { loading: false, failed: null, result: null, rows: [] };

/**
 * An opened component: what was typed and chosen, and the answers of its queries. A query that runs
 * by itself runs again when a value it names has changed. Lives outside React.
 */
export class ComponentRun {
  private readonly listeners = new Set<() => void>();
  private readonly asked = new Map<string, string>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly latest = new Map<string, number>();
  /** A draft can have queries that start each other; those wait for a button. */
  private readonly circling: ReadonlySet<string>;
  private running = false;
  private user: Row = {};
  private snap: RunSnapshot;

  constructor(
    readonly definition: ComponentDefinition,
    private readonly given: Values,
    private readonly ask: Ask,
    private readonly failure: (error: unknown) => string | null = () => null,
    user: Row = {},
  ) {
    this.user = user;
    this.circling = new Set(
      componentProblems(definition).flatMap(({ code, name }) => (code === "loop" ? [name] : [])),
    );
    const start = { ...given, user: this.user };
    const inputs = Object.fromEntries(
      elementsOf(definition.design).flatMap(({ element }) => {
        if (element.kind !== "input") return [];
        const text = fillTemplate(element.start, start);
        return [[element.key, element.input === "checkbox" ? text === "true" : text]];
      }),
    );
    this.snap = this.with({
      inputs,
      answers: Object.fromEntries(definition.queries.map(({ name }) => [name, NOTHING])),
      selected: {},
    });
  }

  snapshot = () => this.snap;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private with({ inputs, answers, selected }: Omit<RunSnapshot, "scope">): RunSnapshot {
    const scope: Record<string, unknown> = { user: this.user, ...this.given };
    for (const { element } of elementsOf(this.definition.design)) {
      if (element.kind === "input") scope[element.key] = { value: inputs[element.key] ?? "" };
      if (element.kind === "table" || element.kind === "list")
        scope[element.key] = { selected: selected[element.key]?.row ?? null };
    }
    for (const [name, { rows, loading, failed }] of Object.entries(answers))
      scope[name] = { result: rows, count: rows.length, loading, failed: failed !== null };
    return { inputs, answers, selected, scope };
  }
  private change(next: Partial<Omit<RunSnapshot, "scope">>) {
    this.snap = this.with({ ...this.snap, ...next });
    this.follow();
    for (const listener of this.listeners) listener();
  }

  /** May be called again after `stop`, as a page that is drawn twice does. */
  start() {
    this.running = true;
    const { answers } = this.snap;
    this.change({
      answers: Object.fromEntries(
        this.definition.queries.map(({ name, onLoad }) => [
          name,
          // Those that build on it wait for its answer.
          { ...(answers[name] ?? NOTHING), loading: onLoad && !this.circling.has(name) },
        ]),
      ),
    });
  }
  stop() {
    this.running = false;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.asked.clear();
    for (const { name } of this.definition.queries) this.outdate(name);
  }

  private outdate(name: string): number {
    const turn = (this.latest.get(name) ?? 0) + 1;
    this.latest.set(name, turn);
    return turn;
  }
  private params({ params }: ComponentQuery): Record<string, string> {
    return Object.fromEntries(
      Object.entries(params).map(([name, text]) => [name, fillTemplate(text, this.snap.scope)]),
    );
  }
  private waits({ name, params }: ComponentQuery): boolean {
    return Object.values(params)
      .flatMap(pathsIn)
      .some(([head]) => head !== name && this.snap.answers[String(head)]?.loading);
  }

  /** Runs what has to run after a change. */
  private follow() {
    if (!this.running) return;
    for (const query of this.definition.queries) {
      if (this.circling.has(query.name) || this.waits(query)) continue;
      const key = JSON.stringify(this.params(query));
      const before = this.asked.get(query.name);
      if (before === key) continue;
      this.asked.set(query.name, key);
      const first = before === undefined;
      if (first ? !query.onLoad : query.run !== "auto") continue;
      clearTimeout(this.timers.get(query.name));
      this.timers.set(
        query.name,
        setTimeout(() => void this.run(query.name), first ? 0 : query.delay),
      );
    }
  }

  async run(name: string): Promise<void> {
    const query = this.definition.queries.find((item) => item.name === name);
    if (!query || !this.running) return;
    clearTimeout(this.timers.get(name));
    const turn = this.outdate(name);
    const params = this.params(query);
    const set = (answer: Partial<Answer>, more: Partial<RunSnapshot> = {}) =>
      this.change({
        answers: {
          ...this.snap.answers,
          [name]: { ...(this.snap.answers[name] ?? NOTHING), ...answer },
        },
        ...more,
      });
    set({ loading: true });
    try {
      const result = await this.ask(query, params);
      if (this.latest.get(name) !== turn) return;
      const rows = result.rows.map((row) =>
        Object.fromEntries(result.columns.map(({ key }, index) => [key, row[index] ?? null])),
      );
      // The chosen row belongs to the answer before.
      const shown = elementsOf(this.definition.design).flatMap(({ element }) =>
        element.kind === "table" && element.query === name ? [[element.key, null] as const] : [],
      );
      set(
        { loading: false, failed: null, result, rows },
        { selected: { ...this.snap.selected, ...Object.fromEntries(shown) } },
      );
    } catch (error) {
      if (this.latest.get(name) !== turn) return;
      set({ loading: false, failed: { message: this.failure(error) }, result: null, rows: [] });
    }
  }
  /** Asks again after something changed that no value shows, such as a new record. */
  refresh() {
    for (const query of this.definition.queries)
      if (query.run === "auto" && this.snap.answers[query.name]?.result) void this.run(query.name);
  }

  /** The name of the person can arrive after the component. */
  meet(user: Row) {
    if (user.id === this.user.id && user.name === this.user.name) return;
    this.user = user;
    this.change({});
  }
  set(input: string, value: string | boolean) {
    const kind = elementsOf(this.definition.design).find(
      ({ element }) => element.kind === "input" && element.key === input,
    )?.element;
    if (kind?.kind !== "input") return;
    const next = kind.input === "checkbox" ? value === true || value === "true" : String(value);
    this.change({ inputs: { ...this.snap.inputs, [input]: next } });
  }
  select(key: string, id: string, row: Row) {
    this.change({ selected: { ...this.snap.selected, [key]: { id, row } } });
  }
}
