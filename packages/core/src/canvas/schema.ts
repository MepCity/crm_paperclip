import { z } from "zod";
import { homeComponentSchema, isHomeLink } from "../home-pages/model";
import { CANVAS_BLOCKS, CANVAS_ICONS, CANVAS_LIMITS, FIELD_STATES } from "./model";

import { LABEL_SHEETS } from "./print";

const int = (min: number, max: number) => z.number().int().min(min).max(max);
const colour = z.string().regex(/^#[0-9a-f]{6}$/i);
/** Starts with a letter no built-in object property starts with, so an id is safe as a key. */
export const PART_ID = /^p[a-z0-9]{1,15}$/;
const id = z.string().regex(PART_ID);
const reference = z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,99}$/);
const four = (max: number) => z.tuple([int(0, max), int(0, max), int(0, max), int(0, max)]);

export const styleSchema = z
  .object({
    fontSize: int(8, 72),
    weight: z.union([z.literal(400), z.literal(500), z.literal(600), z.literal(700)]),
    color: colour,
    italic: z.boolean(),
    underline: z.boolean(),
    strike: z.boolean(),
    letterCase: z.enum(["none", "upper", "lower"]),
    align: z.enum(["left", "center", "right"]),
    lineHeight: z.number().min(1).max(3),
    background: colour,
    gradient: z.object({ from: colour, to: colour, angle: int(0, 360) }).strict(),
    border: z
      .object({
        width: int(1, 12),
        line: z.enum(["solid", "dashed", "dotted"]),
        color: colour,
        side: z.enum(["all", "top", "right", "bottom", "left"]),
      })
      .strict(),
    radius: int(0, 100),
    shadow: z.enum(["none", "small", "medium", "large"]),
    /** Top, right, bottom, left. */
    padding: four(120),
    margin: four(120),
    width: z.object({ value: int(5, 2000), unit: z.enum(["%", "px"]) }).strict(),
    minHeight: int(0, 2000),
  })
  .partial()
  .strict();

/** A text somebody typed; the two languages are optional and win over the plain one. */
export const textSchema = z
  .object({
    text: z.string().max(CANVAS_LIMITS.text),
    tr: z.string().max(CANVAS_LIMITS.text).optional(),
    en: z.string().max(CANVAS_LIMITS.text).optional(),
  })
  .strict();

const base = {
  id,
  /** For the administrator only; never sent to a viewer. */
  name: z.string().trim().max(60).optional(),
  style: styleSchema.optional(),
  hidden: z.literal(true).optional(),
};
const children = z.array(id).max(CANVAS_LIMITS.parts);
const gap = int(0, 80);
const columns = int(1, 6);

/** What the parts of an interface component are called in its expressions. */
export const ELEMENT_KEY = /^[a-z][A-Za-z0-9_]{0,29}$/;
const key = z.string().regex(ELEMENT_KEY);
/** A text that can hold expressions: `{{ search.value }}`. */
const template = z.string().max(CANVAS_LIMITS.text);
const moduleName = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,99}$/);
/** Empty while nobody has chosen yet; publishing asks for it. */
const choice = <T extends z.ZodType>(schema: T) => z.union([schema, z.literal("")]);

