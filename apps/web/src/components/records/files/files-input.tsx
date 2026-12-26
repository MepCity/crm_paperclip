"use client";

import {
  type FieldDefinition,
  type FieldValue,
  IMAGE_TYPES,
  MAX_FIELD_FILE_BYTES,
  type RecordFile,
  recordFiles,
} from "@crm/core/records";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useOptionalOrgSlug } from "@/lib/api/client/provider";
import { uploadFile } from "@/lib/api/client/upload";
import { FileLink } from "./file-list";
import { rememberContent, useRecordFilesPlace } from "./record-files-context";
import { isUploading, uploadingFile } from "./uploading";
import "@/components/parts.css";

const IMAGE_ENDINGS = ".jpg,.jpeg,.png,.gif";

/** The files of an image or file field while a record is written: add, take out, put in order. */
export function FilesInput({
  id,
  field,
  value,
  onChange,
  hideLabel,
  disabled,
  errorMessage,
}: {
  id: string;
  field: FieldDefinition;
  value: FieldValue;
  onChange: (value: FieldValue) => void;
  hideLabel?: boolean;
  disabled?: boolean;
  errorMessage?: string;
}) {
  const t = useUiTranslations();
  const org = useOptionalOrgSlug();
  const place = useRecordFilesPlace();
  const queries = useQueryClient();
  const picker = useRef<HTMLInputElement>(null);
  const uploads = useRef(new Map<string, AbortController>());
  const [progress, setProgress] = useState<Readonly<Record<string, number>>>({});
  const [failure, setFailure] = useState<string>();
  const images = field.dataType === "imageupload";
  const max = field.upload?.maxFiles ?? 1;
  // An upload ends long after the render that started it: it changes what is there by then.
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  const change = (update: (files: readonly RecordFile[]) => readonly RecordFile[]) => {
    const files = update(recordFiles(latest.current.value));
    const next = files.length ? ([...files] as FieldValue) : null;
    latest.current.value = next;
    latest.current.onChange(next);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the field comes and goes.
  useEffect(() => {
    // Left over from a field that was closed while it uploaded, or from a copied row.
    if (recordFiles(latest.current.value).some(isUploading))
      change((files) => files.filter((file) => !isUploading(file)));
    const running = uploads.current;
    return () => {
      for (const upload of running.values()) upload.abort();
      running.clear();
    };
  }, []);

  async function upload(file: File) {
    const waiting = uploadingFile(file);
    const control = new AbortController();
    uploads.current.set(waiting.id, control);
    change((files) => [...files, waiting]);
    try {
      const path = place?.subform ? `${place.subform}.${field.apiName}` : field.apiName;
      const endpoint = place?.kioskRunId
        ? `/crm/v2.2/kiosk_runs/${encodeURIComponent(place.kioskRunId)}/files?input=${encodeURIComponent(field.apiName)}`
        : `/crm/v2.2/${encodeURIComponent(place?.module ?? "")}/actions/upload_file?field=${encodeURIComponent(path)}`;
      const answer = (await uploadFile(org ?? "", endpoint, file, {
        signal: control.signal,
        onProgress: (done) => setProgress((all) => ({ ...all, [waiting.id]: done })),
      })) as { data: [RecordFile] };
      if (control.signal.aborted) return;
      const [stored] = answer.data;
      rememberContent(queries, stored.id, new Blob([file], { type: stored.type }));
      change((files) => files.map((other) => (other.id === waiting.id ? stored : other)));
    } catch (error) {
      if (control.signal.aborted) return;
      setFailure(
        `${file.name}: ${error instanceof Error && error.message ? error.message : t("recordUi.files.failed")}`,
      );
      change((files) => files.filter((other) => other.id !== waiting.id));
    } finally {
      uploads.current.delete(waiting.id);
    }
  }

  function add(picked: readonly File[]) {
    setFailure(undefined);
    const small = picked.filter((file) => file.size <= MAX_FIELD_FILE_BYTES);
    const usable = small.filter((file) => !images || IMAGE_TYPES.includes(file.type));
    const room = Math.max(0, max - recordFiles(latest.current.value).length);
    if (small.length < picked.length)
      setFailure(t("recordUi.files.tooLarge", { max: MAX_FIELD_FILE_BYTES / 1_000_000 }));
    else if (usable.length < small.length) setFailure(t("recordUi.files.imagesOnly"));
    else if (usable.length > room) setFailure(t("recordUi.files.limit", { max }));
    for (const file of usable.slice(0, room)) void upload(file);
  }

  function remove(file: RecordFile) {
    uploads.current.get(file.id)?.abort();
    setFailure(undefined);
    change((files) => files.filter((other) => other.id !== file.id));
  }

  function move(index: number, by: number) {
    change((files) => {
      const next = [...files];
      next.splice(index + by, 0, ...next.splice(index, 1));
      return next;
    });
  }

  const files = recordFiles(value);
  const message = failure ?? errorMessage;
  const errorId = `${id}-error`;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {hideLabel ? null : (
        <span aria-hidden className="record-label text-md">
          {field.label}
        </span>
      )}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset draws its own frame */}
      <div
        id={id}
        role="group"
        aria-label={field.label}
        aria-describedby={message ? errorId : undefined}
        className={`record-files min-h-8 rounded-md border bg-surface px-2 py-1 text-md ${
          message ? "border-error" : "border-border"
        }`}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (!disabled) add([...event.dataTransfer.files]);
        }}
      >
        {files.map((file, index) => {
          const { name } = file;
          return (
            <span key={file.id} className="record-files__item">
              {isUploading(file) ? (
                <span role="status" className="truncate text-text-muted">
                  {t("recordUi.files.uploading", {
                    name,
                    percent: Math.round((progress[file.id] ?? 0) * 100),
                  })}
                </span>
              ) : (
                <FileLink file={file} picture={images} />
              )}
              {disabled ? null : (
                <>
                  {files.length > 1 ? (
                    <>
                      <button
                        type="button"
                        aria-label={t("recordUi.files.earlier", { name })}
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowLeft aria-hidden className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={t("recordUi.files.later", { name })}
                        disabled={index === files.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowRight aria-hidden className="size-3.5" />
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    aria-label={t("recordUi.files.remove", { name })}
                    onClick={() => remove(file)}
                  >
                    <Icons.close aria-hidden className="h-3 w-3" />
                  </button>
                </>
              )}
            </span>
          );
        })}
        {files.length < max ? (
          <button
            type="button"
            className="record-files__name"
            disabled={disabled}
            aria-label={t("recordUi.files.addTo", { label: field.label })}
            onClick={() => picker.current?.click()}
          >
            {t(`recordUi.files.${images ? "addImage" : "addFile"}`)}
          </button>
        ) : null}
        <input
          ref={picker}
          type="file"
          hidden
          data-files-picker={field.apiName}
          multiple={max > 1}
          accept={images ? IMAGE_ENDINGS : undefined}
          onChange={(event) => {
            add([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
      </div>
      {message ? (
        <p id={errorId} role="alert" className="record-form-validation-error">
          {message}
        </p>
      ) : null}
    </div>
  );
}
