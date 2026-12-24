import {
  type BlockOf,
  DEFAULT_PAGE,
  type DesignDefinition,
  type DocumentModule,
  type LeafBlock,
  PRODUCT_COLUMNS,
  type ProductColumn,
  type TemplateBlock,
  type TemplateDefinition,
  TOTAL_ROWS,
} from "@crm/core/inventory-templates/model";
import {
  blockMaker,
  DOCUMENT_PARTS,
  STANDARD_COLUMNS,
  standardDefinition,
} from "@crm/core/inventory-templates/ready";
import { escapeHtml, mergeToken } from "@crm/core/mail/merge";
import type { MessageKey } from "@/i18n/catalogs";

import { LABEL_PLACE } from "./new-block";

type Translate = (key: MessageKey) => string;

/** Starting points of our own; every one of them prints without any change. */
export const DESIGNS = [
  "blank",
  "classic",
  "modern",
  "compact",
  "detailed",
  "letter",
  "formal",
  "landscape",
  "simple",
] as const;
export type Design = (typeof DESIGNS)[number];

/** Starting points of a mail merge: a letter about a record instead of a list of products. */
export const MERGE_DESIGNS = ["blank", "personal", "notice", "certificate"] as const;
export type MergeDesign = (typeof MERGE_DESIGNS)[number];

const organization = (name: string) => mergeToken("Organization", name);
const paragraph = (text: string) => `<p>${text}</p>`;

