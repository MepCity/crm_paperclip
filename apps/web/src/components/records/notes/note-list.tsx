"use client";

import type { ReactNode } from "react";
import { Button } from "react-aria-components";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuDivider, MenuItem, MenuSection, MenuTrigger } from "@/components/ui/menu";
import { Select, SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";
import { useUtilityLabel } from "@/i18n/utility-labels";
import { NoteRow } from "./note-row";
import { type NoteSortOrder, sortNotes } from "./note-sort";

export interface NoteListItem {
  id: string;
  title: string | null;
  body: ReactNode;
  attachments?: ReactNode;
  parentLabel: string;
  parentHref: string;
  createdAt: string;
  authorName: string;
  canEdit: boolean;
  canDelete: boolean;
}

/** Whose notes an account lists: with those of its contacts and deals, or only its own. */
export type NoteScope = "all" | "accounts";

export interface NoteListProps {
  items: readonly NoteListItem[];
  sort: NoteSortOrder;
  onSortChange: (order: NoteSortOrder) => void;
  /** Adds the choice of whose notes to list to the sort menu. */
  scope?: { value: NoteScope; onChange: (scope: NoteScope) => void };
  onEdit: (id: string) => void;
  onDelete: (id: string) => void | Promise<void>;
  editingId?: string | null;
  renderEditor?: (id: string) => ReactNode;
  footer?: ReactNode;
  status?: ReactNode;
}

const sortOptions = [
  { id: "recentLast", name: "Recent Last" },
  { id: "recentFirst", name: "Recent First" },
];

export function NoteList({
  items,
  sort,
  onSortChange,
  scope,
  onEdit,
  onDelete,
  editingId,
  renderEditor,
  footer,
  status,
}: NoteListProps) {
  const copy = useUtilityLabel();
  const editor =
    editingId && renderEditor ? <li key={editingId}>{renderEditor(editingId)}</li> : null;
  const visible = status == null ? sortNotes(items, sort) : [];
  const rows = visible.map((item) =>
    item.id === editingId && editor ? (
      editor
    ) : (
      <NoteRow key={item.id} item={item} onEdit={onEdit} onDelete={onDelete} />
    ),
  );
  // Keep the keyed editor in the same list while the current scope is loading or omits its row.
  if (editor && !visible.some(({ id }) => id === editingId)) rows.push(editor);
  return (
    <div className="note-list">
      <div className="note-list-sort flex justify-end">
        {scope ? (
          <ScopedSortMenu sort={sort} onSortChange={onSortChange} scope={scope} />
        ) : (
          <Select
            label={copy("Sort notes")}
            hideLabel
            variant="sort"
            items={sortOptions}
            selectedKey={sort}
            onSelectionChange={(key) => {
              if (key === "recentLast" || key === "recentFirst") onSortChange(key);
            }}
          >
            {(option) => (
              <SelectItem variant="sort" id={option.id}>
                {copy(option.name)}
              </SelectItem>
            )}
          </Select>
        )}
      </div>
      {status == null || rows.length > 0 ? <ul>{rows}</ul> : null}
      {status ?? footer}
    </div>
  );
}

/** The account's sort menu: whose notes to list, then their order. */
function ScopedSortMenu({
  sort,
  onSortChange,
  scope,
}: Pick<NoteListProps, "sort" | "onSortChange"> & Required<Pick<NoteListProps, "scope">>) {
  const copy = useUtilityLabel();
  const t = useUiTranslations();
  const label = (id: NoteSortOrder) =>
    copy(sortOptions.find((option) => option.id === id)?.name ?? "");
  const item = (id: string, name: string) => (
    <MenuItem id={id} textValue={name}>
      {({ isSelected }) => (
        <span className="flex items-center gap-2">
          <Icons.check aria-hidden className={`size-4 ${isSelected ? "" : "invisible"}`} />
          {name}
        </span>
      )}
    </MenuItem>
  );
  return (
    <MenuTrigger>
      <Button
        aria-label={`${label(sort)} ${copy("Sort notes")}`}
        className="record-control record-control-sort flex items-center justify-between text-left"
      >
        <span className="truncate">{label(sort)}</span>
        <Icons.chevronDown className="h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
      </Button>
      <Menu aria-label={copy("Sort notes")}>
        <MenuSection
          aria-label={t("records.noteScope.label")}
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[scope.value]}
          onSelectionChange={(keys) => {
            if (keys !== "all") scope.onChange(keys.has("accounts") ? "accounts" : "all");
          }}
        >
          {item("all", t("records.noteScope.all"))}
          {item("accounts", t("records.noteScope.accounts"))}
        </MenuSection>
        <MenuDivider />
        <MenuSection
          aria-label={copy("Sort notes")}
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[sort]}
          onSelectionChange={(keys) => {
            if (keys !== "all")
              onSortChange(keys.has("recentFirst") ? "recentFirst" : "recentLast");
          }}
        >
          {item("recentFirst", label("recentFirst"))}
          {item("recentLast", label("recentLast"))}
        </MenuSection>
      </Menu>
    </MenuTrigger>
  );
}
