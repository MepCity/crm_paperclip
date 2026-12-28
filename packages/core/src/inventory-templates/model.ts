import { z } from "zod";
import { AMOUNT_FORMATS } from "../format";
import { DOCUMENT_FIELD_PATH, usedMergeFields } from "../mail/merge";
import { isMadeModule } from "../records/made-modules";
import { isSafeColor } from "../records/note-html";
import { cleanTemplateHtml, tableRows } from "./html";

/** Modules whose documents are printed with a template, and where each keeps its product lines. */
export const DOCUMENT_MODULES = {
  Quotes: { items: "Quoted_Items", number: "Quote_Number", party: "Account_Name" },
  Sales_Orders: { items: "Ordered_Items", number: "SO_Number", party: "Account_Name" },
  Purchase_Orders: { items: "Purchase_Items", number: "PO_Number", party: "Vendor_Name" },
  Invoices: { items: "Invoiced_Items", number: "Invoice_Number", party: "Account_Name" },
} as const;
export type DocumentModule = keyof typeof DOCUMENT_MODULES;
export const INVENTORY_TEMPLATE_MODULES = Object.keys(DOCUMENT_MODULES) as DocumentModule[];
export const isDocumentModule = (module: unknown): module is DocumentModule =>
  typeof module === "string" && Object.hasOwn(DOCUMENT_MODULES, module);

/**
 * What a template is for: a quote, order or invoice (ADR 0048), or a letter filled with the records
 * of any module (ADR 0052).
 */
export const TEMPLATE_USES = ["document", "merge"] as const;
export type TemplateUse = (typeof TEMPLATE_USES)[number];
export const isTemplateUse = (value: unknown): value is TemplateUse =>
  (TEMPLATE_USES as readonly unknown[]).includes(value);

/** Modules with mail merge, besides those an administrator made: every one but the activities. */
export const MERGE_MODULES: readonly string[] = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Campaigns",
  "Cases",
  "Solutions",
  "Products",
  "Quotes",
  "Sales_Orders",
  "Purchase_Orders",
  "Invoices",
  "Vendors",
  "Price_Books",
  "Services__s",
  "Appointments__s",
  "Projects",
];
export const isMergeModule = (module: string): boolean =>
  MERGE_MODULES.includes(module) || isMadeModule(module);

/** Fields of a linked record: `Contacts__Account_Name` stands for the account of a contact. */
export const linkSource = (module: string, lookup: string): string => `${module}__${lookup}`;
/** The lookup a source names; null for any other source. */
export const linkOf = (module: string, source: string): string | null =>
  source.startsWith(`${module}__`) ? source.slice(module.length + 2) || null : null;

/** Sources of merge fields besides the module itself. */
export const ORGANIZATION_SOURCE = "Organization";
export const DOCUMENT_SOURCE = "Document";
export const PRODUCT_SOURCE = "Products";
export const PAGE_SOURCE = "Page";
export const SENDER_SOURCE = "Users";
export const VARIABLE_SOURCE = "Variables";
export const FIXED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  [ORGANIZATION_SOURCE]: ["Name", "Address", "Phone", "Mobile", "Fax", "Email", "Website"],
  [DOCUMENT_SOURCE]: ["Title", "Today"],
  [SENDER_SOURCE]: ["Name", "Email"],
  [PAGE_SOURCE]: ["Number", "Count"],
};

/** Columns of the product table; the name of the product is always one of them. */
export const PRODUCT_COLUMNS = [
  "Sequence_Number",
  "Product_Name",
  "Product_Code",
  "Description",
  "Quantity",
  "List_Price",
  "Total",
  "Discount",
  "Total_After_Discount",
  "Tax",
  "Line_Tax",
  "Net_Total",
] as const;
export type ProductColumn = (typeof PRODUCT_COLUMNS)[number];
export const PRODUCT_NAME_COLUMN: ProductColumn = "Product_Name";
export const TOTAL_ROWS = ["Sub_Total", "Discount", "Tax", "Adjustment", "Grand_Total"] as const;
export type TotalRow = (typeof TOTAL_ROWS)[number];

/** Paper sizes in millimetres, upright. */
export const PAPER = {
  A4: [210, 297],
  A5: [148, 210],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6],
} as const;
export type Paper = keyof typeof PAPER;
export const MARGIN_MAX = 60;
const PX_PER_MM = 96 / 25.4;

/** The width for the content in CSS pixels. */
export function contentWidth({ paper, landscape, margins }: PageSetup): number {
  const [width, height] = PAPER[paper];
  return Math.round(((landscape ? height : width) - margins.left - margins.right) * PX_PER_MM);
}