export function designOf(design: Design, module: DocumentModule, t: Translate): DesignDefinition {
  if (design === "classic") return standardDefinition(module);
  const make = blockMaker();
  type Look = Parameters<typeof make>[1];
  const say = (key: MessageKey) => escapeHtml(t(key));
  const text = (html: string, look?: Look): LeafBlock => make({ type: "text", html }, look);
  const field = (
    name: string,
    look?: Look,
    label: "none" | "before" | "above" = "before",
  ): LeafBlock =>
    make({ type: "field", field: `${module}.${name}`, label, text: "", keepEmpty: false }, look);
  const line = (color: string, thickness = 1): LeafBlock =>
    make({ type: "line", color, thickness }, { space: "medium" });
  const columns = (parts: LeafBlock[][], look: Look = { space: "medium" }): TemplateBlock =>
    make({ type: "columns", columns: parts }, look);
  const products = (
    values: Partial<BlockOf<"products">> = {},
    names: readonly ProductColumn[] = STANDARD_COLUMNS,
  ): TemplateBlock =>
    make(
      {
        type: "products",
        columns: names.map((name) => ({ field: name, text: "" })),
        descriptions: true,
        headBackground: "",
        headColor: "",
        borders: "lines",
        stripes: false,
        ...values,
      },
      { space: "medium" },
    );
  const totals = (width = 300): TemplateBlock =>
    make(
      { type: "totals", rows: [...TOTAL_ROWS], keepZero: false, width },
      { align: "right", space: "medium" },
    );
  const address = (which: "Billing" | "Shipping"): LeafBlock =>
    make({ type: "address", address: which, text: "" });
  const logo = (width = 140): LeafBlock => make({ type: "logo", width });
  const title = `<h2>${mergeToken("Document", "Title")}</h2>`;
  const subject = paragraph(mergeToken(module, "Subject"));
  const contact = `<p>${organization("Address")}</p><p>${organization("Phone")} ${organization("Email")}</p>`;
  const { dates, names } = DOCUMENT_PARTS[module];
  const terms = field("Terms_and_Conditions", { space: "medium" }, "above");
  const pageNumbers: LeafBlock = text(
    `<p>${mergeToken("Page", "Number")} / ${mergeToken("Page", "Count")}</p>`,
    { align: "center" },
  );
  const signature = (key: MessageKey): LeafBlock =>
    make({ type: "signature", text: t(key), width: 200 }, { align: "center" });
  const base: DesignDefinition = {
    kind: "design",
    page: DEFAULT_PAGE,
    header: [],
    body: [],
    footer: [],
    headerOn: "all",
    footerOn: "all",
  };
  const small = { ...DEFAULT_PAGE, textSize: 11 };

  switch (design) {
    case "blank":
      return base;
    case "modern":
      return {
        ...base,
        body: [
          columns(
            [
              [logo(), text(`<h2>${organization("Name")}</h2>`)],
              [
                text(title, { align: "right" }),
                ...dates.map((name) => field(name, { align: "right" })),
              ],
            ],
            { background: "#e8f1fb" },
          ),
          columns([names.map((name) => field(name)), [address("Billing")], [address("Shipping")]]),
          products({ headBackground: "#1f5f9e", headColor: "#ffffff", stripes: true }),
          totals(),
          terms,
        ],
        footer: [line("#1f5f9e", 2), pageNumbers],
      };
    case "compact":
      return {
        ...base,
        page: { ...small, margins: { top: 10, right: 10, bottom: 10, left: 10 } },
        body: [
          columns(
            [
              [text(`<h3>${organization("Name")}</h3>${subject}`)],
              [text(title, { align: "right" })],
            ],
            { space: "none" },
          ),
          columns([
            [...dates, ...names].map((name) => field(name)),
            [address("Billing")],
            [address("Shipping")],
          ]),
          products({ borders: "grid", descriptions: false }),
          totals(260),
          terms,
        ],
      };
    case "detailed":
      return {
        ...base,
        page: small,
        body: [
          columns([
            [logo(), text(`<h3>${organization("Name")}</h3>${contact}`)],
            [
              text(title, { align: "right" }),
              ...dates.map((name) => field(name, { align: "right" })),
            ],
          ]),
          columns([names.map((name) => field(name)), [address("Billing")], [address("Shipping")]]),
          products({ headBackground: "#eeeeee", borders: "grid" }, [
            "Sequence_Number",
            "Product_Name",
            "Quantity",
            "List_Price",
            "Discount",
            "Total_After_Discount",
            "Line_Tax",
            "Net_Total",
          ]),
          totals(),
          terms,
        ],
        footer: [pageNumbers],
      };
    case "letter":
      return {
        ...base,
        body: [
          columns([
            [logo()],
            [text(`<p><b>${organization("Name")}</b></p>${contact}`, { align: "right" })],
          ]),
          text(paragraph(mergeToken("Document", "Today")), { align: "right", space: "medium" }),
          address("Billing"),
          text(
            `<p><b>${mergeToken("Document", "Title")}: ${mergeToken(module, "Subject")}</b></p>`,
            { space: "medium" },
          ),
          text(
            paragraph(say("inventoryTemplates.sample.greeting")) +
              paragraph(say("inventoryTemplates.sample.letter")),
          ),
          products(),
          totals(),
          text(paragraph(say("inventoryTemplates.sample.closing")), { space: "medium" }),
          text(paragraph(mergeToken("Users", "Name"))),
          terms,
        ],
      };
    case "formal":
      return {
        ...base,
        header: [
          text(`<p><b>${organization("Name")}</b></p>${contact}`, { align: "center" }),
          line("#333333"),
        ],
        body: [
          text(title + subject, { align: "center", space: "medium" }),
          columns([
            [...names, ...dates].map((name) => field(name)),
            [address("Billing")],
            [address("Shipping")],
          ]),
          products({ borders: "grid" }),
          totals(),
          terms,
          columns(
            [
              [signature("inventoryTemplates.sample.prepared")],
              [signature("inventoryTemplates.sample.approval")],
            ],
            { space: "large" },
          ),
        ],
        footer: [pageNumbers],
      };
    case "landscape":
      return {
        ...base,
        page: { ...DEFAULT_PAGE, landscape: true },
        body: [
          columns([
            [logo(), text(`<h3>${organization("Name")}</h3>`)],
            [address("Billing")],
            [
              text(title, { align: "right" }),
              ...dates.map((name) => field(name, { align: "right" })),
            ],
          ]),
          products(
            { headBackground: "#2f6b4f", headColor: "#ffffff", descriptions: false },
            PRODUCT_COLUMNS.filter((name) => name !== "Line_Tax"),
          ),
          totals(),
          terms,
        ],
        footer: [pageNumbers],
      };
    case "simple":
      return {
        ...base,
        body: [
          text(`<h1>${organization("Name")}</h1>`),
          text(paragraph(mergeToken("Document", "Title"))),
          ...names.map((name) => field(name)),
          products({ borders: "none", descriptions: false }, [
            "Product_Name",
            "Quantity",
            "Net_Total",
          ]),
          line("#333333"),
          make(
            { type: "totals", rows: ["Grand_Total"], keepZero: false, width: 260 },
            { align: "right" },
          ),
          text(paragraph(say("inventoryTemplates.sample.thanks")), {
            align: "center",
            space: "large",
          }),
        ],
      };
  }
}

const RECORD_NAME = mergeToken("Document", "Title");

