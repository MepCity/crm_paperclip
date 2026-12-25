"use client";

import { lateWindow } from "@/components/shell/late-window";
import type { SelectRecordDialogProps } from "./select-record-dialog";

/**
 * The window that picks records, loaded when it opens: it brings lists, filters and the screens of
 * every module, while the fields and cards that open it stand on nearly every page.
 */
export const SelectRecordDialog = lateWindow<SelectRecordDialogProps>(
  async () => (await import("./select-record-dialog")).SelectRecordDialog,
  ({ onCancel }) => onCancel(),
);