/** Space above and below a block, in pixels. */
export const SPACES = { none: 0, small: 4, medium: 10, large: 20 } as const;

const id = z.string().min(1).max(64);
const color = z.string().max(40).refine(isSafeColor, "Choose a color.");
const html = z
  .string()
  .max(200_000)
  .transform((value) => cleanTemplateHtml(value.replaceAll("\u0000", "")));
const title = z.string().max(200);
const look = {
  id,
  align: z.enum(["left", "center", "right"]),
  background: z.union([z.literal(""), color]),
  space: z.enum(["none", "small", "medium", "large"]),
};
const strict = <Shape extends z.ZodRawShape>(shape: Shape) => z.strictObject({ ...look, ...shape });

const leaf = z.discriminatedUnion("type", [
  strict({ type: z.literal("text"), html }),
  strict({
    type: z.literal("image"),
    imageId: z.uuid().nullable(),
    alt: z.string().max(300),
    width: z.number().int().min(10).max(2000),
  }),
  strict({
    type: z.literal("logo"),
    width: z.number().int().min(10).max(2000),
  }),
  strict({ type: z.literal("line"), color, thickness: z.number().int().min(1).max(10) }),
  strict({ type: z.literal("spacer"), height: z.number().int().min(4).max(400) }),
  strict({
    type: z.literal("field"),
    /** `Module.Field`, optionally with the date presentation. */
    field: z.string().regex(DOCUMENT_FIELD_PATH),
    label: z.enum(["none", "before", "above"]),
    /** Instead of the name the field has. */
    text: title,
    keepEmpty: z.boolean(),
  }),
  strict({
    type: z.literal("address"),
    address: z.enum(["Billing", "Shipping"]),
    text: title,
  }),
  strict({
    type: z.literal("table"),
    header: z.boolean(),
    borders: z.boolean(),
    rows: z.array(z.array(html).min(1).max(12)).min(1).max(100),
  }).refine(({ rows }) => rows.every((row) => row.length === rows[0]?.length), "Uneven rows."),
  strict({
    type: z.literal("products"),
    columns: z
      .array(z.strictObject({ field: z.enum(PRODUCT_COLUMNS), text: title }))
      .min(1)
      .max(PRODUCT_COLUMNS.length)
      .refine((columns) => new Set(columns.map(({ field }) => field)).size === columns.length)
      .refine((columns) => columns.some(({ field }) => field === PRODUCT_NAME_COLUMN), {
        message: "The product name has to be in the table.",
      }),
    /** The description of the line under the name of the product. */
    descriptions: z.boolean(),
    boldProductName: z.boolean().optional(),
    headBackground: z.union([z.literal(""), color]),
    headColor: z.union([z.literal(""), color]),
    borders: z.enum(["lines", "grid", "none"]),
    stripes: z.boolean(),
  }),
  strict({
    type: z.literal("totals"),
    rows: z.array(z.enum(TOTAL_ROWS)).min(1).max(TOTAL_ROWS.length),
    /** Rows whose amount is zero, other than the sums themselves. */
    keepZero: z.boolean(),
    width: z.number().int().min(100).max(1000),
  }),
  strict({ type: z.literal("signature"), text: title, width: z.number().int().min(60).max(800) }),
  strict({ type: z.literal("pageBreak") }),
]);
export type LeafBlock = z.output<typeof leaf>;
const block = z.union([
  leaf,
  strict({
    type: z.literal("columns"),
    columns: z.array(z.array(leaf).max(50)).min(2).max(4),
  }),
]);
export type TemplateBlock = z.output<typeof block>;
export type BlockOf<Type extends TemplateBlock["type"]> = Extract<TemplateBlock, { type: Type }>;
export type ColumnsBlock = BlockOf<"columns">;

const margin = z.number().min(0).max(MARGIN_MAX);
export const pageSchema = z.strictObject({
  paper: z.enum(["A4", "A5", "Letter", "Legal"]),
  landscape: z.boolean(),
  margins: z.strictObject({ top: margin, right: margin, bottom: margin, left: margin }),
  /** Text size in pixels; headings and tables follow it. */
  textSize: z.number().int().min(8).max(24),
  color,
  amountFormat: z.enum(AMOUNT_FORMATS).optional(),
});
export type PageSetup = z.output<typeof pageSchema>;