/** `Document.Title` is the name of the record here, so every design fits every module. */
export function mergeDesignOf(design: MergeDesign, t: Translate): DesignDefinition {
  const make = blockMaker();
  type Look = Parameters<typeof make>[1];
  const text = (html: string, look?: Look): LeafBlock => make({ type: "text", html }, look);
  const say = (key: MessageKey) =>
    escapeHtml(t(key)).replaceAll("[name]", RECORD_NAME).replaceAll("[company]", company);
  const company = organization("Name");
  const today = paragraph(mergeToken("Document", "Today"));
  const contact = `<p>${organization("Address")}</p><p>${organization("Phone")} ${organization("Email")}</p>`;
  const signature: LeafBlock = make(
    { type: "signature", text: t("inventoryTemplates.signature"), width: 200 },
    { align: "right" },
  );
  const base: DesignDefinition = {
    kind: "design",
    page: DEFAULT_PAGE,
    header: [],
    body: [],
    footer: [],
    headerOn: "all",
    footerOn: "all",
  };
  switch (design) {
    case "blank":
      return base;
    case "personal":
      return {
        ...base,
        body: [
          make(
            {
              type: "columns",
              columns: [
                [make({ type: "logo", width: 140 })],
                [text(`<p><b>${company}</b></p>${contact}`, { align: "right" })],
              ],
            },
            { space: "medium" },
          ),
          text(today, { align: "right", space: "medium" }),
          text(
            paragraph(say("inventoryTemplates.sample.personalGreeting")) +
              paragraph(say("inventoryTemplates.sample.personalText")),
            { space: "medium" },
          ),
          text(paragraph(say("inventoryTemplates.sample.closing")), { space: "medium" }),
          text(`<p>${mergeToken("Users", "Name")}</p><p>${company}</p>`),
        ],
      };
    case "notice":
      return {
        ...base,
        header: [
          text(`<p><b>${company}</b></p>${contact}`, { align: "center" }),
          make({ type: "line", color: "#333333", thickness: 1 }, { space: "medium" }),
        ],
        body: [
          text(`<h2>${say("inventoryTemplates.sample.noticeTitle")}</h2>`, {
            align: "center",
            space: "medium",
          }),
          make({
            type: "field",
            field: "Document.Title",
            label: LABEL_PLACE,
            text: t("inventoryTemplates.sample.about"),
            keepEmpty: true,
          }),
          make({
            type: "field",
            field: "Document.Today",
            label: LABEL_PLACE,
            text: t("inventoryTemplates.sample.date"),
            keepEmpty: true,
          }),
          text(paragraph(say("inventoryTemplates.sample.text")), { space: "large" }),
          signature,
        ],
        footer: [
          text(`<p>${mergeToken("Page", "Number")} / ${mergeToken("Page", "Count")}</p>`, {
            align: "center",
          }),
        ],
      };
    case "certificate":
      return {
        ...base,
        page: { ...DEFAULT_PAGE, landscape: true },
        body: [
          make({ type: "logo", width: 160 }, { align: "center", space: "large" }),
          text(`<h1>${say("inventoryTemplates.sample.certificateTitle")}</h1>`, {
            align: "center",
            space: "large",
          }),
          text(`<h2>${RECORD_NAME}</h2>`, { align: "center", space: "medium" }),
          text(paragraph(say("inventoryTemplates.sample.certificateText")), {
            align: "center",
            space: "large",
          }),
          make({ type: "columns", columns: [[text(today)], [signature]] }, { space: "large" }),
        ],
      };
  }
}

/** A letter as HTML or plain text. */
export function mergeStartOf(kind: "html" | "text", t: Translate): TemplateDefinition {
  const greeting = escapeHtml(t("inventoryTemplates.sample.personalGreeting")).replaceAll(
    "[name]",
    RECORD_NAME,
  );
  const body = t("inventoryTemplates.sample.text");
  const page = { page: DEFAULT_PAGE, numbers: false };
  return kind === "html"
    ? { kind, ...page, html: `<p>${greeting}</p><p>${escapeHtml(body)}</p>` }
    : { kind, ...page, text: `${greeting}\n\n${body}\n` };
}

/** What "Add HTML" and "Add plain text" start with: a heading and the row of the products. */
export function startOf(kind: "html" | "text", module: DocumentModule): TemplateDefinition {
  const product = (name: ProductColumn) => mergeToken("Products", name);
  const [name, quantity, total] = [
    product("Product_Name"),
    product("Quantity"),
    product("Net_Total"),
  ];
  const heading = mergeToken("Document", "Title");
  const sum = mergeToken(module, "Grand_Total");
  const page = { page: DEFAULT_PAGE, numbers: true };
  return kind === "html"
    ? {
        kind,
        ...page,
        html: `<h2>${heading}</h2><table border="1"><tbody><tr><td>${name}</td><td>${quantity}</td><td>${total}</td></tr></tbody></table><p>${sum}</p>`,
      }
    : { kind, ...page, text: `${heading}\n\n${name}  x ${quantity}  ${total}\n\n${sum}\n` };
}
