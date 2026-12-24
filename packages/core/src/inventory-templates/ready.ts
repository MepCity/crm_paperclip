import {
  DEFAULT_PAGE,
  type DesignDefinition,
  DOCUMENT_SOURCE,
  type DocumentModule,
  type LeafBlock,
  ORGANIZATION_SOURCE,
  type ProductColumn,
  type TemplateBlock,
  TOTAL_ROWS,
} from "./model";

/** Distributes over the kinds, so `type` still says what a block holds. */
type Without<Entry, Key extends PropertyKey> = Entry extends unknown ? Omit<Entry, Key> : never;
type Made = Without<TemplateBlock, "id" | "align" | "background" | "space">;
type Look = Partial<Pick<TemplateBlock, "align" | "background" | "space">>;

/** Makes blocks with ids of their own (`b1`, `b2`, …). */
export function blockMaker() {
  let count = 0;
  return <Entry extends Made>(entry: Entry, look: Look = {}) => {
    count += 1;
    return {
      id: `b${count}`,
      align: "left" as const,
      background: "",
      space: "none" as const,
      ...look,
      ...entry,
    } as unknown as Extract<TemplateBlock, { type: Entry["type"] }>;
  };
}

/** The columns every ready table has. */
export const STANDARD_COLUMNS: readonly ProductColumn[] = [
  "Sequence_Number",
  "Product_Name",
  "Quantity",
  "List_Price",
  "Discount",
  "Tax",
  "Net_Total",
];

/** The names the ready templates are stored with; screens translate them. */
export const READY_NAMES: Readonly<Record<DocumentModule, string>> = {
  Quotes: "Quote Template",
  Sales_Orders: "Sales Order Template",
  Purchase_Orders: "Purchase Order Template",
  Invoices: "Invoice Template",
};

/** The dates each document prints and the people it names, in the order of the page. */
export const DOCUMENT_PARTS: Readonly<
  Record<DocumentModule, { dates: readonly string[]; names: readonly string[] }>
> = {
  Quotes: { dates: ["Valid_Till"], names: ["Account_Name", "Contact_Name"] },
  Sales_Orders: { dates: ["Due_Date"], names: ["Account_Name", "Contact_Name"] },
  Purchase_Orders: { dates: ["PO_Date", "Due_Date"], names: ["Vendor_Name", "Contact_Name"] },
  Invoices: { dates: ["Invoice_Date", "Due_Date"], names: ["Account_Name", "Contact_Name"] },
};

/**
 * The document as it was printed before there were templates. It names no word of its own: every
 * label is the field's, in the language of whoever prints.
 */
export function standardDefinition(module: DocumentModule): DesignDefinition {
  const make = blockMaker();
  const { dates, names } = DOCUMENT_PARTS[module];
  const field = (name: string, look: Look = {}) =>
    make(
      { type: "field", field: `${module}.${name}`, label: "before", text: "", keepEmpty: false },
      look,
    ) as LeafBlock;
  const rule = () =>
    make({ type: "line", color: "#d9d9d9", thickness: 1 }, { space: "medium" }) as LeafBlock;
  return {
    kind: "design",
    page: DEFAULT_PAGE,
    header: [],
    footer: [],
    headerOn: "all",
    footerOn: "all",
    body: [
      make({
        type: "columns",
        columns: [
          [
            make({
              type: "text",
              html: `<h2>\${${ORGANIZATION_SOURCE}.Name}</h2><p>\${${module}.Subject}</p>`,
            }),
          ],
          [
            make(
              { type: "text", html: `<h3>\${${DOCUMENT_SOURCE}.Title}</h3>` },
              { align: "right" },
            ),
            ...dates.map((name) => field(name, { align: "right" })),
          ],
        ],
      }),
      rule(),
      ...names.map((name) => field(name)),
      make(
        {
          type: "columns",
          columns: [
            [make({ type: "address", address: "Billing", text: "" })],
            [make({ type: "address", address: "Shipping", text: "" })],
          ],
        },
        { space: "medium" },
      ),
      make(
        {
          type: "products",
          columns: STANDARD_COLUMNS.map((name) => ({ field: name, text: "" })),
          descriptions: true,
          headBackground: "",
          headColor: "",
          borders: "lines",
          stripes: false,
        },
        { space: "small" },
      ),
      make(
        { type: "totals", rows: [...TOTAL_ROWS], keepZero: false, width: 340 },
        { align: "right", space: "medium" },
      ),
      make(
        {
          type: "field",
          field: `${module}.Terms_and_Conditions`,
          label: "above",
          text: "",
          keepEmpty: false,
        },
        { space: "medium" },
      ),
    ],
  };
}