const running = z.array(leaf).max(20);
const definitionSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("design"),
      page: pageSchema,
      header: running,
      body: z.array(block).max(300),
      footer: running,
      /** The header and footer of the first page only, or of every page. */
      headerOn: z.enum(["all", "first"]),
      footerOn: z.enum(["all", "last"]),
    }),
    z.strictObject({
      kind: z.literal("html"),
      page: pageSchema,
      html,
      /** Page numbers under every page. */
      numbers: z.boolean(),
    }),
    z.strictObject({
      kind: z.literal("text"),
      page: pageSchema,
      text: z
        .string()
        .max(200_000)
        .transform((value) => value.replaceAll("\u0000", "")),
      numbers: z.boolean(),
    }),
  ])
  .superRefine((definition, ctx) => {
    if (definition.kind === "design") {
      const seen = new Set<string>();
      for (const entry of allBlocks(definition)) {
        if (seen.has(entry.id)) ctx.addIssue({ code: "custom", message: "A block twice." });
        seen.add(entry.id);
      }
      const inner = definition.body.flatMap((entry) =>
        entry.type === "columns" ? entry.columns.flat() : [],
      );
      if (
        [...definition.header, ...definition.footer, ...inner].some(
          ({ type }) => type === "pageBreak",
        ) ||
        [...definition.header, ...definition.footer].some(({ type }) => type === "products")
      )
        ctx.addIssue({ code: "custom", message: "This block belongs on the page itself." });
      return;
    }
    // A table row that names products repeats for every line; it has to say which product it is.
    const lines =
      definition.kind === "html" ? tableRows(definition.html) : definition.text.split("\n");
    const repeated = lines.filter((line) => line.includes(`\${${PRODUCT_SOURCE}.`));
    const name = `\${${PRODUCT_SOURCE}.${PRODUCT_NAME_COLUMN}}`;
    if (repeated.length > 0 && !repeated.some((line) => line.includes(name)))
      ctx.addIssue({
        code: "custom",
        path: ["products"],
        message: "The product name has to be in the row of the products.",
      });
  });
export type TemplateDefinition = z.output<typeof definitionSchema>;
export type DesignDefinition = Extract<TemplateDefinition, { kind: "design" }>;

const DEFINITION_MAX_BYTES = 1024 * 1024;
export const templateDefinitionSchema = definitionSchema.refine(
  (definition) => JSON.stringify(definition).length <= DEFINITION_MAX_BYTES,
  "The template is too large.",
);

function allBlocks({ header, body, footer }: DesignDefinition): TemplateBlock[] {
  return [...header, ...body, ...footer].flatMap((entry) =>
    entry.type === "columns" ? [entry, ...entry.columns.flat()] : [entry],
  );
}

/** The texts of a block that can name merge fields. */
const textsOf = (entry: TemplateBlock): readonly string[] =>
  entry.type === "text"
    ? [entry.html]
    : entry.type === "table"
      ? entry.rows.flat()
      : entry.type === "field"
        ? [`\${${entry.field}}`]
        : [];

/** Every merge field a block names, as `Module.Field`. */
export const fieldsOfBlock = (entry: TemplateBlock): readonly string[] => [
  ...usedMergeFields(textsOf(entry).join("\n"), "document"),
];

/** Every merge field a template names, as `Module.Field`. */
export function fieldsOf(definition: TemplateDefinition): ReadonlySet<string> {
  if (definition.kind !== "design")
    return usedMergeFields(
      definition.kind === "html" ? definition.html : definition.text,
      "document",
    );
  return new Set(allBlocks(definition).flatMap(fieldsOfBlock));
}

export function imagesOf(definition: TemplateDefinition): string[] {
  if (definition.kind !== "design") return [];
  return [
    ...new Set(
      allBlocks(definition).flatMap((entry) =>
        entry.type === "image" && entry.imageId ? [entry.imageId.toLowerCase()] : [],
      ),
    ),
  ];
}

/** The definition without images that `keep` refuses. */
export function keepImages(
  definition: TemplateDefinition,
  keep: (imageId: string) => boolean,
): TemplateDefinition {
  if (definition.kind !== "design") return definition;
  const clean = <Entry extends TemplateBlock>(entry: Entry): Entry =>
    entry.type === "image" && entry.imageId && !keep(entry.imageId.toLowerCase())
      ? { ...entry, imageId: null }
      : entry.type === "columns"
        ? { ...entry, columns: entry.columns.map((column) => column.map(clean)) }
        : entry;
  return {
    ...definition,
    header: definition.header.map(clean),
    body: definition.body.map(clean),
    footer: definition.footer.map(clean),
  };
}

export const DEFAULT_PAGE: PageSetup = {
  paper: "A4",
  landscape: false,
  margins: { top: 15, right: 15, bottom: 15, left: 15 },
  textSize: 13,
  color: "#222222",
};
