import { z } from "zod";
import type { CanvasDefinition, CanvasPart, CanvasText, PartOf } from "../canvas/model";
import { emptyDefinition, type SheetKind, treeProblem } from "../canvas/model";
import {
  definitionSchema,
  ELEMENT_KEY,
  type elementActionSchema,
  type elementSchema,
} from "../canvas/schema";
import { API_NAME } from "../kiosks/model";
import { WEB_TAB_FOLDERS, webAddress } from "../web-tabs/model";
import { ExpressionError, parseTemplate, pathsIn } from "./expressions";

export { INPUT_KINDS } from "../canvas/schema";
export { API_NAME, apiNameOf } from "../kiosks/model";
export * from "./expressions";
export { WEB_TAB_FOLDERS };

/**
 * An interface component: a sheet of the page designer (ADR 0029) with inputs, tables and buttons,
 * and the stored queries that feed them. It is data of this shape and nothing else (ADR 0041).
 * Shared with the browser.
 */
export const UI_COMPONENT_LIMITS = {
  components: 200,
  name: 100,
  description: 1000,
  note: 500,
  versions: 30,
  queries: 20,
  variables: 20,
  params: 20,
  delay: 5000,
  bytes: 512 * 1024,
  /** Places one component opens from. */
  places: 50,
  title: 50,
} as const;
export const COMPONENT_SHEET: SheetKind = { kind: "component", listStyle: null };

const key = z.string().regex(ELEMENT_KEY);
const template = z.string().max(2000);
export const VARIABLE_TYPES = ["text", "number", "date", "boolean"] as const;
const variableSchema = z
  .object({
    name: key,
    label: z.string().trim().min(1).max(80),
    type: z.enum(VARIABLE_TYPES),
    required: z.boolean(),
    /** What the builder uses for it while somebody tries the component. */
    sample: z.string().max(500),
  })
  .strict();
const querySchema = z
  .object({
    name: key,
    /** API name of a stored query; empty while nobody has chosen one. */
    query: z.union([z.string().regex(API_NAME), z.literal("")]),
    params: z
      .record(z.string().min(1).max(100), template)
      .refine((params) => Object.keys(params).length <= UI_COMPONENT_LIMITS.params),
    /** `auto` runs at once and whenever a value it names changes, `event` when a button asks. */
    run: z.enum(["auto", "event"]),
    onLoad: z.boolean(),
    delay: z.number().int().min(0).max(UI_COMPONENT_LIMITS.delay),
  })
  .strict();
export const componentDefinitionSchema = z
  .object({
    version: z.literal(1),
    design: definitionSchema,
    explicitColors: z.literal(true).optional(),
    variables: z.array(variableSchema).max(UI_COMPONENT_LIMITS.variables),
    queries: z.array(querySchema).max(UI_COMPONENT_LIMITS.queries),
  })
  .strict()
  .refine(
    ({ design }) => design.rules.length === 0 && treeProblem(design, COMPONENT_SHEET) === null,
  );

export type ComponentVariable = z.infer<typeof variableSchema>;
export type ComponentQuery = z.infer<typeof querySchema>;
export type ComponentElement = z.infer<typeof elementSchema>;
export type ElementOf<K extends ComponentElement["kind"]> = Extract<ComponentElement, { kind: K }>;
export type ElementAction = z.infer<typeof elementActionSchema>;
export interface ComponentDefinition {
  version: 1;
  design: CanvasDefinition;
  /** Present once the editor records only colors the author actually chose. */
  explicitColors?: true;
  variables: readonly ComponentVariable[];
  queries: readonly ComponentQuery[];
}
export const emptyComponent = (): ComponentDefinition => ({
  version: 1,
  explicitColors: true,
  design: { ...emptyDefinition(COMPONENT_SHEET), page: { gap: 12, maxWidth: null } },
  variables: [],
  queries: [],
});

