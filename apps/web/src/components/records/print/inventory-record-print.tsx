"use client";

import { NotFoundError } from "@crm/core/errors";
import { type DocumentModule, isDocumentModule } from "@crm/core/inventory-templates/model";
import type { RecordData } from "@crm/core/records";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectItem } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModulePermission } from "@/lib/access/permissions";
import { saveBlob } from "@/lib/save-blob";
import { RecordCompose, recordRecipient } from "@/modules/emails/compose/record-compose";
import {
  createInventoryTemplatesPort,
  type InventoryTemplatesPort,
  type PrintResult,
} from "@/modules/inventory-templates/port";
import { PrintSheet } from "@/modules/inventory-templates/print-sheet";
import { shownName } from "@/modules/inventory-templates/shown-name";
import { PrintToolbar } from "./print-toolbar";
import "./print-page.css";

const PDF_FAILED: MessageKey = "inventoryTemplates.print.failed";

export const isPrintedDocument = (module: string): module is DocumentModule =>
  isDocumentModule(module);

/** A quote, order or invoice in one of the templates of its module. */
export function InventoryRecordPrint({
  orgSlug,
  module,
  singularLabel,
  record,
  port: givenPort,
}: {
  orgSlug: string;
  module: DocumentModule;
  singularLabel: string;
  record: RecordData;
  port?: Pick<InventoryTemplatesPort, "print" | "printPdf" | "imageUrl">;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const canSend = useModulePermission(module, "sendEmail");
  const port = useMemo(
    () => givenPort ?? createInventoryTemplatesPort(orgSlug),
    [givenPort, orgSlug],
  );
  /** Null: the default of the module. */
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [shown, setShown] = useState<PrintResult | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [pending, setPending] = useState<"download" | "print" | "email" | null>(null);
  const [attached, setAttached] = useState<File | null>(null);
  const recordId = String(record.id);

  useEffect(() => {
    let live = true;
    port.print({ module, recordId, templateId }).then(
      (result) => {
        if (!live) return;
        setShown(result);
        setError(null);
      },
      (failure) =>
        live &&
        setError(
          failure instanceof NotFoundError
            ? "modules.documents.errors.gone"
            : "inventoryTemplates.print.loadFailed",
        ),
    );
    return () => {
      live = false;
    };
  }, [port, module, recordId, templateId]);

  async function withFile(what: "download" | "print" | "email", use: (file: File) => void) {
    if (pending || !shown) return;
    setPending(what);
    setError(null);
    try {
      use(await port.printPdf({ module, recordId, templateId: shown.templateId }));
    } catch {
      setError(PDF_FAILED);
    } finally {
      setPending(null);
    }
  }
  const download = () => void withFile("download", (file) => saveBlob(file, file.name));
  // Only the file has page numbers and repeated headings; without a viewer the page prints itself.
  const print = () =>
    navigator.pdfViewerEnabled ? void withFile("print", printFile) : window.print();

  const downloaded = useRef(false);
  useEffect(() => {
    if (!shown || downloaded.current) return;
    if (new URLSearchParams(window.location.search).get("pdf") !== "1") return;
    downloaded.current = true;
    download();
  });

  const singular = display.getModuleSingular(module, singularLabel);
  const subject = typeof record.fields.Subject === "string" ? record.fields.Subject : "";
  return (
    <div className="print-page" data-print-kind="inventory">
      <PrintToolbar title={subject || singular} moduleLabel={singular} file={{ download, print }}>
        {shown ? (
          <>
            <div className="w-64">
              <Select
                label={t("inventoryTemplates.print.template")}
                items={shown.templates}
                value={shown.templateId}
                onChange={(key) => key !== null && setTemplateId(String(key))}
              >
                {(item) => {
                  const name = shownName(t, { ...item, module });
                  return (
                    <SelectItem id={item.id} textValue={name}>
                      {name}
                    </SelectItem>
                  );
                }}
              </Select>
            </div>
            <Button
              variant="secondary"
              isPending={pending === "download"}
              isDisabled={pending !== null}
              onPress={download}
            >
              {t("inventoryTemplates.print.download")}
            </Button>
            {canSend ? (
              <Button
                variant="secondary"
                isPending={pending === "email"}
                isDisabled={pending !== null}
                onPress={() => void withFile("email", setAttached)}
              >
                {t("inventoryTemplates.print.email")}
              </Button>
            ) : null}
          </>
        ) : null}
      </PrintToolbar>
      {error ? (
        <p role="alert" className="print-page__error mt-4 text-danger">
          {t(error)}
        </p>
      ) : null}
      {shown ? (
        <div className="print-page__sheet">
          <PrintSheet
            document={shown.document}
            imageUrl={port.imageUrl}
            label={t("inventoryTemplates.preview.document")}
          />
        </div>
      ) : error ? null : (
        <Spinner />
      )}
      {attached ? (
        <RecordCompose
          record={{ module, id: recordId }}
          recipient={recordRecipient(record.fields)}
          initialFiles={[attached]}
          onClose={() => setAttached(null)}
          onSent={() => setAttached(null)}
        />
      ) : null}
    </div>
  );
}

/** Opens the print window of the browser's own PDF viewer. */
function printFile(file: File): void {
  const url = URL.createObjectURL(file);
  const frame = document.createElement("iframe");
  // Not `hidden`: a frame that is not laid out has no viewer to print from.
  frame.style.cssText =
    "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;visibility:hidden";
  frame.src = url;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      window.open(url, "_blank", "noopener");
    }
  };
  document.body.append(frame);
  // The print window may stay open for a while and reads the file until then.
  setTimeout(() => {
    frame.remove();
    URL.revokeObjectURL(url);
  }, 10 * 60_000);
}
