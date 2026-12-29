import {
  getOrganizationCompanyDetails,
  listMembers,
  type OrgContext,
  storedNames,
} from "@crm/core";
import { safeFileName } from "@crm/core/attachments";
import { defaultLanguage } from "@crm/core/default-language";
import { ForbiddenError, NotFoundError, ValidationError } from "@crm/core/errors";
import {
  type FormatOptions,
  formatCurrency,
  formatDate,
  formatNumber,
  formatQuantity,
} from "@crm/core/format";
import { changeRows, cleanTemplateHtml } from "@crm/core/inventory-templates/html";
import {
  type BlockOf,
  DOCUMENT_MODULES,
  DOCUMENT_SOURCE,
  type DocumentModule,
  FIXED_FIELDS,
  fieldsOf,
  isDocumentModule,
  type LeafBlock,
  linkOf,
  linkSource,
  ORGANIZATION_SOURCE,
  PAGE_SOURCE,
  PRODUCT_COLUMNS,
  PRODUCT_NAME_COLUMN,
  PRODUCT_SOURCE,
  type ProductColumn,
  SENDER_SOURCE,
  type TemplateBlock,
  type TemplateDefinition,
  type TotalRow,
  VARIABLE_SOURCE,
} from "@crm/core/inventory-templates/model";
import {
  PAGE_COUNT,
  PAGE_NUMBER,
  type PrintBlock,
  type PrintDocument,
  type PrintLeaf,
} from "@crm/core/inventory-templates/print";
import {
  DATE_ONLY_SUFFIX,
  escapeHtml,
  type MergeValues,
  mergeHtml,
  mergeToken,
} from "@crm/core/mail/merge";
import type { ModuleMetadata, RecordData } from "@crm/core/records";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import type { LineItemTotals } from "@crm/core/records/line-items";
import { DISCOUNT_FIRST_FIELDS } from "@/components/records/line-items/line-item-model";
import { type MessageKey, translator } from "@/i18n/catalogs";
import { createMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { renamedModules } from "@/i18n/module-names";
import { supportedLanguage } from "@/i18n/resolve-language";
import { loadUserFormat } from "@/lib/format-settings";
import { getRecordService } from "@/lib/records";
import { homeCurrencyCode } from "@/lib/records/record-format";
import {
  COLUMN_TITLES,
  fixedLabel,
  LEFT_COLUMNS,
  OWNER_SOURCE,
  TOTAL_LABELS,
} from "@/modules/inventory-templates/labels";
import { recordTexts, senderTexts, templateRecord, variableTexts } from "@/server/mail/templates";
import { recordName } from "@/server/record-name";
import { shownTranslations } from "@/server/translations/names";

/** The labels a printed document has for these fields, unless the organization renamed them. */
const LABELS: Readonly<Record<string, MessageKey>> = {
  Valid_Till: "records.print.validTill",
  Due_Date: "records.print.dueDate",
  PO_Date: "records.print.orderDate",
  Invoice_Date: "records.print.invoiceDate",
  Account_Name: "records.print.accountName",
  Contact_Name: "records.print.contactName",
  Vendor_Name: "records.print.vendorName",
  Terms_and_Conditions: "records.print.terms",
};
const HEADINGS: Readonly<Record<DocumentModule, MessageKey>> = {
  Quotes: "records.print.quoteNumber",
  Sales_Orders: "records.print.salesOrderNumber",
  Purchase_Orders: "records.print.purchaseOrderNumber",
  Invoices: "records.print.invoiceNumber",
};
const LINE_SOURCE = new RegExp(`^${PRODUCT_SOURCE}__(\\d+)$`);
/** A row of the HTML is written once per product; no document needs more than this. */
const TEXT_MAX = 4_000_000;
/** Leave room in the filename for both parts, the separator and the extension. */
const FILE_PART_MAX_BYTES = 118;
const DOCUMENT_TEXT = { groupFormulaDecimals: true };

type Line = Partial<LineItemTotals> & { id?: string };
type Fields = RecordData["fields"];

/** Flat, street, "city, state, zip" and country; blank parts are left out. */
export function addressLines(fields: Fields, prefix: "Billing" | "Shipping"): string[] {
  const part = (name: string) => String(fields[`${prefix}_${name}`] ?? "").trim();
  return [
    part("Flat_House_No_Building_Apartment_Name"),
    part("Street"),
    ["City", "State", "Code"].map(part).filter(Boolean).join(", "),
    part("Country"),
  ].filter(Boolean);
}

/** Codes of the products the reader can open; the others stay empty. */
async function productCodes(ctx: OrgContext, lines: readonly Line[]) {
  const service = getRecordService(ctx);
  const ids = [...new Set(lines.flatMap(({ Product_Name: product }) => product?.id ?? []))];
  return new Map(
    await Promise.all(
      ids.map(async (id): Promise<[string, string]> => {
        try {
          const { fields } = await templateRecord(
            ctx,
            "Products",
            await service.get("Products", id),
          );
          return [id, String(fields.Product_Code ?? "")];
        } catch (error) {
          if (error instanceof NotFoundError || error instanceof ForbiddenError) return [id, ""];
          throw error;
        }
      }),
    ),
  );
}

const usesColumn = (definition: TemplateDefinition, column: ProductColumn): boolean =>
  definition.kind === "design"
    ? definition.body.some((block) =>
        (block.type === "columns" ? block.columns.flat() : [block]).some(
          (leaf) => leaf.type === "products" && leaf.columns.some(({ field }) => field === column),
        ),
      )
    : fieldsOf(definition).has(`${PRODUCT_SOURCE}.${column}`);

interface LinkedRecord {
  /** Null for a person. */
  metadata: ModuleMetadata | null;
  module: string;
  texts: ReadonlyMap<string, string>;
}

/**
 * The records behind `Module__Lookup` sources, as the reader sees them. One that the reader cannot
 * open leaves its fields empty, although the lookup itself shows its name.
 */
async function linkedRecords(
  ctx: OrgContext,
  module: string,
  metadata: ModuleMetadata,
  record: RecordData,
  used: ReadonlySet<string>,
  format: FormatOptions,
): Promise<ReadonlyMap<string, LinkedRecord>> {
  const service = getRecordService(ctx);
  const names = new Set(
    [...used].flatMap((path) => linkOf(module, path.split(".")[0] ?? "") ?? []),
  );
  const found = new Map<string, LinkedRecord>();
  for (const name of names) {
    const field = metadata.fields.find(({ apiName }) => apiName === name);
    const value = record.fields[name];
    if (!field) continue;
    if (field.dataType === "ownerlookup") {
      const person = (await listMembers(storedNames(ctx))).find(({ userId }) => userId === value);
      found.set(name, {
        metadata: null,
        module: SENDER_SOURCE,
        texts: new Map([
          ["Name", person?.name ?? ""],
          ["Email", person?.email ?? ""],
        ]),
      });
      continue;
    }
    const target = field.lookup?.module;
    if (field.dataType !== "lookup" || !target) continue;
    try {
      const linked = await service.getModule(target);
      const id = typeof value === "object" && value && "id" in value ? value.id : null;
      const source = `${linkSource(module, name)}.`;
      const wanted = new Set(
        [...used].flatMap((path) =>
          path.startsWith(source) ? [`${target}.${path.slice(source.length)}`] : [],
        ),
      );
      found.set(name, {
        metadata: linked,
        module: target,
        texts:
          typeof id === "string"
            ? await recordTexts(
                ctx,
                target,
                await service.get(target, id),
                wanted,
                format,
                DOCUMENT_TEXT,
              )
            : new Map(),
      });
    } catch (error) {
      if (!(error instanceof NotFoundError || error instanceof ForbiddenError)) throw error;
    }
  }
  return found;
}

/** Rooms of the columns in pixels, from the longest text in each; names and texts share the rest. */
function columnWidths(
  columns: readonly { field: ProductColumn; title: string }[],
  rows: readonly (readonly { text: string }[])[],
  textSize: number,
): number[] {
  const wide = (field: ProductColumn) => field === PRODUCT_NAME_COLUMN || field === "Description";
  return columns.map(({ field, title }, at) => {
    if (wide(field)) return field === PRODUCT_NAME_COLUMN ? 220 : 180;
    const texts = rows.flatMap((row) => (row[at]?.text ?? "").split("\n"));
    const longest = Math.max(
      ...title.split(/\s+/).map(({ length }) => length * 1.1),
      0,
      ...texts.map(({ length }) => length),
    );
    return Math.min(190, Math.max(34, longest * textSize * 0.58 + 14));
  });
}

/**
 * Fills a template with one record. Every value comes from the record service as the reader sees
 * it: a hidden field is not there, and its label goes with it.
 */
export async function fillTemplate(
  ctx: OrgContext,
  {
    module,
    definition,
    record,
    hasLogo,
  }: {
    module: string;
    definition: TemplateDefinition;
    record: RecordData;
    hasLogo: boolean;
  },
): Promise<PrintDocument> {
  const format: FormatOptions = {
    ...(await loadUserFormat(ctx)),
    amountFormat: definition.page.amountFormat,
  };
  const language = supportedLanguage(format.language) ?? defaultLanguage();
  const t = translator(language);
  const translations = await shownTranslations(ctx, language);
  const display = createMetadataDisplayAdapter(
    t,
    language,
    renamedModules(fixtureCustomizationPort().moduleNames(ctx.orgId)),
    translations,
  );
  /** What only a quote, order or invoice has. */
  const parts = isDocumentModule(module) ? DOCUMENT_MODULES[module] : null;
  const visible = await templateRecord(ctx, module, record);
  const { fields } = visible;
  const stored: unknown = parts ? fields[parts.items] : null;
  const lines: readonly Line[] = Array.isArray(stored) ? stored : [];
  const used = fieldsOf(definition);
  const names = parts
    ? new Set([...used, `${module}.${parts.party}`, `${module}.${parts.number}`])
    : used;
  const uses = (source: string) => [...used].some((path) => path.startsWith(`${source}.`));

  const metadata = await getRecordService(ctx).getModule(module);
  const [links, texts, company, sender, variables, codes] = await Promise.all([
    linkedRecords(ctx, module, metadata, record, used, format),
    recordTexts(ctx, module, record, names, format, DOCUMENT_TEXT),
    uses(ORGANIZATION_SOURCE) ? getOrganizationCompanyDetails(ctx) : null,
    uses(SENDER_SOURCE) ? senderTexts(ctx) : null,
    variableTexts(ctx, used, format),
    parts && usesColumn(definition, "Product_Code")
      ? productCodes(ctx, lines)
      : new Map<string, string>(),
  ]);
  const shown = new Map(metadata.fields.map((field) => [field.apiName, field]));

  // Documents are kept in the home currency (ADR 0016 §5).
  const currency = homeCurrencyCode(format);
  const money = (value: unknown) =>
    formatCurrency(typeof value === "number" ? value : 0, currency, format);
  const some = (value: unknown) => (value ? money(value) : "-");

  function lineText(line: Line, at: number, column: ProductColumn): string {
    switch (column) {
      case "Sequence_Number":
        return String(line.Sequence_Number ?? at + 1);
      case "Product_Name": {
        const product: unknown = line.Product_Name;
        return typeof product === "object" && product !== null
          ? String((product as { name?: string }).name ?? "")
          : String(product ?? "");
      }
      case "Product_Code":
        return codes.get(line.Product_Name?.id ?? "") ?? "";
      case "Description":
        return line.Description ?? "";
      case "Quantity":
        return formatQuantity(line.Quantity ?? 0, format);
      case "Discount":
        return some(line.Discount);
      case "Tax":
        return some(line.Tax);
      case "Line_Tax":
        return (
          (line.Line_Tax ?? [])
            .map(
              ({ name, percentage, value }) =>
                `${name} (${t("inventoryTemplates.percent", {
                  value: formatNumber(percentage, format),
                })}): ${money(value)}`,
            )
            .join("\n") || "-"
        );
      case "Net_Total":
        return money(line.Net_Total ?? line.Total);
      default:
        return money(line[column]);
    }
  }

  const organization: Readonly<Record<string, string | null | undefined>> = {
    Name: company?.name,
    Address: company?.address,
    Phone: company?.phone,
    Mobile: company?.mobile,
    Fax: company?.fax,
    Email: company?.email,
    Website: company?.website,
  };
  const singular = display.getModuleSingular(module, metadata.singularLabel);
  const heading = isDocumentModule(module)
    ? t(HEADINGS[module], {
        number: String(fields[DOCUMENT_MODULES[module].number] ?? record.id),
      })
    : recordName(module, record, "") || singular;
  /** Only the header and the footer are written page by page. */
  let hasPages = false;
  const values: MergeValues = (source, field) => {
    if (source === module) return texts.get(field) ?? "";
    const link = linkOf(module, source);
    if (link) return links.get(link)?.texts.get(field) ?? "";
    if (source === ORGANIZATION_SOURCE) return organization[field] ?? "";
    if (source === DOCUMENT_SOURCE)
      return field === "Title"
        ? heading
        : field === "Today"
          ? formatDate(new Date().toISOString(), format)
          : "";
    if (source === SENDER_SOURCE) return sender?.[field] ?? "";
    if (source === VARIABLE_SOURCE) return variables.get(field) ?? "";
    // Known only when the pages are made.
    if (source === PAGE_SOURCE)
      return hasPages && FIXED_FIELDS[PAGE_SOURCE]?.includes(field)
        ? mergeToken(source, field)
        : "";
    const at = LINE_SOURCE.exec(source)?.[1];
    const line = at === undefined ? undefined : lines[Number(at)];
    return line && (PRODUCT_COLUMNS as readonly string[]).includes(field)
      ? lineText(line, Number(at), field as ProductColumn)
      : "";
  };
  const isRow = (text: string) => text.includes(`\${${PRODUCT_SOURCE}.`);
  /** The same row for every product, each naming its own line, so values are filled in one pass. */
  const perLine = (row: string, join = "") => {
    // "Products" is a module of its own where there are no product lines.
    if (!parts || !isRow(row)) return row;
    if (row.length * lines.length > TEXT_MAX) {
      const message = t("inventoryTemplates.tooLong");
      throw new ValidationError({ definition: [message] }, message, "limit");
    }
    return lines
      .map((_, at) => row.replaceAll(`\${${PRODUCT_SOURCE}.`, `\${${PRODUCT_SOURCE}__${at}.`))
      .join(join);
  };
  // Cleaned again: a value may have become part of a link address.
  const merged = (html: string) => cleanTemplateHtml(mergeHtml(html, values, "document"));
  const rows = (html: string) => merged(changeRows(html, (row) => perLine(row)));

  const labelOf = (field: string) => {
    const key = parts ? LABELS[field] : undefined;
    const known = shown.get(field);
    if (key) return display.getFieldText(module, field, key);
    return known ? display.getFieldLabel(module, known) : field;
  };

  function fieldBlock(block: BlockOf<"field">): PrintLeaf[] {
    const { align, background, space } = block;
    const [source = "", reference = ""] = block.field.split(".");
    const dateOnly = reference.endsWith(DATE_ONLY_SUFFIX);
    const field = dateOnly ? reference.slice(0, -DATE_ONLY_SUFFIX.length) : reference;
    // Hidden from the reader or deleted: nothing says that the field is there.
    if (source === module && !shown.has(field)) return [];
    const link = links.get(linkOf(module, source) ?? "");
    const target = link?.metadata?.fields.find(({ apiName }) => apiName === field);
    if (linkOf(module, source) && !(target || (link && !link.metadata))) return [];
    if (dateOnly && (source === module ? shown.get(field) : target)?.dataType !== "datetime")
      return [];
    const value = values(source, reference) ?? "";
    if (!value && !block.keepEmpty) return [];
    const own =
      source === module
        ? labelOf(field)
        : link && target
          ? display.getFieldLabel(link.module, target)
          : fixedLabel(t, link ? OWNER_SOURCE : source, field);
    return [
      {
        type: "field",
        align,
        background,
        space,
        label:
          block.label === "none"
            ? ""
            : block.text ||
              (dateOnly ? t("inventoryTemplates.fields.dateOnly", { label: own }) : own),
        above: block.label === "above",
        value,
      },
    ];
  }

  function products(block: BlockOf<"products">): PrintLeaf {
    const { align, background, space, headBackground, headColor, borders, stripes } = block;
    const columns = block.columns.map(({ field, text }) => ({
      field,
      title: text || t(COLUMN_TITLES[field]),
    }));
    const cells = lines.map((line, at) =>
      columns.map(({ field }) => ({
        text: lineText(line, at, field),
        ...(field === PRODUCT_NAME_COLUMN && block.descriptions && line.Description
          ? { note: line.Description }
          : {}),
        ...(field === PRODUCT_NAME_COLUMN && block.boldProductName ? { bold: true as const } : {}),
      })),
    );
    const widths = columnWidths(columns, cells, definition.page.textSize);
    return {
      type: "products",
      align,
      background,
      space,
      headBackground,
      headColor,
      borders,
      stripes,
      columns: columns.map(({ field, title }, at) => ({
        title,
        align: LEFT_COLUMNS.has(field) ? "left" : "right",
        width: widths[at] ?? null,
      })),
      rows: cells,
    };
  }

  function totals(block: BlockOf<"totals">): PrintLeaf[] {
    const { align, background, space, width } = block;
    const order: readonly TotalRow[] = DISCOUNT_FIRST_FIELDS.includes(parts?.items ?? "")
      ? ["Sub_Total", "Discount", "Tax", "Adjustment", "Grand_Total"]
      : ["Sub_Total", "Tax", "Discount", "Adjustment", "Grand_Total"];
    const rows = order.flatMap((row) => {
      if (!block.rows.includes(row) || !shown.has(row)) return [];
      const strong = row === "Grand_Total";
      if (!fields[row] && !block.keepZero && !strong && row !== "Sub_Total") return [];
      return [
        {
          label: display.getFieldText(module, row, TOTAL_LABELS[row]),
          value: money(fields[row]),
          strong,
        },
      ];
    });
    return rows.length ? [{ type: "totals", align, background, space, width, rows }] : [];
  }

  function leaf(block: LeafBlock): PrintLeaf[] {
    const { align, background, space } = block;
    const look = { align, background, space };
    switch (block.type) {
      case "text":
        return [{ ...look, type: "text", html: merged(block.html) }];
      case "image":
        return block.imageId
          ? [
              {
                ...look,
                type: "image",
                source: block.imageId.toLowerCase(),
                alt: block.alt,
                width: block.width,
              },
            ]
          : [];
      case "logo":
        return hasLogo
          ? [
              {
                ...look,
                type: "image",
                source: "logo",
                alt: t("inventoryTemplates.logo"),
                width: block.width,
              },
            ]
          : [];
      case "line":
        return [{ ...look, type: "line", color: block.color, thickness: block.thickness }];
      case "spacer":
        return [{ ...look, type: "spacer", height: block.height }];
      case "field":
        return fieldBlock(block);
      case "address": {
        const billing = block.address === "Billing";
        return [
          {
            ...look,
            type: "address",
            title:
              block.text ||
              display.getFieldText(
                module,
                `${block.address}_Address`,
                billing ? "records.print.billingAddress" : "records.print.shippingAddress",
              ),
            lines: addressLines(fields, block.address),
            empty: t(
              billing ? "records.print.noBillingAddress" : "records.print.noShippingAddress",
            ),
          },
        ];
      }
      case "table":
        return [
          {
            ...look,
            type: "table",
            header: block.header,
            borders: block.borders,
            rows: block.rows.map((row) => row.map(merged)),
          },
        ];
      case "products":
        return [products(block)];
      case "totals":
        return totals(block);
      case "signature":
        return [
          {
            ...look,
            type: "signature",
            title: block.text || t("inventoryTemplates.signature"),
            width: block.width,
          },
        ];
      case "pageBreak":
        return [{ ...look, type: "pageBreak" }];
    }
  }
  const block = (entry: TemplateBlock): PrintBlock[] =>
    entry.type === "columns"
      ? [
          {
            type: "columns",
            align: entry.align,
            background: entry.background,
            space: entry.space,
            columns: entry.columns.map((column) => column.flatMap(leaf)),
          },
        ]
      : leaf(entry);

  const running = (blocks: readonly LeafBlock[]) => {
    hasPages = true;
    const filled = blocks.flatMap(leaf);
    hasPages = false;
    return filled;
  };

  const partyAndNumber = parts
    ? [parts.party, parts.number]
        .map((field) => safeFileName(texts.get(field) ?? "", "", FILE_PART_MAX_BYTES))
        .filter(Boolean)
        .join(" - ")
    : "";
  const name = recordName(module, visible, "");
  const document = {
    title: parts
      ? partyAndNumber ||
        safeFileName(name, "") ||
        safeFileName(singular, t("inventoryTemplates.print.fileName"))
      : `${singular} - ${name || heading}`,
    language,
    page: definition.page,
    headerOn: "all",
    footerOn: "all",
  } as const;
  if (definition.kind === "design")
    return {
      ...document,
      header: running(definition.header),
      body: definition.body.flatMap(block),
      footer: running(definition.footer),
      headerOn: definition.headerOn,
      footerOn: definition.footerOn,
    };
  const look = { type: "text", align: "left", background: "", space: "none" } as const;
  const html =
    definition.kind === "html"
      ? rows(definition.html)
      : merged(
          `<pre>${definition.text
            .split("\n")
            .map((line) => perLine(escapeHtml(line), "\n"))
            .join("\n")}</pre>`,
        );
  return {
    ...document,
    header: [],
    body: [{ ...look, html }],
    footer: definition.numbers
      ? [{ ...look, align: "center", html: `<p>${PAGE_NUMBER} / ${PAGE_COUNT}</p>` }]
      : [],
  };
}
