import type { DocumentMerge, MergeInput } from "@crm/core/document-merges/model";
import type { PrintDocument } from "@crm/core/inventory-templates/print";
import { type ApiFetchFn, apiFetch, CRM_ORG_HEADER } from "@/lib/api/client/fetch";
import { decodeError } from "@/lib/api/wire/errors";
import {
  createInventoryTemplatesPort,
  fileNameOf,
  type InventoryTemplateItem,
} from "@/modules/inventory-templates/port";

/** Mail merge from a record or from the selected records of a list. */
export interface DocumentMergePort {
  templates(module: string): Promise<readonly Pick<InventoryTemplateItem, "id" | "name">[]>;
  preview(input: { module: string; templateId: string; recordId: string }): Promise<PrintDocument>;
  start(input: MergeInput): Promise<DocumentMerge>;
  get(id: string): Promise<DocumentMerge>;
  /** For a link: the browser saves the file without holding all of it. */
  fileUrl(id: string): string;
  file(id: string): Promise<File>;
  imageUrl(source: string): string;
}

const BASE = "/crm/v2.2/document_merges";

export function createDocumentMergePort(
  orgSlug: string,
  fetcher: ApiFetchFn = (path, options) => apiFetch(orgSlug, path, options),
): DocumentMergePort {
  const at = (id: string) => `${BASE}/${encodeURIComponent(id)}`;
  const data = async <T>(answer: Promise<unknown>) => ((await answer) as { data: T }).data;
  const fileUrl = (id: string) => `${at(id)}/file?${new URLSearchParams({ org: orgSlug })}`;
  return {
    templates: (module) =>
      data(
        fetcher(
          `/crm/v2.2/settings/inventory_templates?${new URLSearchParams({ use: "merge", module })}`,
        ),
      ),
    preview: (input) =>
      data(fetcher(`${BASE}/preview`, { method: "POST", body: input, read: true })),
    start: (input) => data(fetcher(BASE, { method: "POST", body: input })),
    get: (id) => data(fetcher(at(id), { background: true })),
    fileUrl,
    async file(id) {
      const response = await fetch(fileUrl(id), {
        credentials: "same-origin",
        headers: { [CRM_ORG_HEADER]: orgSlug },
      });
      if (!response.ok) throw decodeError(response.status, await response.json().catch(() => null));
      return new File(
        [await response.blob()],
        fileNameOf(response.headers.get("Content-Disposition")),
        { type: response.headers.get("Content-Type") ?? "application/pdf" },
      );
    },
    imageUrl: createInventoryTemplatesPort(orgSlug).imageUrl,
  };
}

/** Lets the browser save the file behind an address of this application. */
export function saveFrom(url: string): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}
