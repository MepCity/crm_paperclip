import { build, type Draft, field, row, stack } from "./build";
import type { CanvasDefinition, CanvasPage, ListStyle } from "./model";

/** What a ready-made list design shows of a module. Fields that do not exist are left out. */
interface ListFacts {
  /** The field that names a record. */
  name: string;
  under: string;
  badge: string;
  contact: readonly (readonly [string, "mail" | "phone" | "globe" | "calendar" | "money"])[];
  more: readonly string[];
}

export const LIST_FACTS: Readonly<Record<string, ListFacts>> = {
  Leads: {
    name: "Full_Name",
    under: "Company",
    badge: "Lead_Status",
    contact: [
      ["Email", "mail"],
      ["Phone", "phone"],
    ],
    more: ["Lead_Source", "Created_Time"],
  },
  Contacts: {
    name: "Full_Name",
    under: "Account_Name",
    badge: "Title",
    contact: [
      ["Email", "mail"],
      ["Phone", "phone"],
    ],
    more: ["Department", "Modified_Time"],
  },
  Accounts: {
    name: "Account_Name",
    under: "Industry",
    badge: "Account_Type",
    contact: [
      ["Phone", "phone"],
      ["Website", "globe"],
    ],
    more: ["Billing_City", "Modified_Time"],
  },
  Deals: {
    name: "Deal_Name",
    under: "Account_Name",
    badge: "Stage",
    contact: [
      ["Amount", "money"],
      ["Closing_Date", "calendar"],
    ],
    more: ["Probability", "Contact_Name"],
  },
  Products: {
    name: "Product_Name",
    under: "Product_Category",
    badge: "Product_Code",
    contact: [["Unit_Price", "money"]],
    more: ["Qty_in_Stock", "Vendor_Name"],
  },
};
/** Modules whose lists come with ready-made designs, as in the reference. */
export const READY_LIST_MODULES = ["Leads", "Contacts", "Accounts", "Deals", "Products"] as const;

const BLUE = "#1d4ed8";
const MUTED = "#5b6478";
const LINE = "#d9deea";
const badgeStyle = {
  fontSize: 12,
  weight: 600 as const,
  color: "#3730a3",
  background: "#e8eaff",
  radius: 10,
  padding: [2, 8, 2, 8] as [number, number, number, number],
};
const nameStyle = { fontSize: 15, weight: 600 as const, color: BLUE };
const small = { fontSize: 13, color: MUTED };

const contacts = (facts: ListFacts): Draft[] =>
  facts.contact.map(([name, icon]) => field(name, { icon, valueStyle: { fontSize: 13 } }));
const owner = row([{ type: "image", image: "owner", size: 24, round: true }, field("Owner")], {
  gap: 6,
  wrap: false,
});

const custom = (facts: ListFacts): CanvasDefinition =>
  build(
    {
      style: {
        background: "#ffffff",
        padding: [12, 16, 12, 16],
        border: { width: 1, line: "solid", color: LINE, side: "bottom" },
      },
      gap: 8,
      maxWidth: null,
      hover: { background: "#f5f7fc" },
    },
    [
      row([
        { type: "image", image: "record", size: 44, round: true },
        stack(
          [
            row(
              [
                field(facts.name, { valueStyle: nameStyle }),
                field(facts.badge, { valueStyle: badgeStyle }),
              ],
              {
                gap: 8,
              },
            ),
            field(facts.under, { valueStyle: small }),
          ],
          { style: { width: { value: 34, unit: "%" } } },
        ),
        stack(contacts(facts), { style: { width: { value: 24, unit: "%" } } }),
        stack(
          [
            owner,
            ...facts.more.map((name) =>
              field(name, { label: "left", labelStyle: small, valueStyle: { fontSize: 13 } }),
            ),
          ],
          {
            style: { width: { value: 28, unit: "%" } },
          },
        ),
      ]),
    ],
  );

const tile = (facts: ListFacts): CanvasDefinition =>
  build(
    {
      style: {
        background: "#ffffff",
        padding: [16, 16, 16, 16],
        radius: 10,
        border: { width: 1, line: "solid", color: LINE, side: "all" },
      },
      gap: 10,
      maxWidth: null,
      tileWidth: 300,
      hover: { border: "#5464f2" },
    },
    [
      row(
        [
          { type: "image", image: "record", size: 40, round: true },
          stack(
            [
              field(facts.name, { valueStyle: nameStyle }),
              field(facts.under, { valueStyle: small }),
            ],
            {
              gap: 0,
            },
          ),
        ],
        { wrap: false },
      ),
      field(facts.badge, { valueStyle: badgeStyle }),
      { type: "line", direction: "horizontal", thickness: 1, style: { color: LINE } },
      ...contacts(facts),
      owner,
    ],
  );

const titled = (name: string, valueStyle = {}): Draft => ({
  type: "column",
  children: [field(name, { valueStyle: { fontSize: 13, ...valueStyle } })],
});
const table = (facts: ListFacts): CanvasDefinition =>
  build(
    {
      style: { background: "#ffffff", padding: [8, 12, 8, 12] },
      gap: 0,
      maxWidth: null,
      hover: { background: "#f5f7fc" },
    },
    [
      {
        type: "column",
        sticky: true,
        style: { width: { value: 280, unit: "px" } },
        children: [
          row(
            [
              { type: "image", image: "record", size: 34, round: true },
              stack(
                [
                  field(facts.name, { valueStyle: { ...nameStyle, fontSize: 14 } }),
                  field(facts.under, { valueStyle: small }),
                ],
                {
                  gap: 0,
                },
              ),
            ],
            { gap: 10, wrap: false },
          ),
        ],
      },
      titled(facts.badge, badgeStyle),
      ...facts.contact.map(([name]) => titled(name)),
      ...facts.more.map((name) => titled(name)),
      { type: "column", children: [owner] },
    ],
  );

