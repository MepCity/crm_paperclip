"use client";

import { MAX_SAVED_FILTER_NAME, type ModuleApiName, type SavedListFilter } from "@crm/core/records";
import { useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useRecordCount } from "@/lib/api/client/hooks";
import type { AppliedListFilter } from "@/lib/records/list-filter-state";
import { panelQuery } from "@/lib/records/saved-filters";

function FilterNameDialog({
  title,
  initialName = "",
  onSave,
  onClose,
}: {
  title: string;
  initialName?: string;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const [name, setName] = useState(initialName);
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      aria-labelledby={titleId}
    >
      <form
        className="flex flex-col gap-5 p-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          onSave(name.trim());
          onClose();
        }}
      >
        <h2 id={titleId} className="m-0 text-xl font-semibold">
          {title}
        </h2>
        <TextField
          label={t("records.filter.savedName")}
          value={name}
          onChange={setName}
          maxLength={MAX_SAVED_FILTER_NAME}
          autoFocus
        />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="toolbar" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" size="toolbar" isDisabled={!name.trim()}>
            {t("common.actions.save")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}

/** Next to an applied filter that is not saved as it stands. */
export function SaveFilterControl({
  changesSaved,
  onUpdate,
  onCreate,
}: {
  /** The applied filter started as a saved one and was changed. */
  changesSaved: boolean;
  onUpdate: () => void;
  onCreate: (name: string) => void;
}) {
  const t = useUiTranslations();
  const [naming, setNaming] = useState(false);
  return (
    <>
      {changesSaved ? (
        <MenuTrigger>
          <Button variant="secondary" size="listToolbar">
            {t("records.filter.save")}
            <Icons.chevronDown aria-hidden className="h-4 w-4" />
          </Button>
          <Menu
            aria-label={t("records.filter.save")}
            placement="bottom start"
            onAction={(key) => (key === "update" ? onUpdate() : setNaming(true))}
          >
            <MenuItem id="update">{t("common.actions.save")}</MenuItem>
            <MenuItem id="create">{t("records.filter.saveAsNew")}</MenuItem>
          </Menu>
        </MenuTrigger>
      ) : (
        <Button variant="secondary" size="listToolbar" onPress={() => setNaming(true)}>
          {t("records.filter.save")}
        </Button>
      )}
      {naming ? (
        <FilterNameDialog
          title={t("records.filter.save")}
          onSave={onCreate}
          onClose={() => setNaming(false)}
        />
      ) : null}
    </>
  );
}

function SavedFilterCount({
  module,
  viewId,
  filter,
  open,
}: {
  module: ModuleApiName;
  viewId: string;
  filter: SavedListFilter;
  open: (filter: SavedListFilter) => AppliedListFilter;
}) {
  // Counted once for the filter as it is stored; a relative period must not ask again each render.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `open` reads the clock
  const query = useMemo(() => ({ viewId, ...panelQuery(open(filter)) }), [viewId, filter]);
  const count = useRecordCount(module, query);
  return count.data === undefined ? null : (
    <span className="shrink-0 rounded border border-border px-1 text-xs">{count.data}</span>
  );
}

/** The person's own filters of the view, above the panel's choices. */
export function SavedFilterList({
  module,
  viewId,
  filters,
  activeId,
  toApplied,
  onChoose,
  onChange,
}: {
  module: ModuleApiName;
  viewId: string;
  filters: readonly SavedListFilter[];
  activeId: string | null;
  toApplied: (filter: SavedListFilter) => AppliedListFilter;
  onChoose: (filter: SavedListFilter) => void;
  onChange: (filters: readonly SavedListFilter[]) => void;
}) {
  const t = useUiTranslations();
  const [open, setOpen] = useState<{ kind: "rename" | "delete"; filter: SavedListFilter } | null>(
    null,
  );
  if (filters.length === 0) return null;
  return (
    <div className="border-b border-border py-3">
      <Disclosure
        variant="filter"
        label={t("records.filter.saved")}
        count={filters.length}
        defaultExpanded
      >
        <ul className="m-0 list-none p-0 pt-2" aria-label={t("records.filter.saved")}>
          {filters.map((filter) => (
            <li
              key={filter.id}
              className={`group/saved flex items-center gap-1 rounded-sm pl-2 ${
                filter.id === activeId ? "bg-surface-selected" : "hover:bg-surface-hover"
              }`}
            >
              <button
                type="button"
                aria-pressed={filter.id === activeId}
                title={filter.name}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1 text-left text-sm text-text"
                onClick={() => onChoose(filter)}
              >
                <span className="truncate">{filter.name}</span>
                <SavedFilterCount
                  module={module}
                  viewId={viewId}
                  filter={filter}
                  open={toApplied}
                />
              </button>
              <MenuTrigger>
                <Button
                  variant="ghost"
                  size="listIcon"
                  aria-label={t("common.optionsOf", { label: filter.name })}
                  className="opacity-0 focus-visible:opacity-100 aria-expanded:opacity-100 group-hover/saved:opacity-100"
                >
                  <Icons.ellipsis aria-hidden className="h-4 w-4" />
                </Button>
                <Menu
                  aria-label={t("common.optionsOf", { label: filter.name })}
                  placement="bottom start"
                  onAction={(key) =>
                    setOpen({ kind: key === "delete" ? "delete" : "rename", filter })
                  }
                >
                  <MenuItem id="rename">{t("records.filter.rename")}</MenuItem>
                  <MenuItem id="delete">{t("common.actions.delete")}</MenuItem>
                </Menu>
              </MenuTrigger>
            </li>
          ))}
        </ul>
      </Disclosure>
      {open?.kind === "rename" ? (
        <FilterNameDialog
          title={t("records.filter.renameTitle")}
          initialName={open.filter.name}
          onSave={(name) =>
            onChange(filters.map((item) => (item.id === open.filter.id ? { ...item, name } : item)))
          }
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === "delete" ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(next) => {
            if (!next) setOpen(null);
          }}
          title={t("records.filter.deleteTitle")}
          message={t("records.filter.deleteNote")}
          confirmLabel={t("records.filter.deleteConfirm")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          onConfirm={() => {
            onChange(filters.filter((item) => item.id !== open.filter.id));
            setOpen(null);
          }}
        />
      ) : null}
    </div>
  );
}
