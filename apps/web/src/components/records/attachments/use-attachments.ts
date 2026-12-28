"use client";

import { supportsAttachmentCard } from "@crm/core/attachments/modules";
import { type FormatOptions, formatDate } from "@crm/core/format";
import type { ModuleApiName } from "@crm/core/records";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { toast } from "@/components/ui/toast";
import type { MessageKey } from "@/i18n/catalogs";
import { apiFetch, CRM_ORG_HEADER } from "@/lib/api/client/fetch";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { useFormat } from "@/lib/format-context";
import { useStableTranslations } from "@/lib/records/use-stable-translations";
import type { AttachmentRow } from "./attachments-card";

/** Provisional record selection budget (OQ-01, P1): 10 files / 100 MB combined (decimal MB). */
export const MAX_FILES = 10;
export const MAX_TOTAL_BYTES = 100_000_000;
export const BUDGET_MESSAGE =
  "You can attach up to 10 files with a total size of 100 MB at a time.";

interface WireAttachment {
  id: string;
  File_Name: string;
  Size: number;
  $type: "file" | "link";
  $link_url?: string;
  Created_Time: string;
  Created_By: { id: string; name: string } | null;
}

export interface UploadState {
  id: string;
  name: string;
  /** Undefined while the browser sends the file without reporting bytes. */
  progress: number | undefined;
  error?: string;
}

export function withinBudget(files: readonly { size: number }[]): boolean {
  return (
    files.length <= MAX_FILES && files.reduce((sum, file) => sum + file.size, 0) <= MAX_TOTAL_BYTES
  );
}

function attachmentsPath(module: string, id: string, attachmentId?: string): string {
  const base = `/crm/v2.2/${encodeURIComponent(module)}/${encodeURIComponent(id)}/Attachments`;
  return attachmentId ? `${base}/${encodeURIComponent(attachmentId)}` : base;
}

function toRow(item: WireAttachment, format: FormatOptions): AttachmentRow {
  return {
    id: item.id,
    fileName: item.File_Name,
    size: Number(item.Size) || 0,
    type: item.$type,
    ...(item.$type === "link" && item.$link_url ? { linkUrl: item.$link_url } : {}),
    attachedBy: item.Created_By?.name ?? "",
    createdTime: formatDate(item.Created_Time, format),
  };
}

export function attachmentsKey(orgSlug: string, module: string, id: string) {
  return ["attachments", orgSlug, module, id] as const;
}

function uploadErrorKey(status: number): MessageKey {
  if (status === 413) return "recordUi.attachments.tooLarge";
  if (status === 415) return "recordUi.attachments.unsupportedType";
  return "recordUi.attachments.attachFileFailed";
}

export interface UseAttachments {
  rows: AttachmentRow[];
  total: number;
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  uploading: UploadState[];
  upload: (files: File[]) => Promise<void>;
  attachLink: (url: string) => Promise<void>;
  /** Copies the current version of a Documents file to the record. */
  attachDocument: (documentId: string) => Promise<void>;
  download: (row: AttachmentRow) => Promise<void>;
  remove: (row: AttachmentRow) => Promise<void>;
}

const PAGE_SIZE = 20;