export const elementActionSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("run"), query: choice(key) }).strict(),
  z.object({ do: z.literal("set"), input: choice(key), value: template }).strict(),
  z.object({ do: z.literal("message"), text: template }).strict(),
  z.object({ do: z.literal("create"), module: choice(moduleName) }).strict(),
  z.object({ do: z.literal("record"), module: choice(moduleName), record: template }).strict(),
  z.object({ do: z.literal("link"), address: template }).strict(),
  z.object({ do: z.literal("close") }).strict(),
]);
export const INPUT_KINDS = ["text", "textarea", "number", "date", "checkbox", "select"] as const;
/** Parts that only an interface component has: they hold values and show answers of queries. */
export const elementSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("input"),
      key,
      label: textSchema,
      input: z.enum(INPUT_KINDS),
      options: z.array(z.string().trim().min(1).max(120)).max(100),
      start: template,
    })
    .strict(),
  z
    .object({
      kind: z.literal("table"),
      key,
      query: choice(key),
      /** None shows every column of the answer. */
      columns: z
        .array(z.object({ field: z.string().min(1).max(200), title: textSchema }).strict())
        .max(20),
      rows: int(1, 100),
      empty: textSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("list"),
      key,
      module: choice(moduleName),
      /** Null is the view the module opens with. */
      view: z.string().min(1).max(100).nullable(),
      rows: int(1, 50),
    })
    .strict(),
  z
    .object({
      kind: z.literal("button"),
      label: textSchema,
      look: z.enum(["primary", "secondary", "link"]),
      icon: z.enum(CANVAS_ICONS).optional(),
      actions: z.array(elementActionSchema).max(5),
    })
    .strict(),
]);

export const partSchemas = {
  section: z
    .object({
      ...base,
      type: z.literal("section"),
      title: textSchema.optional(),
      titleStyle: styleSchema.optional(),
      collapsible: z.literal(true).optional(),
      gap: gap.optional(),
      children,
    })
    .strict(),
  box: z
    .object({
      ...base,
      type: z.literal("box"),
      direction: z.enum(["row", "column"]),
      gap,
      align: z.enum(["start", "center", "end", "stretch"]),
      justify: z.enum(["start", "center", "end", "between"]),
      wrap: z.boolean(),
      children,
    })
    .strict(),
  grid: z.object({ ...base, type: z.literal("grid"), columns, gap, children }).strict(),
  table: z.object({ ...base, type: z.literal("table"), columns, children }).strict(),
  tabs: z.object({ ...base, type: z.literal("tabs"), children }).strict(),
  tab: z.object({ ...base, type: z.literal("tab"), title: textSchema, children }).strict(),
  column: z
    .object({
      ...base,
      type: z.literal("column"),
      title: textSchema.optional(),
      titleStyle: styleSchema.optional(),
      sticky: z.literal(true).optional(),
      children,
    })
    .strict(),
  field: z
    .object({
      ...base,
      type: z.literal("field"),
      field: reference,
      label: z.enum(["left", "top", "right", "bottom", "none"]),
      caption: textSchema.optional(),
      icon: z.enum(CANVAS_ICONS).optional(),
      labelStyle: styleSchema.optional(),
      valueStyle: styleSchema.optional(),
      states: z.partialRecord(z.enum(FIELD_STATES), styleSchema).optional(),
    })
    .strict(),
  text: z.object({ ...base, type: z.literal("text"), content: textSchema }).strict(),
  icon: z
    .object({ ...base, type: z.literal("icon"), icon: z.enum(CANVAS_ICONS), size: int(8, 96) })
    .strict(),
  image: z
    .object({
      ...base,
      type: z.literal("image"),
      image: z.enum(["record", "owner"]),
      source: z.string().max(2000).refine(isHomeLink).optional(),
      alt: textSchema.optional(),
      size: int(16, 240),
      round: z.boolean(),
    })
    .strict(),
  line: z
    .object({
      ...base,
      type: z.literal("line"),
      direction: z.enum(["horizontal", "vertical"]),
      thickness: int(1, 12),
    })
    .strict(),
  button: z
    .object({
      ...base,
      type: z.literal("button"),
      action: reference,
      href: z.string().max(2000).refine(isHomeLink).optional(),
      caption: textSchema.optional(),
      look: z.enum(["primary", "secondary", "link"]),
      icon: z.enum(CANVAS_ICONS).optional(),
    })
    .strict(),
  related: z.object({ ...base, type: z.literal("related"), list: reference }).strict(),
  block: z.object({ ...base, type: z.literal("block"), block: z.enum(CANVAS_BLOCKS) }).strict(),
  homeComponent: z
    .object({ ...base, type: z.literal("homeComponent"), component: homeComponentSchema })
    .strict(),
  element: z.object({ ...base, type: z.literal("element"), element: elementSchema }).strict(),
} as const;

