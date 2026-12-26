import { build, type Draft, row } from "@crm/core/canvas/build";
import type { CanvasDefinition, CanvasText } from "@crm/core/canvas/model";
import {
  type ComponentDefinition,
  type ComponentElement,
  emptyComponent,
} from "@crm/core/ui-components/model";
import { english, turkish } from "@/i18n/catalogs";
import type { StoredQueryChoice } from "./types";

type Fresh = keyof typeof english.uiBuilder.fresh;
const text = (key: Fresh, count = ""): CanvasText => {
  const [en, tr] = [english.uiBuilder, turkish.uiBuilder].map(({ fresh }) =>
    fresh[key].replace("{count}", count),
  );
  return { text: en ?? "", en, tr };
};
export const elementDraft = (element: ComponentElement): Draft => ({ type: "element", element });

export type NewElement =
  | "text"
  | "textarea"
  | "number"
  | "date"
  | "checkbox"
  | "select"
  | "table"
  | "list"
  | "button";
export const NEW_ELEMENTS: readonly NewElement[] = [
  ...(["text", "textarea", "number", "date", "checkbox", "select"] as const),
  ...(["table", "list", "button"] as const),
];

/** `input1`, `input2`: the first name nothing has yet. */
export function freeName(start: string, taken: ReadonlySet<string>): string {
  let count = 1;
  while (taken.has(`${start}${count}`)) count += 1;
  return `${start}${count}`;
}
export function freshElement(kind: NewElement, taken: ReadonlySet<string>): Draft {
  if (kind === "button")
    return elementDraft({ kind, label: text("button"), look: "primary", actions: [] });
  if (kind === "table")
    return elementDraft({ kind, key: freeName(kind, taken), query: "", columns: [], rows: 10 });
  if (kind === "list")
    return elementDraft({ kind, key: freeName(kind, taken), module: "", view: null, rows: 10 });
  return elementDraft({
    ...{ kind: "input", key: freeName("input", taken), label: text("input") },
    ...{ input: kind, options: [], start: "" },
  });
}

export const TEMPLATES = ["search", "module", "summary"] as const;
export type TemplateId = (typeof TEMPLATES)[number];

const heading = (key: Fresh): Draft => ({
  ...{ type: "text", content: text(key) },
  style: { fontSize: 18, weight: 600 },
});

/** Something to begin with. A stored query that fits is taken at once; the rest is chosen later. */
export function templateOf(
  id: TemplateId,
  queries: readonly StoredQueryChoice[],
): ComponentDefinition {
  const page = { gap: 12, maxWidth: null };
  if (id === "module")
    return {
      ...emptyComponent(),
      design: build(page, [
        heading("records"),
        elementDraft({ kind: "list", key: "records", module: "", view: null, rows: 10 }),
        row([
          elementDraft({
            ...{ kind: "button", label: text("add"), look: "primary" },
            actions: [{ do: "create", module: "" }],
          }),
        ]),
      ]),
    };
  const search = id === "search";
  const stored = queries.find(({ params }) => (search ? params.length === 1 : !params.length));
  const query = search ? "found" : "answer";
  return {
    ...emptyComponent(),
    design: build(
      page,
      search
        ? [
            heading("search"),
            row(
              [
                elementDraft({
                  ...{ kind: "input", key: "search", label: text("searchFor"), input: "text" },
                  ...{ options: [], start: "" },
                }),
                elementDraft({
                  ...{ kind: "button", label: text("searchButton"), look: "primary" },
                  actions: [{ do: "run", query }],
                }),
              ],
              { align: "end" },
            ),
            elementDraft({ kind: "table", key: "results", query, columns: [], rows: 10 }),
          ]
        : [
            { ...heading("summary") },
            { type: "text", content: text("count", "{{ answer.count }}") },
            elementDraft({ kind: "table", key: "results", query, columns: [], rows: 5 }),
          ],
    ),
    queries: [
      {
        ...{ name: query, query: stored?.apiName ?? "" },
        params: search && stored?.params[0] ? { [stored.params[0]]: "{{ search.value }}" } : {},
        ...{ run: search ? "event" : "auto", onLoad: !search, delay: 0 },
      },
    ],
  };
}

/** Old ready designs could store the light theme's ink and paper as literal colors. */
export function themedComponentDesign({
  design,
  explicitColors,
}: ComponentDefinition): CanvasDefinition {
  if (explicitColors) return design;
  const [first, second] = design.root;
  const title = first === undefined ? undefined : design.nodes[first];
  if (title?.type !== "text") return design;
  const starter = (["records", "search", "summary"] as const).find(
    (key) => title.content.text === text(key).text,
  );
  if (!starter || title.style?.fontSize !== 18 || title.style.weight !== 600) return design;

  const counter = second === undefined ? undefined : design.nodes[second];
  const texts = [title];
  if (
    starter === "summary" &&
    counter?.type === "text" &&
    counter.content.text === text("count", "{{ answer.count }}").text
  ) {
    texts.push(counter);
  }
  const oldInk = texts.filter(({ style }) => style?.color === "#313949");
  const oldPaper = design.page.style?.background === "#ffffff" && !design.page.style.gradient;
  if (!oldInk.length && !oldPaper) return design;
  return {
    ...design,
    page: oldPaper
      ? { ...design.page, style: { ...design.page.style, background: undefined } }
      : design.page,
    nodes: {
      ...design.nodes,
      ...Object.fromEntries(
        oldInk.map((part) => [part.id, { ...part, style: { ...part.style, color: undefined } }]),
      ),
    },
  };
}
