"use client";

import type { TemplateDefinition } from "@crm/core/inventory-templates/model";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { saveBlob } from "@/lib/save-blob";
import { DialogFrame, ErrorText } from "@/modules/documents/document-dialogs";
import { documentErrorKey } from "@/modules/documents/errors";
import { PreviewRecord } from "@/modules/email-templates/template-preview";
import type { InventoryTemplatesPort, TemplatePreviewResult } from "./port";
import { PrintSheet } from "./print-sheet";

const PDF_FAILED: MessageKey = "inventoryTemplates.print.failed";

/** The unsaved template filled with a record, and the same as a file. */
export function InventoryPreviewDialog({
  port,
  module,
  definition,
  onClose,
}: {
  port: InventoryTemplatesPort;
  module: string;
  definition: TemplateDefinition;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [recordId, setRecordId] = useState<string | null>(null);
  const [shown, setShown] = useState<TemplatePreviewResult | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  useEffect(() => {
    let live = true;
    port.preview({ module, definition, recordId }).then(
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
  }, [port, module, definition, recordId]);
  async function download() {
    if (!shown?.recordId) return;
    setPending(true);
    setError(null);
    try {
      const file = await port.previewPdf({ module, definition, recordId: shown.recordId });
      saveBlob(file, file.name);
    } catch {
      setError(PDF_FAILED);
    } finally {
      setPending(false);
    }
  }
  return (
    <DialogFrame title={t("inventoryTemplates.preview.title")} wide onClose={onClose}>
      {!shown && !error ? <Spinner /> : null}
      <ErrorText error={error} />
      {shown ? (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <PreviewRecord
              module={module}
              records={shown.records}
              recordId={shown.recordId}
              none={t("inventoryTemplates.preview.noRecord")}
              onChange={setRecordId}
            />
            {shown.document ? (
              <Button
                variant="secondary"
                size="record"
                className="ml-auto"
                isPending={pending}
                onPress={() => void download()}
              >
                {t("inventoryTemplates.print.download")}
              </Button>
            ) : null}
          </div>
          {shown.document ? (
            <div className="min-h-0 overflow-auto bg-bg p-4" data-inventory-print-fit>
              <PrintSheet
                document={shown.document}
                imageUrl={port.imageUrl}
                label={t("inventoryTemplates.preview.document")}
              />
            </div>
          ) : null}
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
