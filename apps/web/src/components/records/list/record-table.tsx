"use client";

import type { FormatOptions } from "@crm/core/format";
import type {
  FieldDefinition,
  ListResult,
  ModuleApiName,
  RecordData,
  SortSpec,
} from "@crm/core/records";
import { LOCK_FIELD } from "@crm/core/records/locking";
import {
  type ComponentType,
  type CSSProperties,
  type ReactNode,
  type SVGProps,
  useState,
} from "react";
import { SharedMark } from "@/components/records/sharing/shared-mark";
import { AlphabetFilter } from "@/components/ui/alphabet-filter";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { type RecordAccess, recordAllows, useModulePermission } from "@/lib/access";
import { usePageRenderTime } from "@/lib/api/client/page-hydration";
import { recordFormat } from "@/lib/records/record-format";
import { usePlacedButtons } from "@/modules/custom-actions/placed-buttons";
import { useLiftedMasks } from "../masked-values";
import { PhoneCallButton } from "../phone-call-button";
import { RowActionsMenu } from "../row-actions-menu";
import { activityDue, formatActivityRibbonDate } from "./activity-due";
import { ActivityRibbon } from "./activity-ribbon";
import { CellValue } from "./cell-value";
import { ColumnResizeHandle } from "./column-resize-handle";
import type { ColumnWidths } from "./column-widths";
import { listPersonName } from "./person-name";
import { RecordTableFooter, type RecordTableFooterProps } from "./record-table-footer";

type ActivitySummary = NonNullable<ListResult["activitySummaries"]>[string];

export interface RecordTableProps {
  laterInventory?: boolean;
  badgeColumn?: boolean;
  activitySummaries?: ListResult["activitySummaries"];
  /** Which of the records are shared one by one, and how. */
  shared?: ListResult["shared"];
  /** Page of the activity a row's flag stands for. */
  activityHref?: (activity: ActivitySummary) => string;
  /** Columns that stay in sight while the others scroll, drawn first. */
  pinnedColumns?: readonly string[];
  onPinColumn?: (field: string) => void;
  onHideColumn?: (field: string) => void;
  /** Columns the filter panel has an editor for. */
  filterableFields?: ReadonlySet<string>;
  onFilterColumn?: (field: string) => void;
  /** Widths the person gave to columns, by API name. */
  columnWidths?: ColumnWidths;
  /** Makes the column edges movable; null asks for the default width. */
  onColumnResize?: (field: string, width: number | null) => void;
  /** Module of the rows; a populated phone cell then offers Call, which logs a call. */
  phoneCallModule?: ModuleApiName;
  /** The records' module: row tools the reader has no right to are left out. */
  module?: ModuleApiName;
  /** Salutation picklist labels of the module, stripped from Leads/Contacts name cells. */
  salutations?: readonly string[];
  linkWebsite?: boolean;
  /** Columns in screen order. Labels come from the field, not from a module. */
  columns: readonly FieldDefinition[];
  records: readonly RecordData[];
  /** API name of the column whose value links to the row. */
  linkField: string;
  /**
   * Display label for the link column header. When omitted, the field's own
   * metadata label is used.
   */
  linkFieldLabel?: string;
  rowHref: (record: RecordData) => string;
  /** Selected record ids. Selection of ids outside this page is preserved. */
  selectedIds: readonly string[];
  onSelectedIdsChange: (ids: readonly string[]) => void;
  /** API names whose header offers the column options menu. */
  sortableFields: ReadonlySet<string>;
  /** Called with the order picked in that menu. The page owns the applied sort. */
  onSortChange: (sort: SortSpec) => void;
  /**
   * Alphabetical filter of the link column header. Drawn only when it is supplied:
   * `value` is the chosen letter, or null for `All`.
   */
  alphabet?: { value: string | null; onChange: (letter: string | null) => void };
  /** When set, cell text wraps and the row grows. Otherwise the cell truncates. */
  wrapText: boolean;
  emptyMessage: string;
  emptyContent?: ReactNode;
  /** Header slot for the 40px View Settings cell. Empty in this delivery. */
  settings?: ReactNode;
  /** User id → display name. See `CellValue`. */
  ownerNames?: Readonly<Record<string, string>>;
  format: FormatOptions;
  /** Activities lists: numeric dates (MEP-590 rows 26, 28, 29). */
  numericDates?: boolean;
  /** Activities list: draw the Related To module pictogram (Meetings). */
  relatedToPictogram?: boolean;
  /** Activities list: boolean field marking all-day rows, whose datetime cells show only the date. */
  allDayField?: string;
  /** Edit page of a row; the `edit` hover tool links there. */
  rowEditHref?: (record: RecordData) => string;
  /** Hover tool sequence before the checkbox; default ellipsis + note. */
  rowTools?: readonly ("edit" | "ellipsis" | "note")[];
  footer: RecordTableFooterProps;
}

