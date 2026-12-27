"use client";

import type { SortSpec } from "@crm/core/records";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select, SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";
import "@/components/parts.css";

/** ListBox key for the None option; no field API name uses this spelling. */
const NONE_KEY = "sort-none";

/**
 * Gap between the 27 px toolbar Sort button and the Sort dialog (outer box top y 138
 * beneath the 27 px button centred in the 47 px toolbar).
 */
const SORT_ANCHOR_OFFSET = 9;

/**
 * list-views.md › Sort By field dropdown measures the panel top at y 222, one pixel above the
 * selector's bottom edge (y 223), so the panel covers the selector's bottom border.
 */
const SORT_FIELD_DROPDOWN_OFFSET = -1;

interface FieldOption {
  key: string;
  label: string;
  apiName: string | null;
}

export interface SortPopoverProps {
  fields: readonly { apiName: string; label: string }[];
  sort: SortSpec | null;
  onApply: (sort: SortSpec | null) => void;
  isDisabled?: boolean | undefined;
  onOpenChange?: (open: boolean) => void;
}

/** Marks a toolbar button whose choice changes the list. */
export function AppliedDot() {
  return <span aria-hidden data-applied className="h-1.5 w-1.5 rounded-full bg-accent-blue" />;
}

export function SortPopover({ fields, sort, onApply, isDisabled, onOpenChange }: SortPopoverProps) {
  const t = useUiTranslations();
  const [open, setOpen] = useState(false);
  const [field, setField] = useState(sort?.field ?? "");
  const [order, setOrder] = useState<SortSpec["order"]>(sort?.order ?? "asc");
  const [noneSelected, setNoneSelected] = useState(false);
  const validField = fields.some((option) => option.apiName === field);
  const initialField =
    sort && fields.some((option) => option.apiName === sort.field) ? sort.field : "";
  const initialOrder: SortSpec["order"] = sort?.order ?? "asc";
  const currentField = validField ? field : "";
  const changed = currentField !== initialField || (validField && order !== initialOrder);
  const canApply = changed && (validField || (noneSelected && Boolean(initialField)));
  const changeOpen = (next: boolean) => {
    if (next) {
      setField(sort?.field ?? "");
      setNoneSelected(false);
      setOrder(sort?.order ?? "asc");
    }
    setOpen(next);
    onOpenChange?.(next);
  };
  return (
    <PopoverTrigger isOpen={open} onOpenChange={changeOpen}>
      <Button
        variant="ghost"
        size="listToolbar"
        className="gap-1 rounded-(--radius-list-toolbar-tile)!"
        data-part="sort"
        isDisabled={isDisabled}
        aria-label={t("records.list.sort")}
      >
        <Icons.sort aria-hidden="true" className="h-4 w-4" />
        {t("records.list.sort")}
        {sort ? <AppliedDot /> : null}
      </Button>
      <Popover
        title={t("records.list.sort")}
        hideTitle
        offset={SORT_ANCHOR_OFFSET}
        placement="bottom start"
        className="record-sort-popover w-(--size-popover-sort-width) h-(--size-popover-sort-height)"
        contentClassName="record-sort-dialog"
        shouldCloseOnInteractOutside={(element) =>
          !element.closest("[data-trigger='Select']") &&
          !element.closest(".record-sort-field-dropdown")
        }
      >
        <div className="record-sort-fields">
          <SortByFieldSelect
            fields={fields}
            value={validField ? field : null}
            onChange={(apiName) => {
              setField(apiName ?? "");
              setNoneSelected(apiName === null);
            }}
          />
          <Select
            variant="sort"
            label={t("recordUi.sort.order")}
            hideLabel
            isDisabled={!validField}
            items={[
              { id: "asc", label: t("recordUi.sort.ascending") },
              { id: "desc", label: t("recordUi.sort.descending") },
            ]}
            value={order}
            onChange={(key) => setOrder(key === "desc" ? "desc" : "asc")}
          >
            {(item) => (
              <SelectItem variant="sort" id={item.id}>
                {item.label}
              </SelectItem>
            )}
          </Select>
        </div>
        <div className="record-sort-actions">
          <Button variant="secondary" size="popup" onPress={() => changeOpen(false)}>
            {t("common.actions.cancel")}
          </Button>
          <Button
            size="popup"
            isDisabled={!canApply}
            onPress={() => {
              onApply(noneSelected ? null : { field, order });
              changeOpen(false);
            }}
          >
            {t("recordUi.sort.apply")}
          </Button>
        </div>
      </Popover>
    </PopoverTrigger>
  );
}

/** The Sort By field and its searchable option list: None first, then the given fields. */
function SortByFieldSelect({
  fields,
  value,
  onChange,
}: {
  fields: readonly { apiName: string; label: string }[];
  value: string | null;
  onChange: (apiName: string | null) => void;
}) {
  const t = useUiTranslations();
  const options: FieldOption[] = [
    { key: NONE_KEY, label: t("recordUi.sort.none"), apiName: null },
    ...fields.map((field) => ({ key: field.apiName, label: field.label, apiName: field.apiName })),
  ];
  const selectedKey = value ?? NONE_KEY;
  const selectedLabel =
    options.find((option) => option.key === selectedKey)?.label ?? t("recordUi.sort.none");
  return (
    <SearchableSelect
      variant="sort"
      autoFocus
      label={t("recordUi.sort.sortBy")}
      panelTitle={t("recordUi.sort.sortByFields")}
      searchLabel={t("records.list.searchFields")}
      valueText={selectedLabel}
      options={options}
      optionKey={(option) => option.key}
      optionText={(option) => option.label}
      selectedKey={selectedKey}
      onSelect={(option) => onChange(option.apiName)}
      offset={SORT_FIELD_DROPDOWN_OFFSET}
      popoverClassName="record-sort-field-dropdown w-(--size-popover-sort-field-dropdown-width) h-(--size-popover-sort-field-dropdown-height)"
      contentClassName="record-sort-field-dialog"
      searchClassName="record-sort-field-search px-1.5"
      listClassName="record-sort-field-list h-(--size-popover-sort-field-dropdown-list-height) overflow-y-auto"
    >
      {(option) => (
        <SelectItem variant="sort" id={option.key}>
          {option.label}
        </SelectItem>
      )}
    </SearchableSelect>
  );
}
