"use client";

import { useState } from "react";
import { ListBox, ListBoxItem } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { TextField } from "@/components/ui/text-field";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ReportListItem } from "./port";

export const REPORT_CATEGORIES = [
  { id: "all", labelKey: "modules.reports.allReports" },
  { id: "mine", labelKey: "modules.reports.myReports" },
  { id: "favorites", labelKey: "modules.reports.favorites" },
  { id: "recent", labelKey: "modules.reports.recentlyViewed" },
  { id: "shared", labelKey: "modules.reports.sharedReports" },
  { id: "scheduled", labelKey: "modules.reports.scheduledReports" },
  { id: "deleted", labelKey: "modules.reports.recentlyDeleted" },
] as const satisfies readonly { id: string; labelKey: MessageKey }[];
type CategoryId = (typeof REPORT_CATEGORIES)[number]["id"];

/** A fixed category, or one folder by its key. */
export type ReportChoice = { category: CategoryId } | { folder: string };

/** Ready-made folders and typed folder names never share a key. */
export const folderKey = (item: Pick<ReportListItem, "folder" | "systemFolder">) =>
  item.systemFolder ? `system:${item.systemFolder}` : item.folder ? `own:${item.folder}` : null;

/** A report left out of the list stays with the person who marked it. */
const listed = (item: ReportListItem) => !item.deleted && (!item.offList || item.favorite);
/** Reports of one choice; "recently viewed" starts with the last one. */
export function reportsOf(
  items: readonly ReportListItem[],
  choice: ReportChoice,
  userId: string,
): readonly ReportListItem[] {
  if ("folder" in choice)
    return items.filter((item) => listed(item) && folderKey(item) === choice.folder);
  if (choice.category === "deleted") return items.filter((item) => item.deleted);
  const present = items.filter(listed);
  switch (choice.category) {
    case "mine":
      return present.filter((item) => item.createdBy?.id === userId);
    case "favorites":
      return present.filter((item) => item.favorite);
    case "recent":
      return present
        .filter((item) => item.lastViewedAt)
        .sort((a, b) => (b.lastViewedAt ?? "").localeCompare(a.lastViewedAt ?? ""));
    case "shared":
      // Saved reports are visible to the whole organization: "shared" are the ones of others.
      return present.filter((item) => item.createdBy && item.createdBy.id !== userId);
    case "scheduled":
      return present.filter((item) => item.scheduled);
    default:
      return present;
  }
}

export function ReportsCategorySelector({
  folders,
  value,
  onChange,
  onManage,
}: {
  folders: readonly { key: string; label: string }[];
  value: ReportChoice;
  onChange: (choice: ReportChoice) => void;
  /** Opens the panel that shows, hides and orders the folders. */
  onManage: () => void;
}) {
  const t = useUiTranslations();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const options: { key: string; label: string; choice: ReportChoice; selected: boolean }[] = [
    ...REPORT_CATEGORIES.map((category) => ({
      key: category.id,
      label: t(category.labelKey),
      choice: { category: category.id },
      selected: "category" in value && value.category === category.id,
    })),
    ...folders.map((folder) => ({
      key: folder.key,
      label: folder.label,
      choice: { folder: folder.key },
      selected: "folder" in value && value.folder === folder.key,
    })),
  ];
  const current = options.find((option) => option.selected);
  const needle = query.trim().toLocaleLowerCase();
  const visible = options.filter((option) => option.label.toLocaleLowerCase().includes(needle));

  return (
    <PopoverTrigger
      isOpen={isOpen}
      onOpenChange={(next) => {
        if (next) setQuery("");
        setIsOpen(next);
      }}
    >
      <Button variant="recordSelector" aria-label={current?.label} className="gap-4">
        {current?.label} <Icons.chevronDown className="size-4" aria-hidden />
      </Button>
      <Popover
        title={t("modules.reports.reports")}
        hideTitle
        placement="bottom start"
        offset={4}
        className="w-80 overflow-hidden rounded-md border border-border bg-surface shadow-lg"
        contentClassName="flex max-h-[inherit] flex-col p-0!"
      >
        <div className="shrink-0 border-b border-border p-2.5">
          <TextField
            label={t("modules.reports.searchFolder")}
            placeholder={t("modules.reports.searchFolder")}
            hideLabel
            variant="filter-search"
            size="fill"
            value={query}
            onChange={setQuery}
          />
        </div>
        <ListBox
          aria-label={t("modules.reports.reportFolders")}
          selectionMode="single"
          selectedKeys={current ? [current.key] : []}
          items={visible}
          onSelectionChange={(keys) => {
            if (keys === "all") return;
            const next = visible.find((option) => keys.has(option.key));
            if (next) onChange(next.choice);
            setIsOpen(false);
          }}
          className="min-h-0 max-h-80 flex-1 overflow-y-auto py-1 outline-none"
        >
          {(option) => (
            <ListBoxItem
              id={option.key}
              textValue={option.label}
              className={`flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-sm text-text outline-none data-hovered:bg-surface-hover data-focused:bg-surface-hover data-selected:bg-surface-selected data-selected:font-semibold ${option.key === folders[0]?.key ? "border-t border-border" : ""}`}
            >
              {option.selected ? (
                <Icons.check className="size-4 shrink-0 text-primary" aria-hidden />
              ) : (
                <span className="size-4 shrink-0" aria-hidden />
              )}
              <span className="truncate">{option.label}</span>
            </ListBoxItem>
          )}
        </ListBox>
        <button
          type="button"
          onClick={() => {
            setIsOpen(false);
            onManage();
          }}
          className="flex w-full shrink-0 cursor-pointer items-center gap-2 border-t border-border px-3 py-2.5 text-left text-sm text-text outline-none hover:bg-surface-hover focus-visible:bg-surface-hover"
        >
          <Icons.settings className="size-4 shrink-0" aria-hidden />
          {t("reports.manageFolders")}
        </button>
      </Popover>
    </PopoverTrigger>
  );
}