const halfLeading = [
  "box-border w-[calc(var(--size-list-leading-pair-width)/2)]",
  "min-w-[calc(var(--size-list-leading-pair-width)/2)]",
  "max-w-[calc(var(--size-list-leading-pair-width)/2)]",
  "bg-surface p-0",
].join(" ");

const dataColumn = [
  "box-border w-(--size-list-column-width) min-w-(--size-list-column-width)",
  "max-w-(--size-list-column-width) bg-surface p-0",
].join(" ");

const badgeColumnClass = [
  "box-border w-(--size-list-badge-width) min-w-(--size-list-badge-width)",
  "max-w-(--size-list-badge-width) bg-surface p-0",
].join(" ");

const headerBox = [
  "sticky top-0 h-(--size-list-header-height) overflow-hidden",
  "border-b-(length:--size-list-header-border) border-b-panel-border",
  "text-left align-middle text-md font-normal text-text-strong",
].join(" ");

const bodyBox = "border-b border-b-row-separator align-top text-md font-normal text-text";

const inset = "ps-(--size-list-cell-inset)";

const cellLine = [
  "flex w-full items-start py-(--size-list-row-pad)",
  "leading-(--size-list-line-height)",
].join(" ");

/**
 * Module-agnostic records table: leading pair, optional badge strip and data
 * columns. The data area scrolls horizontally. View Settings is a header overlay.
 */
