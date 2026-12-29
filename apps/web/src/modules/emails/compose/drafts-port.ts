import { type ApiFetchFn, apiFetch, CRM_ORG_HEADER } from "@/lib/api/client/fetch";
import { uploadFile } from "@/lib/api/client/upload";
import { decodeError } from "@/lib/api/wire/errors";

export type RecordRef = { module: string; id: string };
export type DraftAttachment = { id: string; name: string; size: number };
export type DraftContent = {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  bodyHtml: string;
  record: RecordRef | null;
  replyToMessageId?: string;
  /** The sender its writer saw when they sent it, or chose. */
  sender?: { id: string; chosen: boolean };
};
export type MailDraft = DraftContent & {
  id: string;
  updatedAt: string;
  attachments: readonly DraftAttachment[];
  replySenderId?: string;
};
export type MailDraftSummary = {
  id: string;
  to: string;
  subject: string;
  bodyHtml: string;
  updatedAt: string;
  attachmentCount: number;
};

export interface MailDraftsPort {
  list(record?: RecordRef): Promise<readonly MailDraftSummary[]>;
  get(id: string): Promise<MailDraft>;
  save(id: string, content: DraftContent): Promise<{ updatedAt: string }>;
  /** Last chance while the page goes away; the answer is not read. */
  saveOnExit(id: string, content: DraftContent): void;
  discard(id: string): Promise<void>;
  attach(id: string, file: File, onProgress?: (share: number) => void): Promise<DraftAttachment>;
  detach(id: string, attachmentId: string): Promise<void>;
  readAttachment(id: string, attachmentId: string): Promise<Blob>;
  /** Copies the images and attachments of a template into the draft; answers all attachments. */
  addTemplateFiles(id: string, templateId: string): Promise<readonly DraftAttachment[]>;
}

const BASE = "/crm/v2.2/mail/drafts";

function data<T>(body: unknown, valid: (value: Record<string, unknown>) => boolean): T {
  const value = (body as { data?: unknown } | null)?.data;
  if (typeof value !== "object" || value === null || !valid(value as Record<string, unknown>)) {
    throw new Error("Malformed drafts response");
  }
  return value as T;
}

const listeners = new Set<() => void>();
/** Open lists of drafts reload when a compose window has stored or discarded one. */
export function onDraftsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const draftsChanged = () => {
  for (const listener of [...listeners]) listener();
};

export function createHttpDraftsPort(
  orgSlug: string,
  fetcher: ApiFetchFn = (path, options) => apiFetch(orgSlug, path, options),
): MailDraftsPort {
  const at = (id: string) => `${BASE}/${encodeURIComponent(id)}`;
  return {
    async list(record) {
      const query = record
        ? `?${new URLSearchParams({ module: record.module, record: record.id })}`
        : "";
      return data<MailDraftSummary[]>(await fetcher(`${BASE}${query}`), Array.isArray);
    },
    async get(id) {
      return data<MailDraft>(await fetcher(at(id)), (v) => Array.isArray(v.attachments));
    },
    async save(id, content) {
      return data<{ updatedAt: string }>(
        await fetcher(at(id), { method: "PUT", body: content }),
        (v) => typeof v.updatedAt === "string",
      );
    },
    saveOnExit(id, content) {
      void fetch(at(id), {
        method: "PUT",
        credentials: "same-origin",
        keepalive: true,
        headers: { [CRM_ORG_HEADER]: orgSlug, "Content-Type": "application/json" },
        body: JSON.stringify(content),
      }).catch(() => {});
    },
    async discard(id) {
      await fetcher(at(id), { method: "DELETE" });
    },
    async attach(id, file, onProgress) {
      return data<DraftAttachment>(
        await uploadFile(orgSlug, `${at(id)}/attachments`, file, { onProgress }),
        (v) => typeof v.id === "string",
      );
    },
    async detach(id, attachmentId) {
      await fetcher(`${at(id)}/attachments/${encodeURIComponent(attachmentId)}`, {
        method: "DELETE",
      });
    },
    async readAttachment(id, attachmentId) {
      const response = await fetch(`${at(id)}/attachments/${encodeURIComponent(attachmentId)}`, {
        credentials: "same-origin",
        headers: { [CRM_ORG_HEADER]: orgSlug },
      });
      if (!response.ok) {
        throw decodeError(response.status, await response.json().catch(() => null));
      }
      return response.blob();
    },
    async addTemplateFiles(id, templateId) {
      return data<DraftAttachment[]>(
        await fetcher(`${at(id)}/template_files`, { method: "POST", body: { templateId } }),
        Array.isArray,
      );
    },
  };
}

/** Keeps drafts in this page only; for tests and pages outside an organization. */
export function createMemoryDraftsPort(): MailDraftsPort {
  const drafts = new Map<string, MailDraft>();
  const find = (id: string) => {
    const draft = drafts.get(id);
    if (!draft) throw new Error("No such draft");
    return draft;
  };
  const save = (id: string, content: DraftContent) => {
    const updatedAt = new Date().toISOString();
    const attachments = drafts.get(id)?.attachments ?? [];
    drafts.set(id, { ...content, id, updatedAt, attachments });
    return { updatedAt };
  };
  return {
    list: async (record) =>
      [...drafts.values()]
        .filter((d) => !record || (d.record?.id === record.id && d.record.module === record.module))
        .map((d) => ({ ...d, attachmentCount: d.attachments.length })),
    get: async (id) => find(id),
    save: async (id, content) => save(id, content),
    saveOnExit: save,
    discard: async (id) => void drafts.delete(id),
    async attach(id, file) {
      const attachment = { id: crypto.randomUUID(), name: file.name, size: file.size };
      const draft = find(id);
      drafts.set(id, { ...draft, attachments: [...draft.attachments, attachment] });
      return attachment;
    },
    async detach(id, attachmentId) {
      const draft = find(id);
      const attachments = draft.attachments.filter((file) => file.id !== attachmentId);
      drafts.set(id, { ...draft, attachments });
    },
    readAttachment: async () => new Blob([]),
    addTemplateFiles: async (id) => find(id).attachments,
  };
}
