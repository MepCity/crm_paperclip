"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { apiFetch } from "@/lib/api/client/fetch";
import { moduleRecordPath } from "@/lib/crm-paths";
import { moduleEntry } from "@/modules/directory";
import { renderShellPanel, usePanelOpening, usePanelReturnFocus } from "./panel-opening";

export const RECENT_ITEMS_PATH = "/crm/v2.2/recent_items";

interface RecentItem {
  module: string;
  id: string;
  name: string;
}

/** Bottom-bar "Recent Items": the records this user opened last, read when the list opens. */
export function RecentItemsButton({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const router = useRouter();
  const panelOpening = usePanelOpening();
  const [open, setOpen] = useState(false);
  const trigger = usePanelReturnFocus(open);
  const [items, setItems] = useState<RecentItem[] | null>(null);
  const [failed, setFailed] = useState(false);

  async function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) return;
    panelOpening();
    setItems(null);
    setFailed(false);
    try {
      const page = (await apiFetch(orgSlug, RECENT_ITEMS_PATH)) as { data: RecentItem[] };
      setItems(page.data);
    } catch {
      setFailed(true);
    }
  }

  return (
    <PopoverTrigger isOpen={open} onOpenChange={(next) => void onOpenChange(next)}>
      <Button ref={trigger} variant="icon" size="compact" aria-label={t("shell.recentItems")}>
        <Icons.history aria-hidden className="size-4" />
      </Button>
      <Popover
        render={renderShellPanel}
        title={t("shell.recentItems")}
        placement="top end"
        offset={0}
        containerPadding={0}
        shouldFlip={false}
        className="shell-recent-items-panel"
        contentClassName="flex max-h-[inherit] flex-col"
      >
        {failed ? (
          <p className="text-md text-text-muted">{t("shell.recentItemsFailed")}</p>
        ) : items === null ? null : items.length === 0 ? (
          <p className="text-md text-text-muted">{t("shell.recentItemsEmpty")}</p>
        ) : (
          <ul className="flex max-h-96 flex-col overflow-auto">
            {items.map((item) => {
              const screen = moduleEntry(item.module);
              return (
                <li key={`${item.module}:${item.id}`}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      router.push(moduleRecordPath(orgSlug, screen?.tab ?? item.module, item.id));
                    }}
                    className="w-full rounded-md px-2 py-2 text-left text-md text-text hover:bg-surface-hover"
                  >
                    <span className="block truncate">{item.name}</span>
                    <span className="block text-sm text-text-muted">
                      {adapter.getModuleSingular(item.module, screen?.singularLabel)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Popover>
    </PopoverTrigger>
  );
}
