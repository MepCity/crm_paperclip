"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useOrgSlug } from "@/lib/api/client/provider";
import { createHttpDocumentsPort } from "@/lib/documents/http-port";
import { DocumentBrowser } from "@/modules/documents/document-browser";
import { DialogFrame } from "@/modules/documents/document-dialogs";
import type { DocumentItem, DocumentsPort } from "@/modules/documents/port";
import { MAX_FILES } from "./use-attachments";

/** Picks files from Documents; each is copied to the record as an attachment of its own. */
export function AttachDocumentDialog({
  port: givenPort,
  onAttach,
  onClose,
}: {
  port?: DocumentsPort;
  /** Resolves when the file is on the record. */
  onAttach: (documentId: string) => Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const port = useMemo(() => givenPort ?? createHttpDocumentsPort(orgSlug), [givenPort, orgSlug]);
  const [selected, setSelected] = useState<readonly DocumentItem[]>([]);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<readonly string[]>([]);

  async function attach() {
    setPending(true);
    setFailed([]);
    const left: DocumentItem[] = [];
    for (const item of selected) {
      try {
        await onAttach(item.id);
      } catch {
        left.push(item);
      }
    }
    if (left.length === 0) return onClose();
    setSelected(left);
    setFailed(left.map((item) => item.name));
    setPending(false);
  }

  return (
    <DialogFrame title={t("modules.documents.attachTitle")} onClose={onClose}>
      <p className="text-sm text-text-muted">{t("modules.documents.attachHint")}</p>
      <DocumentBrowser
        port={port}
        teamOnly
        files={{
          selected,
          onToggle: (item) =>
            setSelected(
              selected.some((picked) => picked.id === item.id)
                ? selected.filter((picked) => picked.id !== item.id)
                : [...selected, item],
            ),
        }}
      />
      {failed.map((name) => (
        <p key={name} role="alert" className="text-sm text-danger">
          {t("modules.documents.attachFailed", { name })}
        </p>
      ))}
      <div className="flex justify-end gap-(--size-confirm-dialog-actions-gap)">
        <Button variant="secondary" size="record" onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
        <Button
          size="record"
          isDisabled={selected.length === 0 || selected.length > MAX_FILES}
          isPending={pending}
          onPress={() => void attach()}
        >
          {t("modules.documents.attachSelected", { count: selected.length })}
        </Button>
      </div>
    </DialogFrame>
  );
}
