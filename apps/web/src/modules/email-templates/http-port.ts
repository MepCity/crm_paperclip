import { type ApiFetchFn, apiFetch } from "@/lib/api/client/fetch";
import { uploadFile } from "@/lib/api/client/upload";
import { readFile } from "@/modules/emails/email-images";
import type {
  EmailTemplateContent,
  EmailTemplateFolder,
  EmailTemplateItem,
  EmailTemplatesPort,
  MergeField,
  RenderedTemplate,
  TemplateFile,
  TemplatePreview,
  TemplateSharing,
} from "./port";

const BASE = "/crm/v2.2/settings/email_templates";

type Body = Record<string, unknown>;
const isObject = (value: unknown): value is Body =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads `data` and refuses an answer whose named parts are not text or a list. */
function read<T>(body: unknown, texts: readonly string[], lists: readonly string[] = []): T {
  const value = isObject(body) ? body.data : undefined;
  if (
    !isObject(value) ||
    texts.some((key) => typeof value[key] !== "string") ||
    lists.some((key) => !Array.isArray(value[key]))
  ) {
    throw new Error("Malformed email template response");
  }
  return value as T;
}

function rows<T>(value: unknown, texts: readonly string[]): T[] {
  if (
    !Array.isArray(value) ||
    !value.every((row) => isObject(row) && texts.every((key) => typeof row[key] === "string"))
  ) {
    throw new Error("Malformed email template response");
  }
  return value as T[];
}

export function createHttpTemplatesPort(
  orgSlug: string,
  fetcher: ApiFetchFn = (path, options) => apiFetch(orgSlug, path, options),
): EmailTemplatesPort {
  const at = (id: string, rest = "") => `${BASE}/${encodeURIComponent(id)}${rest}`;
  const folder = (id: string) => `${BASE}/folders/${encodeURIComponent(id)}`;
  const content = (body: unknown) =>
    read<EmailTemplateContent>(
      body,
      ["id", "name", "module", "subject", "bodyHtml"],
      ["attachments"],
    );
  return {
    async list() {
      const body = await fetcher(BASE);
      return {
        templates: rows<EmailTemplateItem>(isObject(body) ? body.data : null, [
          "id",
          "name",
          "module",
          "modifiedAt",
        ]),
        folders: rows<EmailTemplateFolder>(isObject(body) ? body.folders : null, ["id", "name"]),
      };
    },
    get: async (id) => content(await fetcher(at(id))),
    create: async (input) => content(await fetcher(BASE, { method: "POST", body: input })),
    update: async (id, input) => content(await fetcher(at(id), { method: "PATCH", body: input })),
    clone: async (id, name) =>
      content(await fetcher(at(id, "/clone"), { method: "POST", body: { name } })),
    async remove(id) {
      await fetcher(at(id), { method: "DELETE" });
    },
    async setFavorite(id, favorite) {
      await fetcher(at(id, "/favorite"), { method: favorite ? "PUT" : "DELETE" });
    },
    async getSharing(id) {
      const body = await fetcher(at(id, "/sharing"));
      const sharing = read<Omit<TemplateSharing, "targets">>(body, ["visibility"], ["shares"]);
      return { ...sharing, targets: (body as { targets: TemplateSharing["targets"] }).targets };
    },
    async setSharing(id, sharing) {
      await fetcher(at(id, "/sharing"), { method: "PUT", body: sharing });
    },
    createFolder: async (name) =>
      read<EmailTemplateFolder>(
        await fetcher(`${BASE}/folders`, { method: "POST", body: { name } }),
        ["id", "name"],
      ),
    async renameFolder(id, name) {
      await fetcher(folder(id), { method: "PATCH", body: { name } });
    },
    async removeFolder(id) {
      await fetcher(folder(id), { method: "DELETE" });
    },
    async listMergeFields(module) {
      const body = await fetcher(`${BASE}/merge_fields?${new URLSearchParams({ module })}`);
      return rows<MergeField>(isObject(body) ? body.data : null, ["module", "name", "label"]);
    },
    async listUnsubscribeLinks() {
      const body = await fetcher("/crm/v2.2/settings/unsubscribe_links");
      return rows<{ id: string; name: string }>(isObject(body) ? body.data : null, ["id", "name"]);
    },
    preview: async (input) =>
      read<TemplatePreview>(
        await fetcher(`${BASE}/preview`, { method: "POST", body: input }),
        ["subject", "bodyHtml"],
        ["records"],
      ),
    uploadAttachment: async (file) =>
      read<TemplateFile>(await uploadFile(orgSlug, `${BASE}/files`, file), ["id", "name"]),
    uploadImage: async (file) =>
      read<{ imageId: string }>(await uploadFile(orgSlug, `${BASE}/files?use=image`, file), [
        "imageId",
      ]),
    readAttachment: (id) => readFile(orgSlug, `${BASE}/files/${encodeURIComponent(id)}`),
    readImage: (id) => readFile(orgSlug, `/crm/v2.2/mail/images/${encodeURIComponent(id)}`),
    render: async (id, record) =>
      read<RenderedTemplate>(
        await fetcher(at(id, "/render"), {
          method: "POST",
          body: { record: record && { module: record.module, recordId: record.id } },
        }),
        ["subject", "bodyHtml"],
      ),
  };
}
