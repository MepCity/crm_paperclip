import { build, type Draft, field, row, stack } from "@crm/core/canvas/build";
import {
  type CanvasBlock,
  type CanvasDefinition,
  type CanvasStyle,
  type CanvasText,
  emptyDefinition,
  type ListStyle,
} from "@crm/core/canvas/model";
import { readyList } from "@crm/core/canvas/ready-lists";
import { isSystemGiven } from "@crm/core/records";
import { english, turkish } from "@/i18n/catalogs";
import type { ModuleFacts } from "./module-facts";

/** Where the caption of a field stands. */
const ABOVE = "top";

export const READY_PAGES = ["side", "cover", "numbers", "compact"] as const;
export const READY_LISTS = ["plain", "accent"] as const;
export type ReadyId = (typeof READY_PAGES)[number] | (typeof READY_LISTS)[number] | "blank";

type Texts = keyof typeof english.canvas.ready.texts;
const text = (key: Texts): CanvasText => ({
  text: english.canvas.ready.texts[key],
  en: english.canvas.ready.texts[key],
  tr: turkish.canvas.ready.texts[key],
});

const PAGE = { style: { background: "#e9ebee", padding: pad(12) }, gap: 12, maxWidth: null };
function pad(value: number): [number, number, number, number] {
  return [value, value, value, value];
}
const MUTED: CanvasStyle = { fontSize: 12, color: "#5b6478" };
const NAME: CanvasStyle = { fontSize: 22, weight: 700 };

type Facts = Pick<
  ModuleFacts,
  "fields" | "standard" | "nameField" | "cardFields" | "lists" | "actions" | "blocks"
>;

/** Facts in the pieces the ready-made pages are put together from. */
function piecesOf(facts: Facts) {
  const types = new Map(facts.fields.map((item) => [item.apiName, item.dataType]));
  const has = (block: CanvasBlock) => facts.blocks.includes(block);
  const block = (name: CanvasBlock): Draft | null =>
    has(name) ? { type: "block", block: name } : null;
  const labelled = (name: string, label: "top" | "left" = "top") => field(name, { label });
  const long = (name: string) => types.get(name) === "textarea";
  const sections = (columns: number, label: "top" | "left", gap = 14): Draft[] =>
    facts.standard.map(({ title, fields }) => {
      const short = fields.filter((name) => !long(name));
      return {
        type: "section",
        title,
        collapsible: true,
        gap,
        children: [
          short.length
            ? {
                type: "grid" as const,
                columns,
                gap,
                children: short.map((name) => labelled(name, label)),
              }
            : null,
          ...fields.filter(long).map((name) => labelled(name)),
        ],
      };
    });
  const lists: Draft[] = facts.lists.map(({ id }) => ({ type: "related", list: id }));
  const available = new Set(facts.actions.map((action) => action.id));
  const button = (action: string, look: "primary" | "secondary", style?: CanvasStyle) =>
    available.has(action)
      ? ({ type: "button", action, look, ...(style ? { style } : {}) } satisfies Draft)
      : null;
  const key = facts.cardFields.filter((name) => name !== facts.nameField && name !== "Owner");
  return { has, block, labelled, sections, lists, button, key, types };
}

/** The most important fields down the side, everything else next to them. */
function side(facts: Facts): CanvasDefinition {
  const { block, labelled, sections, lists, key } = piecesOf(facts);
  return build(PAGE, [
    block("status"),
    row(
      [
        stack(
          [
            {
              type: "section",
              gap: 14,
              children: [
                row(
                  [
                    { type: "image", image: "record", size: 56, round: true },
                    { type: "block", block: "title", style: { fontSize: 18 } },
                  ],
                  {
                    wrap: false,
                  },
                ),
                block("tags"),
                { type: "line", direction: "horizontal", thickness: 1 },
                ...key.map((name) => labelled(name)),
                { type: "line", direction: "horizontal", thickness: 1 },
                row([
                  { type: "image", image: "owner", size: 32, round: true },
                  field("Owner", { label: ABOVE }),
                ]),
              ],
            },
            block("scores"),
          ],
          { gap: 12, style: { width: { value: 28, unit: "%" } } },
        ),
        stack([...sections(2, "top"), block("lines"), ...lists], { gap: 12 }),
      ],
      { align: "start" },
    ),
  ]);
}

/** A coloured cover with the name and the buttons, the rest in tabs. */
function cover(facts: Facts): CanvasDefinition {
  const { has, block, sections, lists, button, key } = piecesOf(facts);
  const white: CanvasStyle = { color: "#ffffff" };
  const soft: CanvasStyle = { color: "#e0e7ff", fontSize: 12 };
  const tab = (title: Texts, children: (Draft | null)[]): Draft | null =>
    children.some(Boolean) ? { type: "tab", title: text(title), children } : null;
  const glass: CanvasStyle = { background: "#ffffff", color: "#312e81" };
  return build(PAGE, [
    stack(
      [
        row(
          [
            { type: "image", image: "record", size: 64, round: true },
            stack(
              [{ type: "block", block: "title", style: { ...NAME, ...white } }, block("tags")],
              { gap: 4 },
            ),
            row(
              [
                button("send-email", "secondary", glass),
                button("convert", "secondary", glass),
                button("edit", "secondary", glass),
              ],
              {
                gap: 8,
                justify: "end",
                style: { width: { value: 34, unit: "%" } },
              },
            ),
          ],
          { gap: 16 },
        ),
        {
          type: "grid",
          columns: 4,
          gap: 16,
          children: key.slice(0, 4).map((name) =>
            field(name, {
              label: ABOVE,
              labelStyle: soft,
              valueStyle: { ...white, weight: 600 },
            }),
          ),
        },
      ],
      {
        gap: 20,
        style: {
          background: "#3730a3",
          gradient: { from: "#312e81", to: "#4f46e5", angle: 110 },
          color: "#ffffff",
          radius: 10,
          padding: pad(24),
        },
      },
    ),
    block("status"),
    {
      type: "tabs",
      children: [
        tab("details", [...sections(3, "top"), block("lines")]),
        lists.length ? tab("related", lists) : null,
        has("timeline") ? tab("timeline", [block("timeline")]) : null,
        has("feeds") ? tab("feeds", [block("feeds")]) : null,
      ],
    },
  ]);
}