export function useAttachments(
  parentModule: ModuleApiName,
  parentId: string,
  options: { enabled?: boolean } = {},
): UseAttachments {
  const orgSlug = useOrgSlug();
  const format = useFormat();
  const t = useStableTranslations();
  const queryClient = useQueryClient();
  const key = attachmentsKey(orgSlug, parentModule, parentId);
  const scope = JSON.stringify(key);
  // Pages load on demand (the card's "Show more"); never the whole list up front.
  const query = useInfiniteQuery({
    queryKey: key,
    enabled: options.enabled ?? supportsAttachmentCard(parentModule),
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => {
      const body = (await apiFetch(
        orgSlug,
        `${attachmentsPath(parentModule, parentId)}?page=${pageParam}&per_page=${PAGE_SIZE}`,
      )) as { data?: WireAttachment[]; info?: { more_records?: boolean; total?: number } } | null;
      return {
        items: body?.data ?? [],
        more: Boolean(body?.info?.more_records),
        total: body?.info?.total,
      };
    },
    getNextPageParam: (last, all) => (last.more ? all.length + 1 : undefined),
  });
  const loaded = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  const [uploads, setUploads] = useState<(UploadState & { scope: string })[]>([]);
  const uploadQueue = useRef(Promise.resolve());
  const refresh = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: key }),
      queryClient.invalidateQueries({ queryKey: apiKeys.timelines(orgSlug) }),
    ]);
  }, [queryClient, key, orgSlug]);

  const upload = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      if (!withinBudget(files)) {
        toast({ variant: "danger", title: t("recordUi.attachments.budget") });
        return;
      }
      const batch = crypto.randomUUID();
      const queued = files.map((file, index) => ({
        file,
        row: { id: `${batch}-${index}`, name: file.name, progress: 0, scope },
      }));
      setUploads((current) => [...current, ...queued.map(({ row }) => row)]);
      const update = (id: string, progress: UploadState["progress"], error?: string) =>
        setUploads((current) =>
          current.map((row) =>
            row.id === id ? { ...row, progress, ...(error ? { error } : {}) } : row,
          ),
        );

      const run = uploadQueue.current.then(async () => {
        const completed = new Set<string>();
        for (const { file, row } of queued) {
          update(row.id, undefined);
          let error: string | undefined;
          try {
            const form = new FormData();
            form.set("file", file, file.name);
            const response = await fetch(attachmentsPath(parentModule, parentId), {
              method: "POST",
              credentials: "same-origin",
              headers: { [CRM_ORG_HEADER]: orgSlug, "X-Upload-Batch": batch },
              body: form,
            });
            if (!response.ok) error = t(uploadErrorKey(response.status));
          } catch {
            error = t(uploadErrorKey(0));
          }
          if (error === undefined) completed.add(row.id);
          update(row.id, error === undefined ? 100 : undefined, error);
        }
        await refresh();
        setUploads((current) => current.filter((row) => !completed.has(row.id)));
      });
      uploadQueue.current = run.catch(() => undefined);
      await uploadQueue.current;
    },
    [orgSlug, parentModule, parentId, refresh, scope, t],
  );

  const attachFrom = useCallback(
    async (field: "attachmentUrl" | "documentId", value: string) => {
      const form = new FormData();
      form.set(field, value);
      await apiFetch(orgSlug, attachmentsPath(parentModule, parentId), { method: "POST", form });
      await refresh();
    },
    [orgSlug, parentModule, parentId, refresh],
  );
  const attachLink = useCallback((url: string) => attachFrom("attachmentUrl", url), [attachFrom]);
  const attachDocument = useCallback((id: string) => attachFrom("documentId", id), [attachFrom]);

  const download = useCallback(
    async (row: AttachmentRow) => {
      const response = await fetch(attachmentsPath(parentModule, parentId, row.id), {
        credentials: "same-origin",
        headers: { [CRM_ORG_HEADER]: orgSlug },
      });
      if (!response.ok) {
        toast({ variant: "danger", title: t("recordUi.attachments.downloadFailed") });
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = row.fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    },
    [orgSlug, parentModule, parentId, t],
  );

  const remove = useCallback(
    async (row: AttachmentRow) => {
      await apiFetch(orgSlug, attachmentsPath(parentModule, parentId, row.id), {
        method: "DELETE",
      });
      await refresh();
    },
    [orgSlug, parentModule, parentId, refresh],
  );

  const rows = useMemo(() => loaded.map((item) => toRow(item, format)), [loaded, format]);
  return {
    rows,
    total: query.data?.pages.at(-1)?.total ?? rows.length,
    loading: query.isLoading,
    error: query.isError ? t("recordUi.attachments.loadFailed") : null,
    hasMore: Boolean(query.hasNextPage),
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
    uploading: uploads.filter((row) => row.scope === scope),
    upload,
    attachLink,
    attachDocument,
    download,
    remove,
  };
}