export const partSchema = z.discriminatedUnion("type", [
  partSchemas.section,
  partSchemas.box,
  partSchemas.grid,
  partSchemas.table,
  partSchemas.tabs,
  partSchemas.tab,
  partSchemas.column,
  partSchemas.field,
  partSchemas.text,
  partSchemas.icon,
  partSchemas.image,
  partSchemas.line,
  partSchemas.button,
  partSchemas.related,
  partSchemas.block,
  partSchemas.element,
  partSchemas.homeComponent,
]);

/**
 * Stands in an editor's copy where the person may not see the part, or what it showed is gone.
 * The server puts the stored part back when the design is saved.
 */
export const sealedSchema = z
  .object({ id, type: z.literal("sealed"), style: styleSchema.optional() })
  .strict();

const scalar = z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]);
const criteriaValue = z.union([
  scalar,
  z.array(scalar).max(200),
  z.record(z.string().max(60), scalar),
]);
const leaf = z
  .object({
    field: reference,
    comparator: z.string().regex(/^[a-z_]{1,40}$/),
    value: criteriaValue,
  })
  .strict();
const group = <T extends z.ZodType>(child: T) =>
  z.object({ groupOperator: z.enum(["and", "or"]), group: z.array(child).min(1).max(25) }).strict();
const criteriaSchema = z.union([leaf, group(z.union([leaf, group(leaf)]))]);

const ruleId = id;
export const ruleSchema = z
  .object({
    id: ruleId,
    name: z.string().trim().min(1).max(80),
    active: z.boolean(),
    criteria: criteriaSchema,
    targets: z.array(id).max(CANVAS_LIMITS.parts),
    effect: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("show") }).strict(),
      z.object({ kind: z.literal("hide") }).strict(),
      z.object({ kind: z.literal("style"), style: styleSchema }).strict(),
    ]),
  })
  .strict();
export const sealedRuleSchema = z.object({ id: ruleId, sealed: z.literal(true) }).strict();

const printSchema = z
  .object({
    paper: z.enum(["a4", "letter", ...LABEL_SHEETS]),
    orientation: z.enum(["portrait", "landscape"]),
    margins: z.tuple([int(0, 50), int(0, 50), int(0, 50), int(0, 50)]),
    mode: z.enum(["page", "list", "grid"]),
    center: z.boolean(),
    autoWidth: z.boolean(),
    cuttingLines: z.boolean(),
  })
  .strict()
  .refine(({ paper, mode }) => mode !== "grid" || (paper !== "a4" && paper !== "letter"));
export type PrintSettings = z.infer<typeof printSchema>;

export const pageSchema = z
  .object({
    style: styleSchema.optional(),
    gap,
    /** Widest the sheet gets in pixels; it always narrows with the window. */
    maxWidth: int(240, 2400).nullable(),
    /** Width of one tile of a tile list. */
    tileWidth: int(160, 800).optional(),
    print: printSchema.optional(),
    /** While the pointer is over a row or tile of a list. */
    hover: z.object({ background: colour, border: colour }).partial().strict().optional(),
  })
  .strict();

const shape = <P extends z.ZodType, R extends z.ZodType>(part: P, rule: R) =>
  z
    .object({
      version: z.literal(1),
      page: pageSchema,
      root: children,
      nodes: z.record(id, part),
      rules: z.array(rule).max(CANVAS_LIMITS.rules),
    })
    .strict();
export const definitionSchema = shape(partSchema, ruleSchema);
export const editorSchema = shape(
  z.union([partSchema, sealedSchema]),
  z.union([ruleSchema, sealedRuleSchema]),
);