export function RecordTable({
  laterInventory = false,
  badgeColumn = true,
  activitySummaries,
  shared,
  activityHref,
  pinnedColumns = [],
  onPinColumn,
  onHideColumn,
  filterableFields,
  onFilterColumn,
  columnWidths,
  onColumnResize,
  phoneCallModule,
  module,
  salutations,
  linkWebsite = false,
  columns: givenColumns,
  records,
  linkField,
  linkFieldLabel,
  rowHref,
  selectedIds,
  onSelectedIdsChange,
  sortableFields,
  onSortChange,
  alphabet,
  wrapText,
  emptyMessage,
  emptyContent,
  settings,
  ownerNames,
  format,
  numericDates,
  relatedToPictogram,
  allDayField,
  rowEditHref,
  rowTools = ["ellipsis", "note"],
  footer,
}: RecordTableProps) {
  const t = useUiTranslations();
  const empty = records.length === 0;
  const masks = useLiftedMasks(module, records);
  const [draft, setDraft] = useState<{ field: string; width: number } | null>(null);
  const columns = [
    ...givenColumns.filter((field) => pinnedColumns.includes(field.apiName)),
    ...givenColumns.filter((field) => !pinnedColumns.includes(field.apiName)),
  ];
  const widthOf = (field: string) => (draft?.field === field ? draft.width : columnWidths?.[field]);
  /** Where a pinned column stops: behind the row tools and the pinned columns before it. */
  const pinnedLeft = (field: string) =>
    `calc(${[
      "var(--size-list-leading-pair-width)",
      ...(badgeColumn && !empty ? ["var(--size-list-badge-width)"] : []),
      ...columns
        .slice(
          0,
          columns.findIndex(({ apiName }) => apiName === field),
        )
        .map((before) => {
          const width = widthOf(before.apiName);
          return width === undefined ? "var(--size-list-column-width)" : `${width}px`;
        }),
    ].join(" + ")})`;
  const columnStyle = (field: string): CSSProperties | undefined => {
    const width = widthOf(field);
    const size = width === undefined ? {} : { width, minWidth: width, maxWidth: width };
    const pinned = pinnedColumns.includes(field) ? { left: pinnedLeft(field) } : {};
    return { ...size, ...pinned };
  };
  const pinnedClass = (field: string, layer: string) =>
    pinnedColumns.includes(field) ? `sticky ${layer}` : "";
  const canEdit = useModulePermission(module, "edit");
  const hasRowButtons = usePlacedButtons().at("row").length > 0;
  const toolsFor = (record: RecordData & { $access?: RecordAccess }) =>
    canEdit && recordAllows(record.$access, "edit")
      ? rowTools
      : rowTools.filter((tool) => tool !== "edit");
  // A view without the name column still needs a way into its records.
  const openField = columns.some((field) => field.apiName === linkField)
    ? linkField
    : columns.find((field) => field.dataType === "text")?.apiName;

  const selected = new Set(selectedIds);
  const pageIds = records.map((record) => record.id);
  const allSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const someSelected = !allSelected && pageIds.some((id) => selected.has(id));

  function changePage(checked: boolean) {
    const next = new Set(selectedIds);
    for (const id of pageIds) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    onSelectedIdsChange([...next]);
  }

  function changeRow(id: string, checked: boolean) {
    const next = new Set(selectedIds);
    if (checked) next.add(id);
    else next.delete(id);
    onSelectedIdsChange([...next]);
  }

  return (
    <div
      data-part="card"
      className="relative flex max-h-full min-h-0 max-w-full flex-col overflow-hidden rounded-md border border-panel-border bg-surface"
    >
      <section
        aria-label={empty ? t("records.transfer.exportColRecords") : undefined}
        className={`min-h-0 flex-1 overflow-x-auto overflow-y-auto ${
          empty ? "outline-none focus-visible:ring-2 focus-visible:ring-focus-ring" : ""
        }`}
        // No row control is focusable when the page is empty, so the scroller
        // itself takes keyboard focus (WCAG 2.1.1 / scrollable region).
        tabIndex={empty ? 0 : undefined}
      >
        {/* Separate borders keep the 2px header rule inside each cell box. */}
        <table
          className="w-max min-w-full border-separate border-spacing-0"
          aria-label={t("records.transfer.exportColRecords")}
        >
          <thead>
            <tr data-part="header">
              <td
                data-part="leading"
                className={`${halfLeading} ${headerBox} sticky left-0 z-30`}
              />
              {empty ? (
                <td
                  data-part="leading"
                  className={`${halfLeading} ${headerBox} sticky left-[calc(var(--size-list-leading-pair-width)/2)] z-30`}
                />
              ) : (
                <th
                  scope="col"
                  data-part="leading"
                  className={`${halfLeading} ${headerBox} sticky left-[calc(var(--size-list-leading-pair-width)/2)] z-30`}
                >
                  <div className="flex h-full items-center justify-end pe-(--size-list-checkbox-inset)">
                    <SelectionBox
                      label={t("records.list.selectAllRows")}
                      isSelected={allSelected}
                      isIndeterminate={someSelected}
                      onChange={changePage}
                    />
                  </div>
                </th>
              )}
              {empty || !badgeColumn ? null : (
                <th
                  scope="col"
                  data-part="badge"
                  className={`${badgeColumnClass} ${headerBox} sticky left-(--size-list-leading-pair-width) z-30`}
                >
                  <span className="sr-only">{t("recordUi.list.badges")}</span>
                </th>
              )}
              {columns.map((field) => {
                const isLinkField = field.apiName === linkField;
                const label = isLinkField && linkFieldLabel ? linkFieldLabel : field.label;
                const hasOptions =
                  sortableFields.has(field.apiName) || field.masked?.open || onHideColumn;
                return (
                  <th
                    key={field.apiName}
                    scope="col"
                    data-part="column"
                    data-name-column={isLinkField || undefined}
                    data-alphabet-active={(isLinkField && Boolean(alphabet?.value)) || undefined}
                    aria-label={label}
                    style={columnStyle(field.apiName)}
                    className={`${dataColumn} ${headerBox} ${pinnedClass(field.apiName, "z-30") || "z-20"} group/column`}
                  >
                    <div
                      data-part="header-content"
                      className={`flex h-full items-center overflow-hidden ${inset}`}
                    >
                      <span data-part="header-label" className="min-w-0 truncate">
                        {label}
                      </span>
                      {isLinkField && alphabet ? (
                        <AlphabetFilter
                          label={t("records.list.filterByFirstLetter")}
                          value={alphabet.value}
                          onChange={alphabet.onChange}
                          className="shrink-0"
                        />
                      ) : null}
                    </div>
                    {hasOptions ? (
                      <ColumnOptionsMenu
                        field={field.apiName}
                        label={label}
                        isNameColumn={isLinkField}
                        onSortChange={sortableFields.has(field.apiName) ? onSortChange : undefined}
                        masks={field.masked?.open ? masks : undefined}
                        pinned={pinnedColumns.includes(field.apiName)}
                        onPin={onPinColumn}
                        onFilter={filterableFields?.has(field.apiName) ? onFilterColumn : undefined}
                        onHide={onHideColumn}
                        // Without the name there is no way into a record.
                        mayHide={!isLinkField}
                      />
                    ) : null}
                    <span
                      data-part="divider"
                      aria-hidden="true"
                      className="pointer-events-none absolute top-(--size-list-header-rule-offset) right-0 h-(--size-list-header-rule) w-px bg-panel-border"
                    />
                    {onColumnResize ? (
                      <ColumnResizeHandle
                        label={label}
                        width={columnWidths?.[field.apiName]}
                        onDraft={(width) =>
                          setDraft(width === null ? null : { field: field.apiName, width })
                        }
                        onResize={(width) => onColumnResize(field.apiName, width)}
                      />
                    ) : null}
                  </th>
                );
              })}
            </tr>
          </thead>
          {empty ? null : (
            <tbody>
              {records.map((record) => (
                <tr
                  key={record.id}
                  data-part="row"
                  className={
                    laterInventory
                      ? "group/row hover:bg-surface-selected"
                      : hasRowButtons
                        ? "group/row"
                        : undefined
                  }
                >
                  <td
                    data-part="leading"
                    className={`${halfLeading} ${bodyBox} sticky left-0 z-10 group-hover/row:bg-surface-selected`}
                  >
                    {laterInventory ? (
                      <div className="flex pt-(--size-list-checkbox-offset) opacity-0 transition-none group-hover/row:opacity-100 group-focus-within/row:opacity-100">
                        {toolsFor(record).map((tool) =>
                          tool === "note" ? (
                            <Button
                              key={tool}
                              variant="ghost"
                              size="compact"
                              aria-label={t("metadata.relatedLists.notes")}
                              laterModule="M6"
                              className="transition-none"
                            >
                              <Icons.messageSquare aria-hidden className="h-4 w-4" />
                            </Button>
                          ) : tool === "edit" && rowEditHref ? (
                            <Link
                              key={tool}
                              variant="ghost"
                              size="compact"
                              aria-label={t("recordUi.list.editRecord")}
                              href={rowEditHref(record)}
                              prefetch={false}
                              className="transition-none"
                            >
                              <Icons.boardEdit aria-hidden className="h-4 w-4" />
                            </Link>
                          ) : tool === "ellipsis" ? (
                            <RowActionsMenu
                              module={module}
                              record={record}
                              key={tool}
                              label={t("recordUi.list.recordActions")}
                              recordHref={rowHref(record)}
                            />
                          ) : (
                            <Button
                              key={tool}
                              variant="ghost"
                              size="compact"
                              aria-label={
                                tool === "edit"
                                  ? t("recordUi.list.editRecord")
                                  : t("recordUi.list.recordActions")
                              }
                              laterModule="M6"
                              className="transition-none"
                            >
                              {tool === "edit" ? (
                                <Icons.boardEdit aria-hidden className="h-4 w-4" />
                              ) : (
                                <Icons.ellipsis aria-hidden className="h-4 w-4" />
                              )}
                            </Button>
                          ),
                        )}
                      </div>
                    ) : null}
                    {hasRowButtons && !(laterInventory && rowTools.includes("ellipsis")) ? (
                      <div className="flex pt-(--size-list-checkbox-offset) opacity-0 transition-none group-hover/row:opacity-100 group-focus-within/row:opacity-100">
                        <RowActionsMenu
                          buttonsOnly
                          module={module}
                          record={record}
                          label={t("recordUi.list.recordActions")}
                          recordHref={rowHref(record)}
                        />
                      </div>
                    ) : null}
                  </td>
                  <td
                    data-part="leading"
                    className={`${halfLeading} ${bodyBox} sticky left-[calc(var(--size-list-leading-pair-width)/2)] z-10 group-hover/row:bg-surface-selected`}
                  >
                    <div className="flex justify-end pe-(--size-list-checkbox-inset) pt-(--size-list-checkbox-offset)">
                      <SelectionBox
                        label={selectionLabel(record, linkField, t)}
                        isSelected={selected.has(record.id)}
                        onChange={(checked) => changeRow(record.id, checked)}
                      />
                    </div>
                  </td>
                  {badgeColumn ? (
                    <td
                      data-part="badge"
                      className={`${badgeColumnClass} ${bodyBox} sticky left-(--size-list-leading-pair-width) z-10 group-hover/row:bg-surface-selected`}
                    >
                      <div className="relative flex items-start">
                        <SummaryRibbon
                          summary={activitySummaries?.[record.id]}
                          format={format}
                          href={activityHref}
                        />
                        {laterInventory ? (
                          <Button
                            variant="ghost"
                            size="compact"
                            aria-label={t("recordUi.list.recordActivity")}
                            laterModule="P3"
                            className={
                              activitySummaries?.[record.id]
                                ? "absolute top-(--size-list-checkbox-offset) right-0 opacity-0 transition-none group-hover/row:opacity-100 group-focus-within/row:opacity-100"
                                : "mt-(--size-list-checkbox-offset) opacity-0 transition-none group-hover/row:opacity-100 group-focus-within/row:opacity-100"
                            }
                          >
                            <Icons.activity aria-hidden className="h-4 w-4" />
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  ) : null}
                  {columns.map((field) => (
                    <td
                      key={field.apiName}
                      data-part="column"
                      style={columnStyle(field.apiName)}
                      className={`${dataColumn} ${bodyBox} ${pinnedClass(field.apiName, "z-10")} group-hover/row:bg-surface-selected`}
                    >
                      <div className={`${cellLine} ${inset} ${wrapText ? "" : "overflow-hidden"}`}>
                        <div
                          data-part="value"
                          className={
                            wrapText
                              ? `min-h-(--size-list-line-height) min-w-0 whitespace-normal ${
                                  field.dataType === "email" ? "break-all" : "break-words"
                                }`
                              : "min-h-(--size-list-line-height) min-w-0 truncate"
                          }
                        >
                          <CellValue
                            laterModule={
                              laterInventory && field.dataType === "email" ? "M10" : undefined
                            }
                            field={field}
                            value={listPersonName(
                              module,
                              field.apiName,
                              masks.value(record, field.apiName) ??
                                record.fields[field.apiName] ??
                                null,
                              record.fields.Salutation,
                              salutations,
                            )}
                            href={field.apiName === openField ? rowHref(record) : undefined}
                            linkWebsite={linkWebsite}
                            ownerNames={ownerNames}
                            format={recordFormat(format, record.fields)}
                            numericDates={numericDates}
                            dateOnly={allDayField ? record.fields[allDayField] === true : false}
                            relatedToPictogram={relatedToPictogram && field.apiName === "What_Id"}
                          />
                        </div>
                        {field.apiName === openField && record.fields[LOCK_FIELD] === true ? (
                          <Icons.lock
                            role="img"
                            aria-label={t("recordUi.lock.icon")}
                            className="ms-1 mt-0.5 h-3.5 w-3.5 shrink-0 text-text-muted"
                          />
                        ) : null}
                        {field.apiName === openField && shared?.[record.id] ? (
                          <SharedMark
                            type={shared[record.id] ?? "private"}
                            className="ms-1 mt-0.5 h-3.5 w-3.5 shrink-0 text-text-muted"
                          />
                        ) : null}
                        {phoneCallModule &&
                        field.dataType === "phone" &&
                        record.fields[field.apiName] ? (
                          <PhoneCallButton
                            module={phoneCallModule}
                            record={record}
                            variant="icon"
                            iconClassName="size-(--size-list-phone-icon)"
                            className="ms-(--size-list-phone-icon-gap) mt-0.5 size-(--size-list-phone-icon) data-hovered:bg-transparent! data-pressed:bg-transparent! data-hovered:text-text"
                          />
                        ) : null}
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          )}
        </table>
      </section>
      {empty ? (
        emptyContent ? (
          <div
            data-part="empty"
            className="border-b border-b-row-separator bg-surface p-12 text-center"
          >
            {emptyContent}
          </div>
        ) : (
          <div
            data-part="empty"
            className="border-b border-b-row-separator bg-surface pt-(--size-list-empty-offset) pb-(--size-list-row-pad) text-center text-sm text-text-empty leading-(--size-list-line-height)"
          >
            {emptyMessage}
          </div>
        )
      ) : null}
      <div
        data-part="settings"
        className={[
          "absolute top-0 right-0 z-30 box-border flex items-center justify-center bg-surface",
          "h-(--size-list-header-height) w-(--size-list-settings-width)",
          "border-l border-l-panel-border",
          "border-b-(length:--size-list-header-border) border-b-panel-border",
        ].join(" ")}
      >
        {settings ?? null}
      </div>
      <RecordTableFooter {...footer} />
    </div>
  );
}

/** Kept invisible until the header is hovered or holds keyboard focus. */
const hoverReveal = [
  "opacity-0 pointer-events-none",
  "group-hover/column:opacity-100 group-hover/column:pointer-events-auto",
  "group-focus-within/column:opacity-100 group-focus-within/column:pointer-events-auto",
].join(" ");

/**
 * Column header options: the trigger sits at the header cell's trailing end, before its
 * divider, and is placed outside the label flow so the label keeps its truncation width.
 * It offers the order, Pin Column, Filter by and Hide Column.
 */
function ColumnOptionsMenu({
  field,
  label,
  isNameColumn,
  onSortChange,
  masks,
  pinned,
  onPin,
  onFilter,
  onHide,
  mayHide,
}: {
  pinned: boolean;
  onPin?: (field: string) => void;
  onFilter?: (field: string) => void;
  onHide?: (field: string) => void;
  mayHide: boolean;
  field: string;
  label: string;
  isNameColumn: boolean;
  onSortChange: ((sort: SortSpec) => void) | undefined;
  /** For a masked column whose values the reader may see. */
  masks: Pick<ReturnType<typeof useLiftedMasks>, "lift" | "cover" | "isLifted"> | undefined;
}) {
  const t = useUiTranslations();
  const [open, setOpen] = useState(false);
  const name = t("records.picker.columnOptions", { column: label });
  return (
    <MenuTrigger isOpen={open} onOpenChange={setOpen}>
      <Button
        aria-label={name}
        variant="icon"
        size="compact"
        data-part="column-options"
        className={[
          "absolute top-1/2 right-(--size-list-cell-inset) -translate-y-1/2",
          "h-(--size-menu-icon) w-(--size-menu-icon)",
          isNameColumn || open ? "" : hoverReveal,
        ].join(" ")}
      >
        <Icons.columnMenu
          aria-hidden="true"
          className="h-(--size-menu-icon) w-(--size-menu-icon)"
        />
      </Button>
      <Menu
        aria-label={name}
        width="columnOptions"
        appearance="measured"
        placement="bottom start"
        onAction={(key) => {
          if (key === "show") void masks?.lift(field);
          else if (key === "hide") masks?.cover(field);
          else if (key === "pin") onPin?.(field);
          else if (key === "filter") onFilter?.(field);
          else if (key === "hide-column") onHide?.(field);
          else onSortChange?.({ field, order: key === "desc" ? "desc" : "asc" });
        }}
      >
        {onSortChange ? (
          <MenuItem id="asc" appearance="measured" textValue={t("recordUi.list.asc")}>
            <Icons.columnSortAsc
              aria-hidden="true"
              className="shrink-0 text-menu-icon h-(--size-menu-icon) w-(--size-menu-icon)"
            />
            {t("recordUi.list.asc")}
          </MenuItem>
        ) : null}
        {onSortChange ? (
          <MenuItem id="desc" appearance="measured" textValue={t("recordUi.list.desc")}>
            <Icons.columnSortDesc
              aria-hidden="true"
              className="shrink-0 text-menu-icon h-(--size-menu-icon) w-(--size-menu-icon)"
            />
            {t("recordUi.list.desc")}
          </MenuItem>
        ) : null}
        {onPin ? (
          <MenuItem id="pin" appearance="measured">
            <ColumnMenuIcon of={Icons.pin} />
            {t(pinned ? "recordUi.list.unpinColumn" : "recordUi.list.pinColumn")}
          </MenuItem>
        ) : null}
        {onFilter ? (
          <MenuItem id="filter" appearance="measured">
            <ColumnMenuIcon of={Icons.filterToggle} />
            {t("recordUi.list.filterBy")}
          </MenuItem>
        ) : null}
        {onHide ? (
          <MenuItem id="hide-column" appearance="measured" isDisabled={!mayHide}>
            <ColumnMenuIcon of={Icons.eyeOff} />
            {t("recordUi.list.hideColumn")}
          </MenuItem>
        ) : null}
        {masks ? <MaskMenuItem shown={masks.isLifted(field)} /> : null}
      </Menu>
    </MenuTrigger>
  );
}

function ColumnMenuIcon({ of: Glyph }: { of: ComponentType<SVGProps<SVGSVGElement>> }) {
  return (
    <Glyph
      aria-hidden="true"
      className="shrink-0 text-menu-icon h-(--size-menu-icon) w-(--size-menu-icon)"
    />
  );
}

function MaskMenuItem({ shown }: { shown: boolean }) {
  const t = useUiTranslations();
  const text = t(`recordUi.masking.${shown ? "hideColumn" : "showColumn"}`);
  const Eye = shown ? Icons.eyeOff : Icons.eye;
  return (
    <MenuItem id={shown ? "hide" : "show"} appearance="measured" textValue={text}>
      <Eye
        aria-hidden="true"
        className="shrink-0 text-menu-icon h-(--size-menu-icon) w-(--size-menu-icon)"
      />
      {text}
    </MenuItem>
  );
}

function selectionLabel(
  record: RecordData,
  linkField: string,
  t: ReturnType<typeof useUiTranslations>,
): string {
  const value = record.fields[linkField];
  const text = typeof value === "string" && value !== "" ? value : record.id;
  return t("records.list.selectRow", { text });
}

function SelectionBox({
  label,
  isSelected,
  isIndeterminate = false,
  onChange,
}: {
  label: string;
  isSelected: boolean;
  /** Some rows are ticked, not all. */
  isIndeterminate?: boolean;
  onChange: (isSelected: boolean) => void;
}) {
  return (
    <div data-part="checkbox" className="w-fit">
      <Checkbox
        hideLabel
        label={label}
        isSelected={isSelected}
        isIndeterminate={isIndeterminate}
        onChange={onChange}
      />
    </div>
  );
}

function SummaryRibbon({
  summary,
  format,
  href,
}: {
  summary: ActivitySummary | undefined;
  format: FormatOptions;
  href: RecordTableProps["activityHref"];
}) {
  const renderedAt = usePageRenderTime();
  if (!summary) return null;
  return (
    <div className="py-(--size-list-row-pad) pe-2">
      <ActivityRibbon
        kind={summary.kind}
        due={activityDue(summary, format, new Date(renderedAt ?? Date.now()))}
        href={href?.(summary)}
        dateText={formatActivityRibbonDate(summary.date, format)}
      />
    </div>
  );
}
