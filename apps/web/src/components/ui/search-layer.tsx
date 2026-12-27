"use client";

import type { ReactNode } from "react";
import { Dialog, Modal } from "react-aria-components";
import { useUiTranslations } from "@/i18n/client-provider";
import { DialogOverlay } from "./dialog-overlay";

/** Search overlays share modal dismissal, focus containment and trigger restoration. */
export function SearchLayer({ children }: { children: ReactNode }) {
  const t = useUiTranslations();
  return (
    <DialogOverlay isDismissable>
      <Modal className="w-full max-w-3xl overflow-hidden rounded-md border border-border bg-surface shadow-lg outline-none">
        <Dialog
          aria-label={t("shell.searchRecords")}
          className="max-h-screen overflow-auto outline-none"
        >
          {children}
        </Dialog>
      </Modal>
    </DialogOverlay>
  );
}
