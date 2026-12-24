import type {
  DocumentModule,
  TemplateDefinition,
  TemplateUse,
} from "@crm/core/inventory-templates/model";
import type { PrintDocument } from "@crm/core/inventory-templates/print";
import { type ApiFetchFn, apiFetch, CRM_ORG_HEADER } from "@/lib/api/client/fetch";
import { uploadFile } from "@/lib/api/client/upload";
import { decodeError } from "@/lib/api/wire/errors";
import type {
  MergeField,
  TemplateFolder,
  TemplateListPort,
  TemplateRow,
  TemplateSharing,
} from "@/modules/email-templates/port";

/** Data port of inventory templates: the settings screen, the editor and the print page. */
export interface InventoryTemplateItem extends TemplateRow {
  kind: TemplateDefinition["kind"];
  revision: number;
  isReady: boolean;
  isDefault: boolean;
  canEdit: boolean;
}
export interface InventoryTemplateContent extends InventoryTemplateItem {
  definition: TemplateDefinition;
}
export interface TemplateField extends MergeField {
  custom?: boolean;
  /** Set for a field of a linked record: the lookup it is reached by, and no module for a person. */
  link?: { field: string; label: string; module: string | null };
}
export interface TemplatePreviewResult {
  document: PrintDocument | null;
  recordId: string | null;
  records: readonly { id: string; name: string }[];
}
export interface PrintResult {
  document: PrintDocument;
  templateId: string | null;
  templates: readonly { id: string; name: string; isReady: boolean }[];
}
type PreviewInput = {
  module: string;
  definition: TemplateDefinition;
  recordId: string | null;
};
type PrintInput = { module: DocumentModule; recordId: string; templateId: string | null };

export interface InventoryTemplatesPort extends TemplateListPort<InventoryTemplateItem> {
  get(id: string): Promise<InventoryTemplateContent>;
  create(input: {
    module: string;
    name: string;
    definition: TemplateDefinition;
    folderId: string | null;
  }): Promise<InventoryTemplateContent>;
  update(
    id: string,
    input:
      | { folderId: string | null }
      | { name: string; definition: TemplateDefinition; revision: number },
  ): Promise<InventoryTemplateContent>;
  setDefault(id: string, isDefault: boolean): Promise<void>;
  /** The fields a template can name, and whether the organization has a logo. */
  listFields(module: string): Promise<{ fields: readonly TemplateField[]; hasLogo: boolean }>;
  preview(input: PreviewInput): Promise<TemplatePreviewResult>;
  previewPdf(input: PreviewInput): Promise<File>;
  uploadImage(file: File): Promise<{ imageId: string }>;
  uploadLogo(file: File): Promise<void>;
  removeLogo(): Promise<void>;
  imageUrl(source: string): string;
  print(input: PrintInput): Promise<PrintResult>;
  printPdf(input: PrintInput): Promise<File>;
}

const BASE = "/crm/v2.2/settings/inventory_templates";
type Body = { data: unknown; folders?: unknown; targets?: unknown };

/** The name the server gave the file. */
export function fileNameOf(header: string | null): string {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header ?? "")?.[1];
  try {
    if (encoded) return decodeURIComponent(encoded);
  } catch {
    // The plain name follows.
  }
  return /filename="([^"]+)"/i.exec(header ?? "")?.[1] ?? "document.pdf";
}

export function createInventoryTemplatesPort(
  orgSlug: string,
  /** Templates of documents, or those of mail merge. */
  use: TemplateUse = "document",
  fetcher: ApiFetchFn = (path, options) => apiFetch(orgSlug, path, options),
): InventoryTemplatesPort {
  const at = (id: string, rest = "") => `${BASE}/${encodeURIComponent(id)}${rest}`;
  const folder = (id: string) => `${BASE}/folders/${encodeURIComponent(id)}`;
  const send = async <T>(
    path: string,
    method?: "POST" | "PUT" | "PATCH" | "DELETE",
    body?: unknown,
  ) => ((await fetcher(path, method ? { method, body } : undefined)) as Body).data as T;
  async function pdf(path: string, body: unknown): Promise<File> {
    const response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { [CRM_ORG_HEADER]: orgSlug, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw decodeError(response.status, await response.json().catch(() => null));
    return new File(
      [await response.blob()],
      fileNameOf(response.headers.get("Content-Disposition")),
      { type: "application/pdf" },
    );
  }
  const imageUrl = (source: string) =>
    `${BASE}/images/${encodeURIComponent(source)}?${new URLSearchParams({ org: orgSlug })}`;
  return {
    async list() {
      const { data, folders } = (await fetcher(`${BASE}?${new URLSearchParams({ use })}`)) as Body;
      return {
        templates: data as InventoryTemplateItem[],
        folders: folders as TemplateFolder[],
      };
    },
    get: (id) => send(at(id)),
    create: (input) => send(BASE, "POST", { ...input, use }),
    update: (id, input) => send(at(id), "PATCH", input),
    clone: (id, name) => send(at(id, "/clone"), "POST", { name }),
    remove: (id) => send(at(id), "DELETE"),
    setFavorite: (id, favorite) => send(at(id, "/favorite"), favorite ? "PUT" : "DELETE"),
    setDefault: (id, isDefault) => send(at(id, "/default"), isDefault ? "PUT" : "DELETE"),
    async getSharing(id) {
      const { data, targets } = (await fetcher(at(id, "/sharing"))) as Body;
      return { ...(data as TemplateSharing), targets: targets as TemplateSharing["targets"] };
    },
    setSharing: (id, sharing) => send(at(id, "/sharing"), "PUT", sharing),
    createFolder: (name) => send(`${BASE}/folders`, "POST", { name, use }),
    renameFolder: (id, name) => send(folder(id), "PATCH", { name }),
    removeFolder: (id) => send(folder(id), "DELETE"),
    async listFields(module) {
      const path = `${BASE}/fields?${new URLSearchParams({ module, use })}`;
      const { data, hasLogo } = (await fetcher(path)) as Body & { hasLogo: boolean };
      return { fields: data as TemplateField[], hasLogo };
    },
    preview: async (input) =>
      (
        (await fetcher(`${BASE}/preview`, {
          method: "POST",
          body: { ...input, use },
          read: true,
        })) as Body
      ).data as TemplatePreviewResult,
    previewPdf: (input) => pdf(`${BASE}/preview/pdf`, { ...input, use }),
    uploadImage: async (file) =>
      ((await uploadFile(orgSlug, `${BASE}/images`, file)) as { data: { imageId: string } }).data,
    async uploadLogo(file) {
      await uploadFile(orgSlug, `${BASE}/images?use=logo`, file);
    },
    removeLogo: () => send(`${BASE}/images/logo`, "DELETE"),
    imageUrl,
    print: ({ module, recordId, templateId }) =>
      send(
        `${BASE}/print?${new URLSearchParams({
          module,
          record: recordId,
          ...(templateId ? { template: templateId } : {}),
        })}`,
      ),
    printPdf: (input) => pdf(`${BASE}/print/pdf`, input),
  };
}
