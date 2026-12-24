"use client";

import { lazy, Suspense } from "react";
import type { SelectRecordDialogProps } from "./select-record-dialog";

const Dialog = lazy(async () => ({
  default: (await import("./select-record-dialog")).SelectRecordDialog,
}));

/**
 * The window that picks records, loaded when it opens: it brings lists, filters and the screens of
 * every module, while the fields and cards that open it stand on nearly every page.
 */
export function SelectRecordDialog(props: SelectRecordDialogProps) {
  return (
    <Suspense fallback={null}>
      <Dialog {...props} />
    </Suspense>
  );
}
