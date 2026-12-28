"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { safeAttachmentUrl } from "@/lib/attachments/safe-url";
import { type AttachSource, AttachSourceMenu } from "./attach-source-menu";
import type { UploadState } from "./use-attachments";

export type { AttachSource };

export interface AttachmentRow {
  id: string;
  fileName: string;
  size: number;
  type: "file" | "link";
  linkUrl?: string;
  attachedBy: string;
  createdTime: string;
}

export interface AttachmentsCardProps {
  rows: AttachmentRow[];
  total?: number;
  loading?: boolean;
  error?: string | null;
  uploading?: UploadState[];
  onAttach: (source: AttachSource) => void;
  onFilesSelected: (files: File[]) => void;
  onDownload: (row: AttachmentRow) => void;
  onDelete: (row: AttachmentRow) => Promise<void> | void;
  /** More pages exist on the server; shows the "Show more" control. */
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  canEdit?: boolean;
  /** Rail jump target (AT-01). */
  targetId?: string;
}

/** Decimal sizes: KB below 1 MB, MB above. */
export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(1)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export function AttachmentsCard({
  rows,
  total = rows.length,
  loading,
  error,
  uploading = [],
  onAttach,
  onFilesSelected,
  onDownload,
  onDelete,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  canEdit = true,
  targetId = "attachments",
}: AttachmentsCardProps) {
  const t = useUiTranslations();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pendingDelete, setPendingDelete] = useState<AttachmentRow | null>(null);

  function handleAttach(source: AttachSource) {
    if (source === "upload") inputRef.current?.click();
    onAttach(source);
  }

  const visibleRows = loading || error ? [] : rows;
  const showMore = !loading && !error && hasMore;
  const isEmpty = visibleRows.length === 0 && uploading.length === 0;

  return (
    <section
      id={targetId}
      aria-label={t("metadata.relatedLists.attachments")}
      data-related-card="attachments"
      className="detail-card border border-panel-border"
    >
      <div className="flex items-center justify-between min-h-(--size-list-header-height) py-2 border-b border-panel-border">
        <div className="flex items-center gap-3">
          <h3 className="text-md font-bold text-text-strong">
            {t("metadata.relatedLists.attachments")}
          </h3>
          {total > 0 ? (
            <span
              data-part="count"
              className="inline-flex items-center justify-center min-w-5 h-4 px-1 rounded-full bg-surface-active text-2xs font-semibold text-text-muted"
            >
              {total}
            </span>
          ) : null}
        </div>
        {canEdit ? <AttachSourceMenu onAttach={handleAttach} /> : null}
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          data-part="file-input"
          aria-label={t("records.attachments.uploadFiles")}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (files.length > 0) onFilesSelected(files);
            e.target.value = "";
          }}
        />
      </div>

      {loading ? (
        <div data-part="empty" className="py-8 text-center text-md text-text-empty">
          {t("records.chrome.loadingMore")}
        </div>
      ) : error ? (
        <div role="alert" className="py-8 text-center text-md text-danger">
          {error}
        </div>
      ) : isEmpty && !showMore ? (
        <div data-part="empty" className="py-8 text-center text-md text-text-empty">
          {t("records.chrome.noAttachment")}
        </div>
      ) : null}
      {!isEmpty || showMore ? (
        <div className="overflow-x-auto py-2">
          <table hidden={isEmpty} className="w-full text-left text-md">
            <thead>
              <tr className="border-b border-panel-border text-text-muted">
                <th scope="col" className="px-2 py-2 font-semibold text-text-strong">
                  {t("records.utilities.fileName")}
                </th>
                <th scope="col" className="px-2 py-2 font-semibold text-text-strong">
                  {t("records.attachments.attachedBy")}
                </th>
                <th scope="col" className="px-2 py-2 font-semibold text-text-strong">
                  {t("records.attachments.dateAdded")}
                </th>
                <th scope="col" className="px-2 py-2 font-semibold text-text-strong">
                  {t("records.attachments.size")}
                </th>
                <th scope="col" className="w-8 px-2 py-2">
                  <span className="sr-only">{t("records.links.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {uploading.map((u) => (
                <tr key={u.id} data-part="uploading" className="border-b border-panel-border">
                  <td className="px-2 py-2 text-text">{u.name}</td>
                  <td colSpan={4} className="px-2 py-2">
                    {u.error ? (
                      <span role="alert" className="text-danger">
                        {u.error}
                      </span>
                    ) : (
                      <span className="text-text-muted">
                        <progress
                          value={u.progress}
                          max={100}
                          aria-label={t("recordUi.attachments.uploading", { name: u.name })}
                          className="mr-2 h-1.5 w-32 align-middle motion-reduce:indeterminate:sr-only [[data-motion=minimum]_&]:indeterminate:sr-only"
                        />
                        {u.progress === undefined ? (
                          <span
                            aria-hidden
                            className="hidden h-1.5 w-32 rounded-full bg-surface-active align-middle motion-reduce:inline-flex [[data-motion=minimum]_&]:inline-flex"
                          >
                            <span className="h-full w-8 rounded-full bg-primary" />
                          </span>
                        ) : (
                          `${Math.round(u.progress)}%`
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {visibleRows.map((row) => {
                const safeUrl =
                  row.type === "link" && row.linkUrl ? safeAttachmentUrl(row.linkUrl) : null;
                return (
                  <tr
                    key={row.id}
                    data-attachment-row={row.id}
                    className="group border-b border-panel-border last:border-b-0"
                  >
                    <td className="px-2 py-2">
                      {row.type === "link" ? (
                        safeUrl ? (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-primary hover:underline"
                          >
                            {row.fileName}
                          </a>
                        ) : (
                          <span className="text-text">{row.fileName}</span>
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={() => onDownload(row)}
                          className="text-primary hover:underline"
                        >
                          {row.fileName}
                        </button>
                      )}
                    </td>
                    <td className="px-2 py-2 text-text">{row.attachedBy}</td>
                    <td className="px-2 py-2 text-text">{row.createdTime}</td>
                    <td className="px-2 py-2 text-text">
                      {row.type === "link" ? "" : formatAttachmentSize(row.size)}
                    </td>
                    <td className="px-2 py-2 text-right">
                      {canEdit ? (
                        <Button
                          variant="icon"
                          size="compact"
                          aria-label={t("recordUi.attachments.deleteNamed", { name: row.fileName })}
                          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                          onPress={() => setPendingDelete(row)}
                        >
                          <Icons.close aria-hidden className="size-3.5" />
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {showMore ? (
            <div className="py-2 text-center">
              <Button
                variant="recordSecondary"
                size="compact"
                data-part="show-more"
                isDisabled={loadingMore}
                onPress={() => onLoadMore?.()}
              >
                {loadingMore ? t("records.chrome.loadingMore") : t("records.utilities.showMore")}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        isOpen={pendingDelete !== null}
        onOpenChange={(o) => {
          if (!o) setPendingDelete(null);
        }}
        title={t("records.attachments.deleteAttachment")}
        message={t("records.attachments.deleteAttachmentMessage")}
        confirmLabel={t("common.actions.delete")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        onConfirm={async () => {
          if (pendingDelete) await onDelete(pendingDelete);
        }}
      />
    </section>
  );
}
