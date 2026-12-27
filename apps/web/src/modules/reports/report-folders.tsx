"use client";

import { GripVertical } from "lucide-react";
import { useState } from "react";
import { Dialog, Heading, Modal } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogOverlay } from "@/components/ui/dialog-overlay";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePreference } from "@/lib/preferences";

export interface ReportFolder {
  key: string;
  label: string;
}
interface FolderLayout {
  order: readonly string[];
  hidden: readonly string[];
}
const names = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
function parseLayout(raw: string): FolderLayout {
  try {
    const { order, hidden } = JSON.parse(raw) as Partial<FolderLayout>;
    return { order: names(order), hidden: names(hidden) };
  } catch {
    return { order: [], hidden: [] };
  }
}

/** The folders in the order this person gave them, and which of them they hide from the chooser. */
export function useReportFolders(folders: readonly ReportFolder[]) {
  const [raw, setRaw] = usePreference("report-folders", "");
  const { order, hidden } = parseLayout(raw);
  const place = (key: string) => {
    const at = order.indexOf(key);
    return at < 0 ? order.length : at;
  };
  // A folder that came later stands after the ones that were put in order.
  const all = [...folders].sort((a, b) => place(a.key) - place(b.key));
  return {
    all,
    shown: all.filter(({ key }) => !hidden.includes(key)),
    show: (key: string, visible: boolean) =>
      setRaw(
        JSON.stringify({
          order,
          hidden: [...hidden.filter((item) => item !== key), ...(visible ? [] : [key])],
        }),
      ),
    move: (key: string, to: number) => {
      const keys = all.map((folder) => folder.key).filter((item) => item !== key);
      keys.splice(Math.max(0, to), 0, key);
      setRaw(JSON.stringify({ order: keys, hidden }));
    },
  };
}

/** Every change counts at once, so there is nothing to save. */
export function ManageFoldersPanel({
  folders,
  onClose,
}: {
  folders: ReturnType<typeof useReportFolders>;
  onClose(): void;
}) {
  const t = useUiTranslations();
  const [dragged, setDragged] = useState<string | null>(null);
  const shown = new Set(folders.shown.map(({ key }) => key));
  return (
    <DialogOverlay
      isOpen
      isDismissable
      onOpenChange={(open) => !open && onClose()}
      placement="right"
    >
      <Modal className="absolute inset-y-0 right-0 w-96 max-w-full overflow-y-auto border-l border-border bg-surface shadow-xl outline-none">
        <Dialog className="p-6 text-md text-text outline-none">
          <header className="flex items-center justify-between pb-4">
            <Heading slot="title" className="text-xl font-semibold">
              {t("reports.manageFolders")}
            </Heading>
            <Button variant="icon" aria-label={t("common.actions.close")} onPress={onClose}>
              <Icons.close className="size-5" aria-hidden />
            </Button>
          </header>
          <ol>
            {folders.all.map(({ key, label }, index) => (
              <li
                key={key}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  setDragged(key);
                }}
                onDragEnd={() => setDragged(null)}
                onDragOver={(event) => dragged && event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (dragged && dragged !== key) folders.move(dragged, index);
                  setDragged(null);
                }}
                className={`flex items-center gap-3 rounded-md px-2 py-2 hover:bg-surface-hover ${dragged === key ? "opacity-50" : ""}`}
              >
                <div className="min-w-0 flex-1">
                  <Checkbox
                    label={label}
                    isSelected={shown.has(key)}
                    onChange={(visible) => folders.show(key, visible)}
                  />
                </div>
                <button
                  type="button"
                  aria-label={t("reports.moveFolder", { name: label })}
                  className="cursor-grab rounded-sm p-1 text-text-muted outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  onKeyDown={(event) => {
                    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
                    if (!step || !folders.all[index + step]) return;
                    event.preventDefault();
                    folders.move(key, index + step);
                  }}
                >
                  <GripVertical className="size-4" aria-hidden />
                </button>
              </li>
            ))}
          </ol>
        </Dialog>
      </Modal>
    </DialogOverlay>
  );
}
