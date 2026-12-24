import {
  FIXED_FIELDS,
  INVENTORY_TEMPLATE_MODULES,
  PRODUCT_COLUMNS,
} from "@crm/core/inventory-templates/model";
import { READY_NAMES, standardDefinition } from "@crm/core/inventory-templates/ready";
import { vi } from "vitest";
import type { InventoryTemplateContent, InventoryTemplatesPort, TemplateField } from "./port";

const fields = (module: string): TemplateField[] => [
  ...[
    "Subject",
    "Account_Name",
    "Contact_Name",
    "Vendor_Name",
    "Valid_Till",
    "Due_Date",
    "PO_Date",
    "Invoice_Date",
    "Terms_and_Conditions",
    "Grand_Total",
  ].map((name) => ({ module, name, label: name.replaceAll("_", " ") })),
  ...PRODUCT_COLUMNS.map((name) => ({ module: "Products", name, label: name })),
  ...Object.entries(FIXED_FIELDS).flatMap(([module, names]) =>
    names.map((name) => ({ module, name, label: name })),
  ),
];

/** Templates in memory: the ready ones, and `more`. */
export function createTestPort(more: readonly Partial<InventoryTemplateContent>[] = []) {
  const ready = INVENTORY_TEMPLATE_MODULES.map(
    (module): InventoryTemplateContent => ({
      id: `ready-${module}`,
      module,
      name: READY_NAMES[module],
      kind: "design",
      revision: 1,
      isReady: true,
      visibility: "public",
      folderId: null,
      modifiedBy: "Ada",
      modifiedAt: "2026-01-02T03:04:05.000Z",
      lastUsedAt: null,
      isFavorite: false,
      isMine: false,
      isDefault: true,
      canEdit: true,
      definition: standardDefinition(module),
    }),
  );
  const base = ready[0] as InventoryTemplateContent;
  const templates = [
    ...ready,
    ...more.map((entry, at) => ({
      ...base,
      id: `template-${at + 1}`,
      isReady: false,
      isDefault: false,
      isMine: true,
      visibility: "private" as const,
      ...entry,
    })),
  ];
  const find = async (id: string) => {
    const found = templates.find((entry) => entry.id === id);
    if (!found) throw new Error("missing");
    return found;
  };
  const none = async () => {};
  return {
    list: vi.fn(async () => ({ templates, folders: [] })),
    get: vi.fn(find),
    create: vi.fn(async (input) => ({ ...base, ...input, id: "new" })),
    update: vi.fn(async (id, input) => ({ ...(await find(id)), ...input })),
    clone: vi.fn(none),
    remove: vi.fn(none),
    setFavorite: vi.fn(none),
    setDefault: vi.fn(none),
    getSharing: vi.fn(async () => ({
      visibility: "private" as const,
      publicEdit: false,
      shares: [],
      targets: {
        users: [{ id: "u", name: "Grace" }],
        roles: [],
        groups: [{ id: "g", name: "Sales" }],
      },
    })),
    setSharing: vi.fn(none),
    createFolder: vi.fn(async (name) => ({ id: "f", name, isMine: true })),
    renameFolder: vi.fn(none),
    removeFolder: vi.fn(none),
    listFields: vi.fn(async (module) => ({ fields: fields(module), hasLogo: false })),
    preview: vi.fn(async () => ({ document: null, recordId: null, records: [] })),
    previewPdf: vi.fn(async () => new File([], "x.pdf")),
    uploadImage: vi.fn(async () => ({ imageId: crypto.randomUUID() })),
    uploadLogo: vi.fn(none),
    removeLogo: vi.fn(none),
    imageUrl: (source) => `/images/${source}`,
    print: vi.fn(async () => {
      throw new Error("unused");
    }),
    printPdf: vi.fn(async () => new File([], "x.pdf")),
  } satisfies InventoryTemplatesPort;
}
