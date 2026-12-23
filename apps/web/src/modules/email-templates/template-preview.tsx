"use client";

import type { ModuleApiName } from "@crm/core/records";
import { useEffect, useState } from "react";
import { SelectRecordDialog } from "@/components/records/form/select-record-dialog";
import { Button } from "@/components/ui/button";
import { Select, SelectItem } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useOptionalClientRecordService } from "@/lib/api/client/provider";
import { DialogFrame, ErrorText } from "@/modules/documents/document-dialogs";
import { documentErrorKey } from "@/modules/documents/errors";
import { type EmailImages, framedEmail } from "@/modules/emails/email-images";
import type { EmailTemplatesPort, TemplatePreview } from "./port";

/** A phone and the space of the dialog. */
const WIDTHS = { desktop: "100%", narrow: "375px" } as const;

/** The unsaved text with the values of a record, as the reader of the message would see it. */
export function TemplatePreviewDialog({
  port,
  images,
  module,
  subject,
  bodyHtml,
  onClose,
}: {
  port: EmailTemplatesPort;
  images: EmailImages;
  module: string;
  subject: string;
  bodyHtml: string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const service = useOptionalClientRecordService();
  const [recordId, setRecordId] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [screen, setScreen] = useState<keyof typeof WIDTHS>("desktop");
  const [shown, setShown] = useState<(TemplatePreview & { page: string }) | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  useEffect(() => {
    let live = true;
    port
      .preview({ module, subject, bodyHtml, recordId })
      .then(async (result) => ({ ...result, page: await framedEmail(result.bodyHtml, images) }))
      .then(
        (result) => {
          if (!live) return;
          setShown(result);
          setError(null);
        },
        (failure) => live && setError(documentErrorKey(failure)),
      );
    return () => {
      live = false;
    };
  }, [port, images, module, subject, bodyHtml, recordId]);
  if (choosing) {
    return (
      <SelectRecordDialog
        module={module as ModuleApiName}
        title={t("modules.templates.chooseRecord")}
        allowCreate={false}
        onCancel={() => setChoosing(false)}
        onDone={(record) => {
          setRecordId(record.id);
          setChoosing(false);
        }}
      />
    );
  }
  return (
    <DialogFrame title={t("modules.observedFlows.preview")} wide onClose={onClose}>
      {!shown && !error ? <Spinner /> : null}
      <ErrorText error={error} />
      {shown ? (
        <>
          <div className="flex flex-wrap items-end gap-3">
            {shown.records.length > 0 ? (
              <Select
                label={t("modules.templates.previewWith")}
                items={shown.records}
                value={shown.recordId}
                onChange={(key) => setRecordId(String(key))}
              >
                {(item) => (
                  <SelectItem id={item.id} textValue={item.name}>
                    {item.name}
                  </SelectItem>
                )}
              </Select>
            ) : (
              <p className="text-sm text-text-muted">{t("modules.templates.noPreviewRecord")}</p>
            )}
            {service && shown.records.length > 0 ? (
              <Button variant="secondary" size="record" onPress={() => setChoosing(true)}>
                {t("modules.templates.chooseRecord")}
              </Button>
            ) : null}
            <div className="ml-auto flex gap-1">
              {(["desktop", "narrow"] as const).map((size) => (
                <Button
                  key={size}
                  variant={size === screen ? "secondary" : "ghost"}
                  size="record"
                  aria-pressed={size === screen}
                  onPress={() => setScreen(size)}
                >
                  {t(`modules.templates.preview.${size}`)}
                </Button>
              ))}
            </div>
          </div>
          <p className="font-semibold">{shown.subject}</p>
          <div className="min-h-0 overflow-auto bg-bg p-2">
            {/* No scripts can run in it, and nothing of the message can reach this page. */}
            <iframe
              title={t("modules.templates.previewFrame")}
              sandbox="allow-same-origin"
              srcDoc={shown.page}
              style={{ width: WIDTHS[screen] }}
              className="mx-auto block h-[60vh] max-w-full border border-border bg-white"
            />
          </div>
        </>
      ) : null}
      <div className="flex justify-end">
        <Button size="record" onPress={onClose}>
          {t("common.actions.close")}
        </Button>
      </div>
    </DialogFrame>
  );
}
