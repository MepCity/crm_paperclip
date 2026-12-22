"use client";

import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import type { useUploads } from "./use-uploads";

/** Progress, failures and name decisions of the current uploads. */
export function UploadList({ queue }: { queue: ReturnType<typeof useUploads> }) {
  const t = useUiTranslations();
  if (queue.uploads.length === 0) return null;
  const action = "text-accent-blue";
  return (
    <ul
      aria-label={t("modules.documents.uploads")}
      className="max-h-56 divide-y divide-border overflow-auto border-b border-border bg-bg px-4 text-sm"
    >
      {queue.uploads.map((upload) => {
        const percent = Math.round(upload.progress * 100);
        return (
          <li key={upload.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <span className="min-w-0 flex-1 truncate">{upload.name}</span>
            {upload.status === "uploading" ? (
              <>
                <progress
                  max={100}
                  value={percent}
                  aria-label={t("modules.documents.uploadProgress", { name: upload.name })}
                  className="h-2 w-40"
                />
                <span className="w-10 text-right">{percent}%</span>
              </>
            ) : null}
            {upload.status === "waiting" ? (
              <span className="text-text-muted">{t("modules.documents.waiting")}</span>
            ) : null}
            {upload.status === "done" ? (
              <span className="text-success">{t("modules.documents.uploaded")}</span>
            ) : null}
            {upload.status === "conflict" ? (
              <span role="alert" className="flex gap-3">
                <span className="text-danger">{t("modules.documents.errors.nameTaken")}</span>
                <button
                  type="button"
                  className={action}
                  onClick={() => queue.retry(upload.id, "version")}
                >
                  {t("modules.documents.addAsVersion")}
                </button>
                <button
                  type="button"
                  className={action}
                  onClick={() => queue.retry(upload.id, "rename")}
                >
                  {t("modules.documents.keepBoth")}
                </button>
              </span>
            ) : null}
            {upload.status === "failed" ? (
              <span role="alert" className="flex gap-3">
                <span className="text-danger">{upload.error ? t(upload.error) : ""}</span>
                {queue.canRetry(upload.id) ? (
                  <button type="button" className={action} onClick={() => queue.retry(upload.id)}>
                    {t("modules.documents.retry")}
                  </button>
                ) : null}
              </span>
            ) : null}
            <button
              type="button"
              aria-label={t("modules.documents.removeUpload", { name: upload.name })}
              onClick={() => queue.dismiss(upload.id)}
            >
              <Icons.close className="size-4 text-text-muted" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