export const componentHeadSchema = z.object({
  name: z.string().trim().min(1).max(UI_COMPONENT_LIMITS.name),
  description: z.string().trim().max(UI_COMPONENT_LIMITS.description),
});
export const createComponentSchema = componentHeadSchema.extend({
  apiName: z.string().trim().regex(API_NAME),
});
export type ComponentHead = z.infer<typeof componentHeadSchema>;
export type CreateComponentInput = z.infer<typeof createComponentSchema>;

/** What a variable gets where the component opens: a typed text, or a field of the record. */
export const argumentsSchema = z
  .record(
    key,
    z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("text"), text: z.string().max(500) }).strict(),
      z.object({ kind: z.literal("field"), field: z.string().regex(/^\w{1,100}$/) }).strict(),
    ]),
  )
  .refine((all) => Object.keys(all).length <= UI_COMPONENT_LIMITS.variables);
export type ComponentArguments = z.infer<typeof argumentsSchema>;
export type ComponentArgument = ComponentArguments[string];

const title = z.string().trim().min(1).max(UI_COMPONENT_LIMITS.title);
/** Administrators see every place and need not be listed. */
const profileIds = z.array(z.uuid()).max(500);
export const componentPlaceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("record"),
    target: z.string().regex(/^\w{1,100}$/),
    title,
    arguments: argumentsSchema,
    profileIds,
  }),
  z.object({
    kind: z.literal("tab"),
    target: z.enum(WEB_TAB_FOLDERS),
    title,
    arguments: argumentsSchema,
    profileIds,
  }),
]);
export type ComponentPlaceInput = z.infer<typeof componentPlaceSchema>;
export type ComponentPlace = ComponentPlaceInput & { id: string; componentId: string };
export interface ComponentUse {
  kind: ComponentPlace["kind"] | "button" | "web_tab";
  title: string;
}

export interface UiComponent extends CreateComponentInput {
  id: string;
  draft: ComponentDefinition | null;
  published: ComponentDefinition | null;
  version: number;
  revision: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}
export interface ComponentVersion {
  version: number;
  note: string;
  publishedBy: string;
  publishedAt: string;
}
export type ComponentStatus = "draft" | "changed" | "published";
export const componentStatus = (component: {
  draft: unknown;
  published: unknown;
}): ComponentStatus => (!component.published ? "draft" : component.draft ? "changed" : "published");

/** A part that shows or asks for something, with its element. */
export const elementsOf = (design: Pick<CanvasDefinition, "nodes">): PartOf<"element">[] =>
  Object.values(design.nodes).filter((part) => part.type === "element");

/** Names every component knows besides its own. */
export const BUILT_IN_NAMES = ["user"] as const;

/** Names expressions can use, and what each stands for. */
export function namesOf(definition: ComponentDefinition) {
  return [
    ...elementsOf(definition.design).flatMap(({ id, element }) =>
      element.kind === "button" ? [] : [{ name: element.key, kind: element.kind, part: id }],
    ),
    ...definition.queries.map(({ name }) => ({ name, kind: "query" as const, part: null })),
    ...definition.variables.map(({ name }) => ({ name, kind: "variable" as const, part: null })),
  ];
}

const textsOf = (text: CanvasText | undefined): string[] =>
  text ? [text.text, text.tr ?? "", text.en ?? ""].filter(Boolean) : [];
function actionTexts(action: ElementAction): string[] {
  switch (action.do) {
    case "set":
      return [action.value];
    case "message":
      return [action.text];
    case "record":
      return [action.record];
    case "link":
      return [action.address];
    default:
      return [];
  }
}
/** Every text of a part that can hold an expression. */
export function templatesOf(part: CanvasPart): string[] {
  if (part.type === "text") return textsOf(part.content);
  if (part.type !== "element") return [];
  const { element } = part;
  if (element.kind === "input") return [element.start];
  return element.kind === "button" ? element.actions.flatMap(actionTexts) : [];
}

export type ComponentProblemCode =
  | "empty"
  | "nameTaken"
  | "unknownName"
  | "badExpression"
  | "noQuery"
  | "noModule"
  | "noInput"
  | "noAction"
  | "noOptions"
  | "loop"
  | "address";