/** Four values at a glance above the details. */
function numbers(facts: Facts): CanvasDefinition {
  const { block, sections, lists, button, key, types } = piecesOf(facts);
  const figures = ["currency", "integer", "percent", "date", "picklist"];
  const all = [...key, ...facts.standard.flatMap((section) => section.fields)];
  const chosen = figures
    .flatMap((type) => [...new Set(all)].filter((name) => types.get(name) === type))
    .slice(0, 4);
  const tints = ["#4f46e5", "#047857", "#b45309", "#be185d"];
  return build(PAGE, [
    {
      type: "section",
      gap: 12,
      children: [
        row([
          stack([{ type: "block", block: "title", style: NAME }, block("tags")]),
          button("edit", "primary"),
          button("clone", "secondary"),
        ]),
      ],
    },
    {
      type: "grid",
      columns: 4,
      gap: 12,
      children: chosen.map(
        (name, index): Draft => ({
          type: "section",
          style: {
            border: { width: 4, line: "solid", color: tints[index] ?? "#4f46e5", side: "left" },
            shadow: "small",
          },
          children: [
            field(name, {
              label: ABOVE,
              labelStyle: { ...MUTED, letterCase: "none" },
              valueStyle: { fontSize: 20, weight: 700 },
            }),
          ],
        }),
      ),
    },
    block("status"),
    ...sections(3, "top"),
    block("lines"),
    ...lists,
  ]);
}

/** As much as possible on one screen. */
function compact(facts: Facts): CanvasDefinition {
  const { block, sections, lists } = piecesOf(facts);
  const dense: CanvasStyle = { fontSize: 13, padding: [10, 14, 10, 14] };
  return build({ style: { background: "#ffffff", padding: pad(4) }, gap: 0, maxWidth: null }, [
    row([{ type: "block", block: "title", style: { fontSize: 17 } }, block("tags")], {
      style: { padding: [8, 14, 8, 14] },
    }),
    block("status"),
    ...sections(3, "left", 6).map(
      (section) =>
        ({
          ...section,
          style: { ...dense, border: { width: 1, line: "solid", color: "#d9deea", side: "top" } },
          titleStyle: { fontSize: 13, color: "#3730a3" },
        }) as Draft,
    ),
    block("lines"),
    ...lists,
  ]);
}

const PAGES = { side, cover, numbers, compact } as const;

export function readyPage(id: ReadyId, facts: Facts): CanvasDefinition {
  return id in PAGES
    ? PAGES[id as keyof typeof PAGES](facts)
    : emptyDefinition({ kind: "detail", listStyle: null });
}

export function readyListOf(id: ReadyId, facts: ModuleFacts, style: ListStyle): CanvasDefinition {
  if (id === "blank") return emptyDefinition({ kind: "list", listStyle: style });
  const made = readyList(
    facts.module,
    style,
    facts.fields.map((item) => item.apiName),
    facts.nameField,
  );
  if (id === "plain") return made;
  return {
    ...made,
    page: {
      ...made.page,
      style: {
        ...made.page.style,
        background: "#f7f8ff",
        border: { width: 4, line: "solid", color: "#5464f2", side: "left" },
      },
      hover: { background: "#eceeff" },
    },
  };
}

/** Starts with the visible fields of the selected layout. */
export function readyLayout(kind: "form" | "print", facts: ModuleFacts): CanvasDefinition {
  const page = emptyDefinition({ kind, listStyle: null }).page;
  const allowed = new Set(
    facts.fields
      .filter((field) =>
        kind === "form"
          ? !isSystemGiven(field) && (field.views.create || field.views.edit)
          : field.views.view,
      )
      .map(({ apiName }) => apiName),
  );
  // Like the standard form and page: two columns, and what is long over the whole width.
  const wide = new Set(
    facts.fields
      .filter((field) => field.dataType === "textarea" || field.subform)
      .map(({ apiName }) => apiName),
  );
  return build(
    page,
    facts.sections
      .filter(({ id }) => id !== "other" || kind === "print")
      .flatMap(({ fields, title }): Draft[] => {
        const chosen = fields.filter((name) => allowed.has(name));
        const short = chosen.filter((name) => !wide.has(name));
        const drawn = (name: string) => field(name, { label: ABOVE });
        return chosen.length
          ? [
              {
                type: "section",
                title,
                children: [
                  short.length
                    ? {
                        type: "grid" as const,
                        columns: 2,
                        gap: 14,
                        children: short.map(drawn),
                      }
                    : null,
                  ...chosen.filter((name) => wide.has(name)).map(drawn),
                ],
              },
            ]
          : [];
      }),
  );
}
