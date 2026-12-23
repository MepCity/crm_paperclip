"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUtilityLabel } from "@/i18n/utility-labels";
import type { BinSearch } from "./contracts";
import { SearchRows } from "./search-rows";

export interface RecycleBinRow {
  id: string;
  name: string;
  type: string;
  deletedBy: string;
  /** Display-ready text supplied by the caller's locale formatter. */
  deletedTime: string;
  /** Records that were deleted with this one and return with it. */
  relatedCount?: number;
}

export interface RecycleBinProps {
  rows: readonly RecycleBinRow[];
  onRestore: (ids: string[]) => void;
  onDelete: (ids: string[]) => void;
  onEmpty: (ids: string[]) => void;
  onHelp?: () => void;
  onSearch?: (search: BinSearch) => void;
  busy?: boolean;
  search?: BinSearch;
  page?: number;
  perPage?: number;
  total?: number;
  onPageChange?: (page: number) => void;
}

export function RecycleBin({
  rows,
  onRestore,
  onDelete,
  onEmpty,
  onHelp,
  onSearch,
  busy,
  search,
  page = 1,
  perPage = 30,
  total = rows.length,
  onPageChange,
}: RecycleBinProps) {
  const copy = useUtilityLabel();
  const t = useUiTranslations();
  const metadata = useMetadataDisplayAdapter();
  const titleId = useId();
  const rowId = useId();
  // The row checkbox is named "Select <name>" from the visible name cell, so the name appears once
  // in the row; only the words around it are hidden text.
  const [selectBefore = "", selectAfter = ""] = t("records.list.selectRow", {
    text: "\u0000",
  }).split("\u0000");
  const [searchOpen, setSearchOpen] = useState(
    Boolean(
      search &&
        (search.name ||
          search.module ||
          search.deletedBy ||
          search.date ||
          search.time !== "01:00"),
    ),
  );
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const selectedIds = rows.filter((row) => selection.has(row.id)).map((row) => row.id);
  const allSelected = rows.length > 0 && selectedIds.length === rows.length;
  const outline = "border font-normal";
  const destructive = `${outline} border-danger text-danger`;

  return (
    <section
      aria-labelledby={titleId}
      aria-busy={busy}
      className="flex h-full min-h-0 flex-col rounded-xl border border-panel-border bg-surface p-6 text-base text-text"
    >
      <div className="flex items-center justify-between gap-4">
        <h2 id={titleId} className="text-xl font-bold text-text-strong">
          {copy("Recycle Bin")}
        </h2>
        <Button variant="icon" size="sm" onPress={onHelp}>
          {copy("Help")}
        </Button>
      </div>
      <p className="mt-1">
        {copy("Deleted records you have access to are displayed in the Recycle Bin.")}
      </p>
      <ul className="mt-4 list-disc space-y-1 pl-5">
        <li>
          {copy("Deleted records remain here for 60 days before they are permanently removed.")}
        </li>
        <li>
          {copy("Only users with an administrator profile can permanently delete records here.")}
        </li>
        <li>
          {copy(
            "You can restore your own records. Restoring other users’ records requires the appropriate permissions.",
          )}
        </li>
        <li>
          {copy(
            "Mass restore excludes Notes, Attachments, Emails, Visits and Appointments while their parent records remain in the Recycle Bin.",
          )}
        </li>
      </ul>
      <fieldset
        aria-label={copy("Recycle Bin actions")}
        className="mt-8 flex flex-wrap items-center gap-3"
      >
        <Button
          variant="ghost"
          size="sm"
          className={`${outline} border-primary text-primary`}
          isDisabled={busy}
          onPress={() => onRestore(selectedIds)}
        >
          {copy("Restore")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className={destructive}
          isDisabled={busy}
          onPress={() => onDelete(selectedIds)}
        >
          {copy("Delete")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className={`ml-auto ${destructive}`}
          isDisabled={busy}
          onPress={() => onEmpty(selectedIds)}
        >
          {copy("Empty Recycle Bin")}
        </Button>
      </fieldset>
      <p className="mb-1 mt-5 text-right text-text-muted">
        {t("records.utilities.binRange", {
          from: rows.length ? (page - 1) * perPage + 1 : 0,
          to: rows.length ? (page - 1) * perPage + rows.length : 0,
          total,
        })}
      </p>
      <section
        aria-label={copy("Deleted records")}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users must be able to scroll this independent region.
        tabIndex={0}
        className="min-h-0 flex-1 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        <table aria-label={copy("Recycle Bin records")} className="w-full text-left">
          <thead className="sticky top-0 bg-surface">
            <tr className="border-y border-panel-border">
              <th scope="col" className="w-10 px-2 py-2">
                <Checkbox
                  label={copy("Select all records")}
                  isDisabled={busy}
                  hideLabel
                  isSelected={allSelected}
                  isIndeterminate={selectedIds.length > 0 && !allSelected}
                  onChange={(checked) =>
                    setSelection(checked ? new Set(rows.map((row) => row.id)) : new Set())
                  }
                />
              </th>
              {["Name", "Type", "Deleted By", "Deleted Time"].map((label) => (
                <th key={label} scope="col" className="px-3 py-2 font-normal text-text-strong">
                  {copy(label)}
                </th>
              ))}
              <th scope="col" className="w-8">
                <Button
                  variant="icon"
                  size="sm"
                  aria-label={copy("Search")}
                  aria-expanded={searchOpen}
                  onPress={() => setSearchOpen((open) => !open)}
                >
                  <Icons.filterToggle aria-hidden className="h-4 w-4" />
                </Button>
              </th>
            </tr>
          </thead>
          <tbody>
            {searchOpen && <SearchRows onSearch={onSearch} busy={busy} initialSearch={search} />}
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-row-separator">
                <td className="px-2 py-3">
                  {selectBefore.trim() && (
                    <span id={`${rowId}-${row.id}-before`} hidden>
                      {selectBefore.trim()}
                    </span>
                  )}
                  {selectAfter.trim() && (
                    <span id={`${rowId}-${row.id}-after`} hidden>
                      {selectAfter.trim()}
                    </span>
                  )}
                  <Checkbox
                    label=""
                    aria-labelledby={[
                      selectBefore.trim() && `${rowId}-${row.id}-before`,
                      `${rowId}-${row.id}-name`,
                      selectAfter.trim() && `${rowId}-${row.id}-after`,
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    isDisabled={busy}
                    hideLabel
                    isSelected={selection.has(row.id)}
                    onChange={(checked) =>
                      setSelection((previous) => {
                        const next = new Set(
                          [...previous].filter((id) => rows.some((item) => item.id === id)),
                        );
                        if (checked) next.add(row.id);
                        else next.delete(row.id);
                        return next;
                      })
                    }
                  />
                </td>
                <td className="px-3 py-3">
                  <span id={`${rowId}-${row.id}-name`}>{row.name}</span>
                  {row.relatedCount ? (
                    <span className="ml-2 text-text-muted">
                      {t("records.utilities.binRelated", { count: row.relatedCount })}
                    </span>
                  ) : null}
                </td>
                <td className="px-3 py-3">
                  {row.type === "Notes"
                    ? t("metadata.relatedLists.notes")
                    : metadata.getModulePlural(row.type)}
                </td>
                <td className="px-3 py-3">{row.deletedBy}</td>
                <td className="whitespace-nowrap px-3 py-3">{row.deletedTime}</td>
                <td />
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="p-6 text-center text-text-muted">
                  {copy("No deleted records.")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
      {onPageChange && (
        <fieldset
          aria-label={copy("Recycle Bin pagination")}
          className="mt-3 flex justify-end gap-3"
        >
          <Button
            variant="secondary"
            size="sm"
            isDisabled={busy || page <= 1}
            onPress={() => onPageChange(page - 1)}
          >
            {copy("Previous")}
          </Button>
          <span className="self-center">{t("records.utilities.binPage", { page })}</span>
          <Button
            variant="secondary"
            size="sm"
            isDisabled={busy || page * perPage >= total}
            onPress={() => onPageChange(page + 1)}
          >
            {copy("Next")}
          </Button>
        </fieldset>
      )}
    </section>
  );
}