export interface ComponentProblem {
  code: ComponentProblemCode;
  /** The name, expression or query it is about. */
  name: string;
  /** Part of the sheet to open; null for a query or a variable. */
  part: string | null;
}

/** What keeps a component from being published. The builder shows the same list. */
export function componentProblems(definition: ComponentDefinition): ComponentProblem[] {
  const { design, queries } = definition;
  const problems: ComponentProblem[] = [];
  const add = (code: ComponentProblemCode, name: string, part: string | null = null) =>
    problems.push({ code, name, part });
  if (!design.root.length) add("empty", "");
  const names = new Set<string>(BUILT_IN_NAMES);
  for (const { name, part } of namesOf(definition)) {
    if (names.has(name)) add("nameTaken", name, part);
    names.add(name);
  }
  const queryNames = new Set(queries.map(({ name }) => name));
  const inputs = new Set(
    elementsOf(design).flatMap(({ element }) => (element.kind === "input" ? [element.key] : [])),
  );
  const check = (text: string, part: string | null) => {
    try {
      parseTemplate(text);
    } catch (error) {
      if (!(error instanceof ExpressionError)) throw error;
      add("badExpression", error.found, part);
      return;
    }
    for (const [head] of pathsIn(text))
      if (!names.has(String(head))) add("unknownName", String(head), part);
  };
  for (const part of Object.values(design.nodes)) {
    for (const text of templatesOf(part)) check(text, part.id);
    if (part.type !== "element") continue;
    const { element } = part;
    if (element.kind === "table" && !queryNames.has(element.query))
      add("noQuery", element.key, part.id);
    if (element.kind === "list" && !element.module) add("noModule", element.key, part.id);
    if (element.kind === "input" && element.input === "select" && !element.options.length)
      add("noOptions", element.key, part.id);
    if (element.kind !== "button") continue;
    if (!element.actions.length) add("noAction", element.label.text, part.id);
    for (const action of element.actions) {
      if (action.do === "run" && !queryNames.has(action.query))
        add("noQuery", element.label.text, part.id);
      if (action.do === "set" && !inputs.has(action.input))
        add("noInput", element.label.text, part.id);
      if ((action.do === "create" || action.do === "record") && !action.module)
        add("noModule", element.label.text, part.id);
      if (action.do === "link" && !action.address.includes("{{") && !webAddress(action.address))
        add("address", element.label.text, part.id);
    }
  }
  for (const query of queries) {
    if (!query.query) add("noQuery", query.name);
    for (const text of Object.values(query.params)) check(text, null);
  }
  for (const name of loops(queries)) add("loop", name);
  return problems;
}

/**
 * Queries that build on each other in a circle: those that each ask anew whenever another one has
 * answered would never come to rest, and those that run when the page opens would each wait for the
 * first answer of the other. One that waits for neither has its empty value at first and breaks a
 * circle.
 */
function loops(queries: readonly ComponentQuery[]): string[] {
  const circles = (among: readonly ComponentQuery[]) => {
    const heads = new Map(
      among.map(({ name, run, params }) => [
        name,
        Object.values(params)
          .flatMap((text) => pathsIn(text).map(([head]) => String(head)))
          // A button that goes on from its own last answer waits for nothing.
          .filter((head) => head !== name || run === "auto"),
      ]),
    );
    return [...heads].flatMap(([name, first]) => {
      const seen = new Set(first);
      for (const at of seen) for (const next of heads.get(at) ?? []) seen.add(next);
      return seen.has(name) ? [name] : [];
    });
  };
  const restless = new Set(circles(queries.filter(({ run }) => run === "auto")));
  // Those wait for a button, so they keep nobody waiting.
  const waiting = new Set(
    circles(queries.filter(({ name, onLoad }) => onLoad && !restless.has(name))),
  );
  return queries.flatMap(({ name }) => (restless.has(name) || waiting.has(name) ? [name] : []));
}