const LEGACY_MAKERS: Readonly<Record<ListStyle, (facts: ListFacts) => CanvasDefinition>> = {
  custom,
  tile,
  table,
};

/** Without the parts whose field the module does not have. */
function known(definition: CanvasDefinition, fields: ReadonlySet<string>): CanvasDefinition {
  const nodes = { ...definition.nodes };
  const keep = (id: string): boolean => {
    const part = nodes[id];
    if (!part) return false;
    if (part.type === "field" && !fields.has(part.field)) {
      delete nodes[id];
      return false;
    }
    if ("children" in part) {
      const children = part.children.filter(keep);
      if (part.children.length && !children.length) {
        delete nodes[id];
        return false;
      }
      nodes[id] = { ...part, children } as typeof part;
    }
    return true;
  };
  return { ...definition, root: definition.root.filter(keep), nodes };
}

/** The previous defaults identify stored layouts that were never customized. */
export function legacyReadyList(
  module: string,
  style: ListStyle,
  fields: readonly string[],
  nameField?: string,
): CanvasDefinition {
  const rest = fields.filter((name) => name !== nameField && name !== "Owner");
  const facts = LIST_FACTS[module] ?? {
    name: nameField ?? rest[0] ?? "id",
    under: rest[0] ?? "",
    badge: rest[1] ?? "",
    contact: [],
    more: rest.slice(2, 5),
  };
  return known(LEGACY_MAKERS[style](facts), new Set(fields));
}

/** The fields outside the main name, grouping and contact information. */
const PROFILES: Readonly<Record<string, { title?: string; detail: readonly string[] }>> = {
  Leads: { title: "Designation", detail: ["Lead_Source", "Industry"] },
  Contacts: { title: "Title", detail: ["Lead_Source", "Department"] },
  Accounts: { detail: ["Billing_City", "Employees"] },
  Deals: { detail: ["Probability", "Contact_Name"] },
  Products: { detail: ["Qty_in_Stock", "Vendor_Name"] },
};

const labelled = (name: string | undefined): Draft | null =>
  name ? field(name, { label: "left" }) : null;

const picture = (size: number): Draft => ({ type: "image", image: "record", size, round: false });

/** Defaults use theme ink and surfaces so they can be read in both themes. */
export function readyList(
  module: string,
  style: ListStyle,
  fields: readonly string[],
  nameField?: string,
): CanvasDefinition {
  const rest = fields.filter((name) => name !== nameField && name !== "Owner");
  const facts = LIST_FACTS[module] ?? {
    name: nameField ?? rest[0] ?? "id",
    under: rest[0] ?? "",
    badge: rest[1] ?? "",
    contact: [],
    more: rest.slice(2, 5),
  };
  const { title, detail } = PROFILES[module] ?? { detail: facts.more };
  const subtitle = title ?? facts.under;
  const taken = new Set([facts.name, facts.badge]);
  const labels = [...new Set([title, facts.under])].filter((name) => name && !taken.has(name));
  const name = (fontSize: number) => field(facts.name, { valueStyle: { fontSize, weight: 600 } });
  const status = field(facts.badge, {
    valueStyle: { fontSize: 13, weight: style === "tile" ? 600 : 500 },
  });
  const contact = facts.contact.map(([apiName, icon]) =>
    field(apiName, { ...(icon === "mail" ? {} : { icon }) }),
  );
  const time = module === "Leads" ? "Created_Time" : "Modified_Time";
  const main = (parts: readonly (Draft | null)[]) =>
    stack(parts, { style: { width: { value: 62, unit: "%" } } });
  const page = { gap: 4, maxWidth: null };
  const available = new Set(fields);
  const make = (drafts: readonly Draft[], options: CanvasPage = page) =>
    known(build(options, drafts), available);

  if (style === "custom") {
    return make([
      row(
        [
          picture(58),
          main([
            row([name(17), status]),
            row(labels.map(labelled)),
            row(contact),
            row(detail.map(labelled)),
          ]),
          row(
            [
              { type: "image", image: "owner", size: 24, round: true },
              stack([field("Owner", { valueStyle: { weight: 600 } }), field(time)], { gap: 0 }),
            ],
            { gap: 6, wrap: false, justify: "end" },
          ),
        ],
        { align: "start" },
      ),
    ]);
  }

  if (style === "tile") {
    const head = row([picture(50), stack([name(14), status])], { wrap: false });
    return make(
      [
        head,
        ...labels.flatMap((apiName) => labelled(apiName) ?? []),
        ...detail.slice(1).flatMap((apiName) => labelled(apiName) ?? []),
        ...contact,
        ...detail.slice(0, 1).flatMap((apiName) => labelled(apiName) ?? []),
      ],
      { ...page, tileWidth: 336 },
    );
  }

  const nameColumn: Draft = {
    type: "column",
    sticky: true,
    children: [
      row(
        [
          picture(30),
          name(14),
          ...(subtitle !== facts.badge ? [field(subtitle, { valueStyle: { fontSize: 12 } })] : []),
        ],
        { gap: 8, wrap: false },
      ),
    ],
  };
  return make([
    nameColumn,
    { type: "column", children: [status] },
    ...facts.contact.map(([apiName]) => titled(apiName)),
    ...detail.filter((apiName) => apiName !== subtitle).map((apiName) => titled(apiName)),
    { type: "column", children: [field("Owner", { valueStyle: { weight: 600 } })] },
  ]);
}

export const readyKey = (module: string, style: ListStyle): string => `${module}:${style}`;
