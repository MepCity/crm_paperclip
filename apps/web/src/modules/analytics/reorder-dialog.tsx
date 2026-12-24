"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { moveItem } from "./grid-frame";

/** The components as a short list, so that a long page is put in order without scrolling. */
export function ReorderDialog<T extends { id: string }>({
  items,
  titleOf,
  busy = false,
  onSave,
  onCancel,
}: {
  items: readonly T[];
  titleOf(item: T): string;
  busy?: boolean;
  onSave(items: T[]): void;
  onCancel(): void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const [draft, setDraft] = useState<readonly T[]>(items);
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => !open && onCancel()}
      panelStyle={{ width: "min(520px, 95vw)", maxHeight: "95dvh", overflow: "auto" }}
    >
      <div className="space-y-5 p-8">
        <h2 id={titleId} className="text-xl font-semibold">
          {t("dashboards.reorder.title")}
        </h2>
        <ol className="divide-y divide-border rounded-md border border-border">
          {draft.map((item, index) => {
            const name = titleOf(item);
            const move = (to: number) => () => setDraft(moveItem(draft, index, to));
            return (
              <li key={item.id} className="flex items-center gap-2 px-3 py-1.5">
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <Button
                  variant="icon"
                  size="compact"
                  aria-label={t("dashboards.reorder.up", { name })}
                  isDisabled={index === 0}
                  onPress={move(index - 1)}
                >
                  <Icons.chevronUp className="size-4" aria-hidden />
                </Button>
                <Button
                  variant="icon"
                  size="compact"
                  aria-label={t("dashboards.reorder.down", { name })}
                  isDisabled={index === draft.length - 1}
                  onPress={move(index + 1)}
                >
                  <Icons.chevronDown className="size-4" aria-hidden />
                </Button>
              </li>
            );
          })}
        </ol>
        <footer className="flex justify-end gap-3">
          <Button variant="secondary" isDisabled={busy} onPress={onCancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button isDisabled={busy} onPress={() => onSave([...draft])}>
            {t("dashboards.reorder.save")}
          </Button>
        </footer>
      </div>
    </TopAlignedModal>
  );
}