/** The same text for the same data, whatever order the database keeps its keys in. */
export const stableText = (value: unknown): string =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );

export interface ComponentChange {
  what: "part" | "query" | "variable" | "layout";
  how: "added" | "changed" | "removed";
  name: string;
}
/** What publishing would change. Parts are compared by id, so a moved part is a new layout. */
export function componentChanges(
  before: ComponentDefinition | null,
  after: ComponentDefinition,
  nameOf: (part: CanvasPart) => string,
): ComponentChange[] {
  const changes: ComponentChange[] = [];
  const compare = <T>(
    what: ComponentChange["what"],
    old: ReadonlyMap<string, T>,
    now: ReadonlyMap<string, T>,
    name: (item: T) => string,
    plain: (item: T) => unknown = (item) => item,
  ) => {
    const same = (a: T, b: T) => stableText(plain(a)) === stableText(plain(b));
    for (const [id, item] of now) {
      const was = old.get(id);
      if (was === undefined) changes.push({ what, how: "added", name: name(item) });
      else if (!same(was, item)) changes.push({ what, how: "changed", name: name(item) });
    }
    for (const [id, item] of old)
      if (!now.has(id)) changes.push({ what, how: "removed", name: name(item) });
  };
  const byName = <T extends { name: string }>(items: readonly T[]) =>
    new Map(items.map((item) => [item.name, item]));
  const { design, queries, variables } = before ?? emptyComponent();
  compare(
    "part",
    new Map(Object.entries(design.nodes)),
    new Map(Object.entries(after.design.nodes)),
    nameOf,
    (part) => ("children" in part ? { ...part, children: null } : part),
  );
  compare("query", byName(queries), byName(after.queries), ({ name }) => name);
  compare("variable", byName(variables), byName(after.variables), ({ name }) => name);
  const order = ({ root, nodes, page }: CanvasDefinition) =>
    stableText([
      page,
      root,
      Object.values(nodes)
        .filter((part) => "children" in part)
        .map((part) => [part.id, "children" in part && part.children])
        .sort(([one], [other]) => (String(one) < String(other) ? -1 : 1)),
    ]);
  if (before && order(design) !== order(after.design))
    changes.push({ what: "layout", how: "changed", name: "" });
  return changes;
}

/** Texts of a place or a button as the types the variables have. */
export function argumentValues(
  variables: readonly ComponentVariable[],
  texts: Readonly<Record<string, string>>,
): Record<string, string | number | boolean | null> {
  return Object.fromEntries(
    variables.map(({ name, type }) => {
      const text = Object.hasOwn(texts, name) ? (texts[name] ?? "").trim() : "";
      if (!text) return [name, null];
      if (type === "number") return [name, Number.isFinite(Number(text)) ? Number(text) : null];
      if (type === "boolean") return [name, text === "true"];
      return [name, text];
    }),
  );
}

/** Variables that must have a value where the component opens and have none. */
export const missingArguments = (
  variables: readonly ComponentVariable[],
  given: ComponentArguments,
): ComponentVariable[] =>
  variables.filter(({ name, required }) => {
    const value = Object.hasOwn(given, name) ? given[name] : undefined;
    return required && !(value && (value.kind === "field" || value.text.trim()));
  });

/** What a person's browser gets: the published design, without who may see it. */
export interface OpenedComponent {
  name: string;
  definition: ComponentDefinition;
  arguments: Readonly<Record<string, string | number | boolean | null>>;
}
/** How a component was opened; the server checks the way again at every query. */
export const openedFromSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("place"), id: z.uuid() }),
  z.object({ kind: z.literal("web_tab"), id: z.uuid() }),
  z.object({
    kind: z.literal("button"),
    module: z.string().regex(/^\w{1,100}$/),
    id: z.uuid(),
  }),
  /** The builder trying what it has on the screen. */
  z.object({ kind: z.literal("trial"), id: z.uuid() }),
]);
export type OpenedFrom = z.infer<typeof openedFromSchema>;
