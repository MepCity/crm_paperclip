"use client";

import { useRef, useState } from "react";
import { formatFileSize } from "@/components/records/notes/note-attachments";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { saveBlob } from "@/lib/save-blob";
import { DialogFrame, ErrorText } from "@/modules/documents/document-dialogs";
import { documentErrorKey } from "@/modules/documents/errors";
import {
  type EmailTemplatesPort,
  TEMPLATE_ATTACHMENTS_MAX,
  TEMPLATE_ATTACHMENTS_MAX_BYTES,
  type TemplateFile,
} from "./port";

const TOO_MUCH: MessageKey = "modules.templates.attachmentsTooMuch";

/** The files sent along with the template. They are kept when the template itself is saved. */
export function AttachmentsDialog({
  port,
  files,
  onChange,
  onClose,
}: {
  port: EmailTemplatesPort;
  files: readonly TemplateFile[];
  onChange: (change: (files: readonly TemplateFile[]) => readonly TemplateFile[]) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  async function add(chosen: readonly File[]) {
    const size = [...files, ...chosen].reduce((sum, file) => sum + file.size, 0);
    if (
      files.length + chosen.length > TEMPLATE_ATTACHMENTS_MAX ||
      size > TEMPLATE_ATTACHMENTS_MAX_BYTES
    ) {
      setError(TOO_MUCH);
      return;
    }
    setPending(true);
    setError(null);
    try {
      for (const file of chosen) {
        const stored = await port.uploadAttachment(file);
        onChange((current) => [...current, stored]);
      }
    } catch (failure) {
      setError(documentErrorKey(failure, "upload"));
    } finally {
      setPending(false);
    }
  }

  return (
    <DialogFrame title={t("modules.observedFlows.attachments")} onClose={onClose}>
      <p className="text-sm text-text-muted">{t("modules.templates.attachmentsLimit")}</p>
      {files.length > 0 ? (
        <ul aria-label={t("modules.observedFlows.attachments")} className="space-y-1">
          {files.map((file) => (
            <li key={file.id} className="flex items-center gap-3">
              <Button
                variant="ghost"
                size="sm"
                className="min-w-0 flex-1 justify-start truncate"
                onPress={() =>
                  void port.readAttachment(file.id).then(
                    (blob) => saveBlob(blob, file.name),
                    (failure) => setError(documentErrorKey(failure)),
                  )
                }
              >
                {file.name}
              </Button>
              <span className="text-sm text-text-muted">{formatFileSize(file.size)}</span>
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("recordUi.notes.removeFile", { name: file.name })}
                onPress={() => onChange((current) => current.filter(({ id }) => id !== file.id))}
              >
                {t("modules.templates.removeAttachment")}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <ErrorText error={error} />
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label={t("modules.templates.attachmentFile")}
        onChange={(event) => {
          const chosen = [...(event.target.files ?? [])];
          event.target.value = "";
          if (chosen.length > 0) void add(chosen);
        }}
      />
      <div className="flex justify-end gap-3">
        <Button
          variant="secondary"
          size="record"
          isPending={pending}
          onPress={() => input.current?.click()}
        >
          {t("modules.templates.addAttachment")}
        </Button>
        <Button size="record" isDisabled={pending} onPress={onClose}>
          {t("modules.observedFlows.done")}
        </Button>
      </div>
    </DialogFrame>
  );
}
