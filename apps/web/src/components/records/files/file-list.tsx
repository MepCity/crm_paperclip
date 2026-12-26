"use client";

import { IMAGE_TYPES, type RecordFile, recordFiles } from "@crm/core/records";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { saveBlob } from "@/lib/save-blob";
import { DialogFrame } from "@/modules/documents/document-dialogs";
import { formatFileSize } from "../notes/note-attachments";
import { RecordFilesProvider, useFileContent } from "./record-files-context";
import "@/components/parts.css";

const isImage = (file: RecordFile) => IMAGE_TYPES.includes(file.type);

/** An address for bytes in memory, given back when they are no longer shown. */
function useObjectUrl(content: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!content) return;
    const next = URL.createObjectURL(content);
    setUrl(next);
    return () => {
      setUrl(undefined);
      URL.revokeObjectURL(next);
    };
  }, [content]);
  return url;
}

function ImageDialog({ file, onClose }: { file: RecordFile; onClose: () => void }) {
  const t = useUiTranslations();
  const { data, isError } = useFileContent(file);
  const url = useObjectUrl(data);
  return (
    <DialogFrame title={file.name} wide onClose={onClose}>
      <div className="flex min-h-64 flex-1 items-center justify-center overflow-auto bg-bg">
        {url ? (
          // biome-ignore lint/performance/noImgElement: a private file held in memory.
          <img src={url} alt={file.name} className="max-h-[65vh] max-w-full" />
        ) : isError ? (
          <p role="alert">{t("recordUi.files.failed")}</p>
        ) : (
          <Spinner />
        )}
      </div>
      <div className="flex justify-end gap-2">
        <Button
          variant="secondary"
          size="record"
          isDisabled={!data}
          onPress={() => data && saveBlob(data, file.name)}
        >
          {t("recordUi.files.download")}
        </Button>
        <Button size="record" onPress={onClose}>
          {t("common.actions.close")}
        </Button>
      </div>
    </DialogFrame>
  );
}

/** One stored file: a picture opens large, anything else is downloaded. */
export function FileLink({ file, picture = false }: { file: RecordFile; picture?: boolean }) {
  const t = useUiTranslations();
  const [open, setOpen] = useState(false);
  const shown = picture && isImage(file);
  const content = useFileContent(file, shown);
  const url = useObjectUrl(shown ? content.data : undefined);
  async function download() {
    const { data } = content.data ? content : await content.refetch();
    if (data) saveBlob(data, file.name);
    else toast({ variant: "danger", title: t("recordUi.files.failed") });
  }
  return (
    <>
      <button
        type="button"
        data-record-file={file.id}
        className={shown ? "record-files__image" : "record-files__name"}
        aria-label={t(`recordUi.files.${isImage(file) ? "open" : "downloadNamed"}`, {
          name: file.name,
        })}
        title={`${file.name} (${formatFileSize(file.size)})`}
        onClick={() => (isImage(file) ? setOpen(true) : void download())}
      >
        {url ? (
          // biome-ignore lint/performance/noImgElement: a private file held in memory.
          <img src={url} alt="" />
        ) : (
          file.name
        )}
      </button>
      {open ? <ImageDialog file={file} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function Portrait({ file, fallback }: { file: RecordFile; fallback: ReactNode }) {
  const url = useObjectUrl(useFileContent(file).data);
  if (!url) return fallback;
  // biome-ignore lint/performance/noImgElement: a private file held in memory.
  return <img src={url} alt="" className="size-full object-cover" />;
}

/** The picture of a record in its header; `fallback` until it is read, or without one. */
export function RecordPortrait({
  module,
  recordId,
  value,
  fallback,
}: {
  module: string;
  recordId: string;
  value: unknown;
  fallback: ReactNode;
}) {
  const file = recordFiles(value).find(isImage);
  if (!file) return fallback;
  return (
    <RecordFilesProvider module={module} recordId={recordId}>
      <Portrait file={file} fallback={fallback} />
    </RecordFilesProvider>
  );
}

/** The files of a field on a record page and on paper. */
export function FileList({ value, pictures }: { value: unknown; pictures: boolean }) {
  return (
    <span className="detail-field-value record-files">
      {recordFiles(value).map((file) => (
        <FileLink key={file.id} file={file} picture={pictures} />
      ))}
    </span>
  );
}
