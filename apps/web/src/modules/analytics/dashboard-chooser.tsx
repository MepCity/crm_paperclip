"use client";

import { compareText } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { dashboardTitle } from "./labels";
import { dashboardPath, manageDashboardsPath } from "./paths";
import type { DashboardListItem } from "./port";

const rowClass =
  "min-w-0 flex-1 cursor-pointer truncate px-1 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus-ring";

/** The dashboards of one category, found by name, and the way to the page that manages them. */
export function DashboardChooser({
  orgSlug,
  current,
  items,
  onFavorite,
}: {
  orgSlug: string;
  current: { id: string; name: string };
  items: readonly DashboardListItem[];
  onFavorite(item: DashboardListItem): void;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const found = items
    .map((item) => ({ item, title: dashboardTitle(item, t) }))
    .filter(({ title }) => title.toLocaleLowerCase().includes(needle));
  const folders = [...new Set(found.map(({ item }) => item.folder))].sort(compareText);
  const go = (path: string) => {
    setIsOpen(false);
    router.push(path);
  };
  return (
    <PopoverTrigger
      isOpen={isOpen}
      onOpenChange={(next) => {
        if (next) setQuery("");
        setIsOpen(next);
      }}
    >
      <Button
        variant="ghost"
        size="compact"
        className="h-full min-w-0 flex-1 justify-between gap-2.5 rounded-none rounded-r-(--radius-analytics-control) pl-0.5 pr-2.5 text-sm font-semibold text-text"
        aria-label={`${t("modules.analytics.overviewSelector")}: ${current.name}`}
      >
        <span className="truncate">{current.name}</span>
        <Icons.recordFormCaret
          className="h-(--size-form-caret-height) w-(--size-form-caret-width) shrink-0 text-(--color-form-caret)"
          aria-hidden="true"
        />
      </Button>
      <Popover
        title={t("modules.analytics.overviewSelector")}
        hideTitle
        placement="bottom start"
        offset={4}
        className="w-80 overflow-hidden rounded-md border border-border bg-surface shadow-lg"
        contentClassName="!p-0 flex flex-col text-sm text-text"
      >
        <div className="border-b border-border p-2.5">
          <TextField
            label={t("dashboards.search")}
            placeholder={t("dashboards.search")}
            hideLabel
            variant="filter-search"
            size="fill"
            value={query}
            onChange={setQuery}
          />
        </div>
        <div className="max-h-80 overflow-y-auto py-1">
          {folders.map((folder) => (
            <div key={folder}>
              {folder && <p className="px-3 pt-2 text-xs text-text-muted">{folder}</p>}
              <ul aria-label={folder || t("dashboards.manage.title")}>
                {found
                  .filter(({ item }) => item.folder === folder)
                  .map(({ item, title }) => (
                    <li
                      key={item.id}
                      className={`group flex items-center gap-1 px-2 hover:bg-surface-hover ${item.id === current.id ? "bg-surface-selected font-semibold" : ""}`}
                    >
                      <span className="size-4 shrink-0">
                        {item.id === current.id && (
                          <Icons.check className="size-4 text-primary" aria-hidden />
                        )}
                      </span>
                      <button
                        type="button"
                        aria-current={item.id === current.id ? "page" : undefined}
                        className={rowClass}
                        title={title}
                        onClick={() => go(dashboardPath(orgSlug, item.id))}
                      >
                        {title}
                      </button>
                      <Button
                        variant="icon"
                        size="compact"
                        aria-pressed={item.favorite}
                        aria-label={t(
                          item.favorite ? "dashboards.removeFavorite" : "dashboards.addFavorite",
                          { name: title },
                        )}
                        className={
                          item.favorite
                            ? "text-primary"
                            : "opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                        }
                        onPress={() => onFavorite(item)}
                      >
                        <span aria-hidden>{item.favorite ? "★" : "☆"}</span>
                      </Button>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
          {!found.length && (
            <p className="px-3 py-4 text-center text-text-muted">{t("dashboards.noMatches")}</p>
          )}
        </div>
        <button
          type="button"
          onClick={() => go(manageDashboardsPath(orgSlug))}
          className="flex w-full cursor-pointer items-center gap-2 border-t border-border px-3 py-2.5 text-left outline-none hover:bg-surface-hover focus-visible:bg-surface-hover"
        >
          <Icons.settings className="size-4 shrink-0" aria-hidden />
          {t("dashboards.manage.title")}
        </button>
      </Popover>
    </PopoverTrigger>
  );
}
