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

/** Asked with values that no longer count, whatever they come to be. */
const ANEW = "";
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
  /** Inputs somebody or an action has filled; their start value is over. */
  private readonly filled = new Set<string>();
  /** A draft can have queries that start each other; those wait for a button. */
  private readonly circling: ReadonlySet<string>;
  /** Every query one builds on, directly or through others and the rows chosen from them. */
  private readonly below: ReadonlyMap<string, readonly ComponentQuery[]>;
  /** The queries it names itself. */
  private readonly named: ReadonlyMap<string, readonly ComponentQuery[]>;
  /** The query each table shows. */
  private readonly shownBy: ReadonlyMap<string, ComponentQuery>;
  /** What the query of a table stood on when a row was chosen from it. */
  private readonly chosenFrom = new Map<string, string>();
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
    const named = new Map(definition.queries.map((query) => [query.name, query]));
    this.shownBy = new Map(
      elementsOf(definition.design).flatMap(({ element }) => {
        if (element.kind !== "table") return [];
        const query = named.get(element.query);
        return query ? [[element.key, query] as const] : [];
      }),
    );
    const heads = new Map(
      definition.queries.map(({ name, params }) => [
        name,
        [
          ...new Set(
            Object.values(params).flatMap((text) => pathsIn(text).map(([head]) => String(head))),
          ),
        ],
      ]),
    );
    this.below = this.reached((name) =>
      (heads.get(name) ?? []).flatMap((head) => named.get(head) ?? this.shownBy.get(head) ?? []),
    );
    this.named = new Map(
      [...heads].map(([name, its]) => [name, its.flatMap((head) => named.get(head) ?? [])]),
    );
    this.snap = this.with({
      inputs: this.startValues(),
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

  /** What the inputs nobody has filled yet begin with. */
  private startValues(): Record<string, string | boolean> {
    const scope = { ...this.given, user: this.user };
    return Object.fromEntries(
      elementsOf(this.definition.design).flatMap(({ element }) => {
        if (element.kind !== "input" || this.filled.has(element.key)) return [];
        const text = fillTemplate(element.start, scope);
        return [[element.key, element.input === "checkbox" ? text === "true" : text]];
      }),
    );
  }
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
    // A row that is let go of can be what another query is asked with.
    do this.follow();
    while (this.released());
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
  /** For every query the others that `next` leads to, each of them once. */
  private reached(
    next: (name: string) => readonly ComponentQuery[],
  ): ReadonlyMap<string, readonly ComponentQuery[]> {
    return new Map(
      this.definition.queries.map(({ name }) => {
        const found = new Set<ComponentQuery>();
        const from = [name];
        for (const at of from)
          for (const query of next(at)) {
            if (query.name === name || found.has(query)) continue;
            found.add(query);
            from.push(query.name);
          }
        return [name, [...found]] as const;
      }),
    );
  }
  /**
   * Whether a query asks anew when one that it builds on has answered. One that a button starts
   * keeps its answer, and one that does not run when the page opens has its empty value until
   * something changes after that: nothing waits for what is behind them.
   */
  private passesOn({ name, run, onLoad }: ComponentQuery): boolean {
    return run === "auto" && !this.circling.has(name) && (onLoad || this.asked.has(name));
  }
  /** Whether a query this one builds on, directly or through others, has yet to answer. */
  private waits({ name }: ComponentQuery): boolean {
    const seen = new Set([name]);
    for (const at of seen)
      for (const query of this.named.get(at) ?? []) {
        if (seen.has(query.name)) continue;
        if (this.snap.answers[query.name]?.loading) return true;
        if (this.passesOn(query)) seen.add(query.name);
      }
    return false;
  }
  /**
   * What the rows of a query stand on: which answer it shows and what it and the queries below it
   * are asked with. The rows of a query that a button starts stay the ones that were asked for,
   * whatever is typed since.
   */
  private basis(query: ComponentQuery): string {
    return JSON.stringify(
      [query, ...(this.below.get(query.name) ?? [])].map((one) => [
        this.latest.get(one.name) ?? 0,
        this.snap.answers[one.name]?.loading,
        one.run === "auto" ? this.params(one) : null,
      ]),
    );
  }
  /** Lets go of the rows whose table shows, or is about to show, something else. */
  private released(): boolean {
    const gone = Object.entries(this.snap.selected).filter(([key, chosen]) => {
      const query = chosen && this.shownBy.get(key);
      return query && this.chosenFrom.get(key) !== this.basis(query);
    });
    if (!gone.length) return false;
    const none = Object.fromEntries(gone.map(([key]) => [key, null]));
    this.snap = this.with({ ...this.snap, selected: { ...this.snap.selected, ...none } });
    return true;
  }
  /** From here on an answer still under way counts for nothing. */
  private hold(name: string) {
    this.outdate(name);
    clearTimeout(this.timers.get(name));
    const answer = this.snap.answers[name] ?? NOTHING;
    this.snap = this.with({
      ...this.snap,
      answers: { ...this.snap.answers, [name]: { ...answer, loading: true } },
    });
  }

  /** Runs what has to run after a change; one query that has to can concern those before it. */
  private follow() {
    if (!this.running) return;
    while (this.definition.queries.filter((query) => this.followed(query)).length);
  }
  /** Whether the query was told to run, or to ask anew once those it builds on have answered. */
  private followed(query: ComponentQuery): boolean {
    const { name } = query;
    if (this.circling.has(name)) return false;
    const before = this.asked.get(name);
    if (this.waits(query)) {
      const underWay = before && this.snap.answers[name]?.loading;
      if (query.run !== "auto" || !underWay) return false;
      this.asked.set(name, ANEW);
      this.hold(name);
      return true;
    }
    const key = JSON.stringify(this.params(query));
    if (before === key) return false;
    this.asked.set(name, key);
    const first = before === undefined;
    if (first ? !query.onLoad : query.run !== "auto") return false;
    this.hold(name);
    this.timers.set(
      name,
      setTimeout(() => void this.run(name), first ? 0 : query.delay),
    );
    return true;
  }

  async run(name: string): Promise<void> {
    const query = this.definition.queries.find((item) => item.name === name);
    if (!query || !this.running) return;
    clearTimeout(this.timers.get(name));
    const turn = this.outdate(name);
    const params = this.params(query);
    if (this.asked.has(name)) this.asked.set(name, JSON.stringify(params));
    const set = (answer: Partial<Answer>) =>
      this.change({
        answers: {
          ...this.snap.answers,
          [name]: { ...(this.snap.answers[name] ?? NOTHING), ...answer },
        },
      });
    set({ loading: true });
    try {
      const result = await this.ask(query, params);
      if (this.latest.get(name) !== turn) return;
      const rows = result.rows.map((row) =>
        Object.fromEntries(result.columns.map(({ key }, index) => [key, row[index] ?? null])),
      );
      set({ loading: false, failed: null, result, rows });
    } catch (error) {
      if (this.latest.get(name) !== turn) return;
      set({ loading: false, failed: { message: this.failure(error) }, result: null, rows: [] });
    }
  }
  /** Asks again after something changed that no value shows, such as a new record. */
  refresh() {
    const again = this.definition.queries.filter(
      ({ name, run }) => run === "auto" && this.snap.answers[name]?.result,
    );
    for (const { name } of again) {
      this.asked.set(name, ANEW);
      this.hold(name);
    }
    // Those that build on another one follow when it has answered.
    const first = again.filter((query) => this.circling.has(query.name) || !this.waits(query));
    for (const { name } of first) void this.run(name);
  }

  /** The person can arrive after the component; start values that name them follow. */
  meet(user: Row) {
    if (user.id === this.user.id && user.name === this.user.name) return;
    this.user = user;
    this.change({ inputs: { ...this.snap.inputs, ...this.startValues() } });
  }
  set(input: string, value: string | boolean) {
    const kind = elementsOf(this.definition.design).find(
      ({ element }) => element.kind === "input" && element.key === input,
    )?.element;
    if (kind?.kind !== "input") return;
    const next = kind.input === "checkbox" ? value === true || value === "true" : String(value);
    this.filled.add(input);
    this.change({ inputs: { ...this.snap.inputs, [input]: next } });
  }
  select(key: string, id: string, row: Row) {
    const query = this.shownBy.get(key);
    if (query) this.chosenFrom.set(key, this.basis(query));
    this.change({ selected: { ...this.snap.selected, [key]: { id, row } } });
  }
}
