"use client";

import type { FormatOptions } from "@crm/core/format";
import type {
  Criteria,
  FieldDefinition,
  FieldValue,
  ListView,
  ModuleApiName,
  ModuleMetadata,
  ModuleRecordReference,
  RecordData,
  RecordService,
  SortSpec,
} from "@crm/core/records";
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { BooleanValue } from "@/components/records/boolean-value";
import { effectiveFilterGroups } from "@/components/records/list/effective-fields";
import { FilterPanel } from "@/components/records/list/filter-panel";
import { ManageColumnsDialog } from "@/components/records/search/manage-columns-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { RecordChoice } from "@/components/ui/record-choice";
import { TableRadio, TableRadioGroup } from "@/components/ui/table-radio";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModulePermission } from "@/lib/access";
import { readDefaultView } from "@/lib/api/client/default-view";
import {
  type ClientRecordService,
  useOptionalClientRecordService,
} from "@/lib/api/client/provider";
import { useFormat } from "@/lib/format-context";
import { panelFiltersToCriteria } from "@/lib/records/filter-criteria";
import type { AppliedFilter } from "@/lib/records/filter-operators";
import { homeCurrencyCode, recordFormat } from "@/lib/records/record-format";
import { valueText } from "@/lib/records/value-text";
import { moduleEntry } from "@/modules/directory";
import { pickerFilters } from "@/modules/picker-filters";
import { canQuickCreate, QuickCreateDialog } from "./quick-create-dialog";
import "./select-record-dialog.css";

interface CommonSelectRecordDialogProps {
  module: ModuleApiName;
  /** Modules the user can switch between inside the picker (shown only when more than one). */
  modules?: readonly ModuleApiName[];
  title?: string;
  /** Name column for modules whose screens are not registered yet. */
  nameField?: string;
  searchLabel?: string;
  searchPlaceholder?: string;
  cancelLabel?: string;
  doneLabel?: string;
  selectedId?: string;
  /**
   * `observed` draws the picker as captured in the reference Parent Account lookup
   * (`accounts-form.md` › Parent Account lookup): header close cross, `New <record>` action,
   * table/column/filter header marks, record links and chevron pagination, with no footer
   * actions. `interim` (default) keeps the shared picker shape from MEP-318.
   */
  chrome?: "interim" | "observed";
  /** Text already typed in the field that opened the picker. */
  initialSearch?: string;
  /** Owner id to display name, so `ownerlookup` columns such as Account Owner show a name. */
  ownerNames?: Readonly<Record<string, string>>;
  beforeSearch?: ReactNode;
  /** Records the picker offers at all; the search and the user's own filters narrow it further. */
  baseFilters?: Criteria;
  /** Records that are linked already and so are not offered. */
  excludedIds?: readonly string[];
  /** Offers `New <record>` when the user may create one (default). */
  allowCreate?: boolean;
  isSubmitting?: boolean;
  onCancel: () => void;
  recordService?: RecordService | ClientRecordService;
}

export type SelectRecordDialogProps = CommonSelectRecordDialogProps &
  (
    | {
        selection?: "single";
        selectedIds?: never;
        onDone: (reference: ModuleRecordReference) => void;
      }
    | {
        selection: "multiple";
        selectedIds?: readonly string[];
        onDone: (references: ModuleRecordReference[]) => void;
      }
  );

interface ColumnInfo {
  key: string;
  label: string;
  field?: FieldDefinition;
}

const NO_RECORDS: readonly RecordData[] = [];

function formatCellText(value: FieldValue | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    return "name" in value && typeof value.name === "string"
      ? value.name
      : "id" in value && typeof value.id === "string"
        ? value.id
        : "";
  }
  return String(value);
}

/** Owners show the member's name; numbers and dates follow the organization's format. */
function cellText(
  value: FieldValue | undefined,
  field: FieldDefinition | undefined,
  ownerNames: Readonly<Record<string, string>> | undefined,
  format: FormatOptions,
): string {
  const text = formatCellText(value);
  if (!text || !field) return text;
  if (field.dataType === "ownerlookup") return ownerNames?.[text] ?? text;
  if (!["integer", "double", "currency", "date", "datetime"].includes(field.dataType)) return text;
  return valueText(field, value ?? null, {}, format) ?? "";
}

export function SelectRecordDialog(props: SelectRecordDialogProps) {
  const {
    module: initialModule,
    modules,
    title,
    nameField,
    searchLabel,
    searchPlaceholder,
    cancelLabel,
    doneLabel,
    selectedId,
    chrome = "interim",
    initialSearch = "",
    ownerNames,
    beforeSearch,
    baseFilters,
    excludedIds,
    allowCreate = true,
    isSubmitting = false,
    onCancel,
    recordService,
  } = props;
  const multiple = props.selection === "multiple";
  const observed = chrome === "observed" && !multiple;
  const [selected, setSelected] = useState<Map<string, ModuleRecordReference>>(
    () =>
      new Map((props.selectedIds ?? []).map((id) => [id, { module: initialModule, id, name: id }])),
  );
  const titleId = useId();
  const clientService = useOptionalClientRecordService();
  const format = useFormat();
  const searchRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const applied = useRef(false);
  const service = recordService ?? clientService;

  const [module, setModule] = useState<ModuleApiName>(initialModule);
  const mayCreate = useModulePermission(module, "create");
  const [creating, setCreating] = useState(false);
  const [reload, setReload] = useState(0);
  const [setupRetry, setSetupRetry] = useState(0);
  const [draftId, setDraftId] = useState<string>(selectedId ?? "");
  const [search, setSearch] = useState<string>(initialSearch.trim());
  const [page, setPage] = useState<number>(1);
  const t = useUiTranslations();
  /** What the user set on the table itself; all of it ends with the dialog. */
  const [columnNames, setColumnNames] = useState<readonly string[] | null>(null);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [sort, setSort] = useState<SortSpec | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterSelection, setFilterSelection] = useState<string[]>([]);
  const [filters, setFilters] = useState<AppliedFilter[]>([]);
  const [criteria, setCriteria] = useState<Criteria | undefined>(undefined);
  // By content, so a caller may pass a fresh object on every render.
  const baseKey = baseFilters ? JSON.stringify(baseFilters) : "";
  const effectiveCriteria = useMemo<Criteria | undefined>(() => {
    const base = baseKey ? (JSON.parse(baseKey) as Criteria) : undefined;
    return base && criteria
      ? { groupOperator: "and", group: [base, criteria] }
      : (base ?? criteria);
  }, [baseKey, criteria]);
  const excludedKey = excludedIds?.join() ?? "";
  const setupRequest = useMemo(
    () => ({ module, service, setupRetry }),
    [module, service, setupRetry],
  );
  const [setup, setSetup] = useState<{
    request: typeof setupRequest;
    data: { metadata: ModuleMetadata; view: ListView } | null;
  } | null>(null);
  const currentSetup = setup?.request === setupRequest ? setup : null;
  const metadata = currentSetup?.data?.metadata ?? null;
  const defaultView = currentSetup?.data?.view ?? null;
  const setupFailed = !service || (currentSetup !== null && currentSetup.data === null);
  const searchText = search.trim() || undefined;
  const listRequest = useMemo(
    () => ({
      setupRequest,
      defaultView,
      searchText,
      page,
      reload,
      effectiveCriteria,
      sort,
      excludedKey,
    }),
    [setupRequest, defaultView, searchText, page, reload, effectiveCriteria, sort, excludedKey],
  );
  const [answer, setAnswer] = useState<{
    request: typeof listRequest;
    data: { records: readonly RecordData[]; moreRecords: boolean; totalCount: number } | null;
    error?: string;
  } | null>(null);
  const currentAnswer = answer?.request === listRequest ? answer : null;
  const lastPage = answer?.request.setupRequest === setupRequest ? answer.data : null;
  const records = lastPage?.records ?? NO_RECORDS;
  const loading = !setupFailed && !currentAnswer;
  const moreRecords = currentAnswer?.data?.moreRecords ?? false;
  const totalCount = lastPage?.totalCount ?? null;
  const listFailed = currentAnswer !== null && currentAnswer.data === null;
  const loadError =
    setupFailed || listFailed ? (currentAnswer?.error ?? t("records.picker.loadFailed")) : null;
  const resetTable = () => {
    setColumnNames(null);
    setSort(null);
    setFilterOpen(false);
    setFilterSelection([]);
    setFilters([]);
    setCriteria(undefined);
  };

  const entry = moduleEntry(module);
  const listFilters = pickerFilters(module);
  const adapter = useMetadataDisplayAdapter();
  const singularLabel = adapter.getModuleSingular(
    module,
    entry?.singularLabel ?? metadata?.singularLabel ?? module,
  );
  const pluralLabel = adapter.getModulePlural(
    module,
    entry?.pluralLabel ?? metadata?.pluralLabel ?? module,
  );
  const dialogTitle = title ?? t("recordUi.picker.choose", { module: singularLabel });

  // 1. Load module metadata and views
  useEffect(() => {
    const { module, service } = setupRequest;
    if (!service) return;
    let active = true;

    const init = async () => {
      try {
        const [modMeta, defView] = await Promise.all([
          service.getModule(module),
          readDefaultView(service, module),
        ]);
        if (!active) return;
        setSetup({
          request: setupRequest,
          data: defView ? { metadata: modMeta, view: defView } : null,
        });
      } catch {
        if (active) setSetup({ request: setupRequest, data: null });
      }
    };

    void init();
    return () => {
      active = false;
    };
  }, [setupRequest]);

  // 2. Load records whenever viewId, search, or page changes
  useEffect(() => {
    const { setupRequest, defaultView, searchText, page, effectiveCriteria, sort, excludedKey } =
      listRequest;
    const { module, service } = setupRequest;
    if (!service || !defaultView) return;
    let active = true;

    const loadData = async () => {
      try {
        const [listRes, countRes] = await Promise.all([
          service.list(module, {
            viewId: defaultView.id,
            page,
            perPage: 10,
            search: searchText,
            ...(effectiveCriteria ? { filters: effectiveCriteria } : {}),
            ...(sort ? { sort } : {}),
          }),
          service.count(module, {
            viewId: defaultView.id,
            search: searchText,
            ...(effectiveCriteria ? { filters: effectiveCriteria } : {}),
          }),
        ]);
        if (!active) return;
        const excluded = new Set(excludedKey.split(","));
        const offered = listRes.records.filter((record) => !excluded.has(record.id));
        // A page of linked records only has nothing to choose from.
        if (!offered.length && listRes.records.length && listRes.moreRecords) {
          setPage(page + 1);
          return;
        }
        setAnswer({
          request: listRequest,
          data: { records: offered, moreRecords: listRes.moreRecords, totalCount: countRes },
        });
      } catch (failure) {
        if (!active) return;
        setAnswer({
          request: listRequest,
          data: null,
          ...(failure instanceof Error ? { error: failure.message } : {}),
        });
      }
    };

    void loadData();
    return () => {
      active = false;
    };
  }, [listRequest]);

  // Determine columns
  const linkField =
    nameField ??
    entry?.list.linkField ??
    (metadata?.fields.some((f) => f.apiName === "Full_Name") ? "Full_Name" : "Name");
  useEffect(() => {
    if (!multiple) return;
    setSelected((previous) => {
      let next = previous;
      for (const record of records) {
        const reference = previous.get(record.id);
        if (!reference) continue;
        const name = formatCellText(record.fields[linkField]) || record.id;
        if (reference.name === name) continue;
        if (next === previous) next = new Map(previous);
        next.set(record.id, { module, id: record.id, name });
      }
      return next;
    });
  }, [multiple, records, linkField, module]);

  const fieldMap = new Map<string, FieldDefinition>(
    metadata?.fields.map((f) => [f.apiName, f]) ?? [],
  );

  const labelOf = (name: string) => {
    const field = fieldMap.get(name);
    return field && adapter.getFieldLabel(module, field);
  };
  const nameColLabel =
    labelOf(linkField) ??
    listFilters?.linkFieldLabel ??
    t("recordUi.picker.nameColumn", { module: singularLabel });

  const defaultColumnNames = (defaultView?.columns ?? [])
    .filter((colName) => colName !== linkField && colName !== "id")
    .slice(0, 3);
  const otherCols: ColumnInfo[] = (columnNames ?? defaultColumnNames).map((colName) => ({
    key: colName,
    label: labelOf(colName) ?? colName,
    field: fieldMap.get(colName),
  }));

  const filterGroups =
    observed && filterOpen && metadata && listFilters
      ? effectiveFilterGroups(
          listFilters
            .buildFilterGroups({
              fields: metadata.fields,
              users: Object.entries(ownerNames ?? {}).map(([userId, name]) => ({ userId, name })),
              linkField,
              currencyCode: homeCurrencyCode(format),
            })
            .filter((group) => group.id === "fields"),
          metadata.fields,
          linkField,
          nameColLabel,
          // The tag list belongs to a list page, and a row without an editor cannot filter.
        ).map((group) => ({
          ...group,
          items: group.items.filter((item) => item.editor && !item.editor.tagModule),
        }))
      : null;
  const canFilter = observed && listFilters !== undefined && metadata !== null;
  const columnMenu = (name: string, label: string) => (
    <MenuTrigger>
      <Button
        aria-label={t("records.picker.columnOptions", { column: label })}
        variant="icon"
        size="compact"
      >
        <Icons.sort
          aria-hidden
          className={`h-(--size-menu-icon) w-(--size-menu-icon)${
            sort?.field === name ? " text-primary" : ""
          }`}
        />
      </Button>
      <Menu
        onAction={(key) => {
          setSort(
            sort?.field === name && sort.order === key
              ? null
              : { field: name, order: key === "desc" ? "desc" : "asc" },
          );
          setPage(1);
        }}
        selectionMode="single"
        selectedKeys={sort?.field === name ? [sort.order] : []}
      >
        <MenuItem id="asc">{t("records.picker.ascending")}</MenuItem>
        <MenuItem id="desc">{t("records.picker.descending")}</MenuItem>
      </Menu>
    </MenuTrigger>
  );

  /** The observed picker names its search field after the record column and shows no summary. */
  const effectiveSearchLabel = observed
    ? (searchLabel ?? t("recordUi.picker.searchBy", { column: nameColLabel }))
    : (searchLabel ?? t("records.chrome.search"));
  const effectiveSearchPlaceholder = observed
    ? effectiveSearchLabel
    : (searchPlaceholder ?? t("records.links.search", { title: pluralLabel }));
  const newRecordLabel = t("recordUi.picker.newRecord", { module: singularLabel });
  const canCreate =
    allowCreate &&
    mayCreate &&
    clientService !== null &&
    metadata !== null &&
    canQuickCreate(metadata);
  const created = (record: RecordData) => {
    const reference = {
      module,
      id: record.id,
      name: formatCellText(record.fields[linkField]) || record.id,
    };
    setCreating(false);
    if (props.selection !== "multiple") {
      props.onDone(reference);
      return;
    }
    setSelected((previous) => new Map(previous).set(record.id, reference));
    // Reload from the first page, where the new record can be seen.
    setSearch("");
    setPage(1);
    setReload((count) => count + 1);
  };

  const summaryRecord =
    records.find((r) => r.id === draftId) ?? records.find((r) => r.id === selectedId);
  const summaryName = summaryRecord
    ? formatCellText(summaryRecord.fields[linkField]) || summaryRecord.id
    : "";

  const selectionChanged = draftId !== "" && draftId !== selectedId;
  // The empty message takes the height of one row.
  const rowCount = records.length;
  const panelStyle = {
    "--select-user-row-count": String(Math.max(1, rowCount)),
  } as CSSProperties;

  const referenceFor = (id: string): ModuleRecordReference => {
    const selected = records.find((r) => r.id === id);
    const resolvedName = selected ? formatCellText(selected.fields[linkField]) || id : id;
    return { module, id, name: resolvedName };
  };

  const handleDone = () => {
    if (isSubmitting) return;
    if (props.selection === "multiple") {
      props.onDone(Array.from(selected.values()));
    } else if (draftId) props.onDone(referenceFor(draftId));
  };

  /** One click reaches the row twice (radio label and input); only the first one applies. */
  const apply = (id: string) => {
    if (props.selection === "multiple" || applied.current) return;
    applied.current = true;
    props.onDone(referenceFor(id));
  };

  /** The observed picker paints no footer action, so choosing a row applies and closes. */
  const choose = (id: string) => {
    if (loading || isSubmitting || !currentAnswer?.data?.records.some((record) => record.id === id))
      return;
    if (multiple) {
      setSelected((previous) => {
        const next = new Map(previous);
        if (next.has(id)) next.delete(id);
        else next.set(id, referenceFor(id));
        return next;
      });
      return;
    }
    setDraftId(id);
    if (observed) apply(id);
  };

  /** Down leaves the search for the rows; Enter takes the only hit. */
  const onSearchKeyDown = (event: KeyboardEvent) => {
    if (loading || !(event.target instanceof HTMLInputElement)) return;
    if (event.key === "ArrowDown" && records.length) {
      event.preventDefault();
      const inputs = panelRef.current?.querySelectorAll<HTMLInputElement>("tbody input");
      const first = inputs?.[0];
      first?.focus();
      if (!multiple && first && records[0] && !records.some((record) => record.id === draftId))
        setDraftId(records[0].id);
    } else if (event.key === "Enter" && records.length === 1 && records[0]) {
      event.preventDefault();
      choose(records[0].id);
    }
  };

  /** The radio keeps its clicks from the row, also when it is already the marked one. */
  const onRadioClick = (event: MouseEvent) => {
    if (!observed || !(event.target instanceof Element)) return;
    const input = event.target.closest(".select-user-td-radio")?.querySelector("input");
    if (input) choose(input.value);
  };

  /** Arrows only move between the rows of the observed picker; Enter or Space applies one. */
  const onRowsKeyDown = (event: KeyboardEvent) => {
    if (!observed || (event.key !== "Enter" && event.key !== " ")) return;
    if (!(event.target instanceof HTMLInputElement) || event.target.type !== "radio") return;
    event.preventDefault();
    event.stopPropagation();
    choose(event.target.value);
  };

  const table = (
    <table className="select-user-table">
      <colgroup>
        <col className="select-user-col-radio" />
        <col className="select-record-col-name" />
        {otherCols.map((col) => (
          <col key={col.key} />
        ))}
        {observed ? <col className="select-record-col-filter" /> : null}
      </colgroup>
      <thead>
        <tr className="select-user-header-band">
          <th scope="col" className="select-user-th-radio">
            {multiple ? (
              <Checkbox
                label={t("recordUi.picker.selectAllOnPage")}
                hideLabel
                isDisabled={loading || isSubmitting || records.length === 0}
                isSelected={records.length > 0 && records.every((r) => selected.has(r.id))}
                isIndeterminate={
                  records.some((r) => selected.has(r.id)) &&
                  !records.every((r) => selected.has(r.id))
                }
                onChange={(checked) =>
                  setSelected((previous) => {
                    const next = new Map(previous);
                    for (const record of records) {
                      if (checked) next.set(record.id, referenceFor(record.id));
                      else next.delete(record.id);
                    }
                    return next;
                  })
                }
              />
            ) : observed ? (
              <Button
                aria-label={t("records.picker.columns")}
                variant="icon"
                size="compact"
                className="select-record-table-icon"
                isDisabled={!metadata}
                onPress={() => setColumnsOpen(true)}
              >
                <Icons.tableChevronDown
                  aria-hidden
                  className="h-(--size-menu-icon) w-(--size-menu-icon)"
                />
              </Button>
            ) : (
              <span className="sr-only">{t("records.utilities.select")}</span>
            )}
          </th>
          <th scope="col" className="select-user-th-name">
            {observed ? (
              <span className="select-record-th-label">
                <span>{nameColLabel}</span>
                {columnMenu(linkField, nameColLabel)}
              </span>
            ) : (
              nameColLabel
            )}
          </th>
          {otherCols.map((col) => (
            <th key={col.key} scope="col">
              {observed ? (
                <span className="select-record-th-label">
                  <span>{col.label}</span>
                  {columnMenu(col.key, col.label)}
                </span>
              ) : (
                col.label
              )}
            </th>
          ))}
          {observed ? (
            <th scope="col" className="select-record-th-filter">
              {canFilter ? (
                <Button
                  aria-label={t("records.picker.filter")}
                  aria-pressed={filterOpen}
                  variant="icon"
                  size="compact"
                  className="select-record-filter-icon"
                  onPress={() => setFilterOpen(!filterOpen)}
                >
                  <Icons.filter
                    aria-hidden
                    className={`h-(--size-menu-icon) w-(--size-menu-icon)${
                      criteria ? " text-primary" : ""
                    }`}
                  />
                </Button>
              ) : null}
            </th>
          ) : null}
        </tr>
        <tr className="select-user-header-rule" aria-hidden>
          <td colSpan={otherCols.length + (observed ? 3 : 2)} />
        </tr>
      </thead>
      <tbody>
        {rowCount === 0 && (
          <tr>
            <td
              colSpan={otherCols.length + (observed ? 3 : 2)}
              className="px-6 py-4 text-center text-text-muted"
            >
              {loading ? (
                <span role="status">{t("records.chrome.loadingMore")}</span>
              ) : loadError !== null ? (
                <>
                  <span role="alert">{loadError}</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="ml-2"
                    onPress={() => {
                      searchRef.current?.querySelector("input")?.focus();
                      if (setupFailed) setSetupRetry((attempt) => attempt + 1);
                      else setReload((attempt) => attempt + 1);
                    }}
                  >
                    {t("common.actions.retry")}
                  </Button>
                </>
              ) : (
                t("records.lookup.noResults")
              )}
            </td>
          </tr>
        )}
        {records.flatMap((record, index) => {
          const recordDisplayName = formatCellText(record.fields[linkField]) || record.id;
          const dataRow = (
            <tr
              key={record.id}
              aria-disabled={loading || undefined}
              className={loading ? undefined : "cursor-pointer"}
              onClick={(event) => {
                if (
                  multiple &&
                  event.target instanceof Element &&
                  event.target.closest(".select-user-td-radio")
                )
                  return;
                choose(record.id);
              }}
            >
              <td className="select-user-td-radio">
                {multiple ? (
                  <Checkbox
                    label={recordDisplayName}
                    hideLabel
                    isSelected={selected.has(record.id)}
                    isDisabled={loading || isSubmitting}
                    onChange={() => choose(record.id)}
                  />
                ) : (
                  <TableRadio value={record.id} aria-label={recordDisplayName} />
                )}
              </td>
              <td className="select-user-td-name">
                {observed ? (
                  <span className="text-primary">{recordDisplayName}</span>
                ) : (
                  recordDisplayName
                )}
              </td>
              {otherCols.map((col) => (
                <td key={col.key}>
                  {col.field?.dataType === "boolean" ? (
                    <BooleanValue label={col.label} value={record.fields[col.key] ?? null} />
                  ) : (
                    cellText(
                      record.fields[col.key],
                      col.field,
                      ownerNames,
                      recordFormat(format, record.fields),
                    )
                  )}
                  {observed && col.field?.dataType === "phone" && record.fields[col.key] ? (
                    <Button
                      aria-label={t("recordUi.common.phone")}
                      variant="icon"
                      size="compact"
                      laterModule="M5"
                      className="select-record-phone-action"
                    >
                      <Icons.phone
                        aria-hidden
                        className="h-(--size-menu-icon) w-(--size-menu-icon)"
                      />
                    </Button>
                  ) : null}
                </td>
              ))}
            </tr>
          );
          if (index === records.length - 1) return [dataRow];
          return [
            dataRow,
            <tr key={`${record.id}-divider`} className="select-user-row-divider" aria-hidden>
              <td colSpan={otherCols.length + (observed ? 3 : 2)} />
            </tr>,
          ];
        })}
      </tbody>
    </table>
  );

  if (creating && metadata)
    return (
      <QuickCreateDialog
        module={module}
        metadata={metadata}
        nameField={linkField}
        initialName={search}
        onCreated={created}
        onCancel={() => setCreating(false)}
      />
    );

  return (
    <TopAlignedModal
      isOpen
      isDismissable={false}
      aria-labelledby={titleId}
      panelClassName={`select-user-modal-panel select-record-modal-panel${
        observed
          ? " select-record-modal-panel--observed"
          : beforeSearch
            ? " select-record-modal-panel--with-options"
            : ""
      }`}
      panelStyle={panelStyle}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <h2 id={titleId} className="select-user-title">
        {dialogTitle}
      </h2>
      {observed ? (
        <Button
          aria-label={t("common.actions.close")}
          variant="icon"
          size="compact"
          className="select-record-close"
          onPress={onCancel}
        >
          <Icons.close aria-hidden className="h-(--size-menu-icon) w-(--size-menu-icon)" />
        </Button>
      ) : null}

      {modules && modules.length > 1 ? (
        <div className="select-record-module-choice">
          <RecordChoice
            label={t("records.utilities.module")}
            hideLabel
            value={module}
            onChange={(next) => {
              setModule(next ?? initialModule);
              setDraftId("");
              setSelected(new Map());
              setPage(1);
              resetTable();
            }}
            options={modules.map((m) => ({
              value: m,
              label: adapter.getModulePlural(m, moduleEntry(m)?.pluralLabel ?? m),
            }))}
          />
        </div>
      ) : null}

      {beforeSearch}
      <div className="select-user-search-row">
        <div
          ref={searchRef}
          className="select-user-search-field"
          onKeyDownCapture={onSearchKeyDown}
        >
          <TextField
            variant="filter-search"
            size="fill"
            filterSearchWrapperClassName="select-user-search-input-wrap"
            label={effectiveSearchLabel}
            placeholder={effectiveSearchPlaceholder}
            value={search}
            onChange={(val) => {
              setSearch(val);
              setPage(1);
            }}
            autoFocus
          />
        </div>
        {observed ? null : (
          <div className="select-user-summary" aria-live="polite">
            {multiple ? (
              <span>{t("records.participants.selected", { count: selected.size })}</span>
            ) : (
              <>
                <span className="select-user-summary-label">
                  {t("recordUi.picker.selectedRecord", { module: singularLabel })}
                </span>
                <div className="select-record-summary-icon" aria-hidden>
                  <Icons.recordLookup module={module} className="h-4 w-4" />
                </div>
                <span className="select-user-summary-name">{summaryName}</span>
              </>
            )}
          </div>
        )}
        {canCreate ? (
          <Button
            variant="secondary"
            size="md"
            className="select-record-new"
            isDisabled={isSubmitting}
            onPress={() => setCreating(true)}
          >
            <Icons.plus aria-hidden className="h-(--size-menu-icon) w-(--size-menu-icon)" />
            {newRecordLabel}
          </Button>
        ) : null}
      </div>

      <div
        className={`select-user-table-wrap select-record-table-wrap${
          filterGroups ? " select-record-table-wrap--filter" : ""
        }`}
      >
        {filterGroups ? (
          <FilterPanel
            title={t("records.filter.filterBy", { plural: pluralLabel })}
            searchLabel={t("records.filter.searchChoices")}
            searchPlaceholder={t("common.actions.search")}
            groups={filterGroups}
            selectedIds={filterSelection}
            onSelectionChange={(next) => {
              setFilterSelection(next);
              // Clearing the last choice shows everything again, as on the list page.
              if (next.length === 0 && criteria) {
                setFilters([]);
                setCriteria(undefined);
                setPage(1);
              }
            }}
            initialFilters={filters}
            userOptions={Object.entries(ownerNames ?? {}).map(([id, label]) => ({ id, label }))}
            timeZone={format.timeZone}
            onApply={(applied) => {
              setFilters(applied);
              setCriteria(
                panelFiltersToCriteria(
                  applied.map(({ itemId, operatorId, value, daysUnit }) => ({
                    field: itemId,
                    operatorId,
                    value,
                    daysUnit,
                  })),
                ),
              );
              setPage(1);
            }}
            onClear={() => {
              setFilterSelection([]);
              setFilters([]);
              setCriteria(undefined);
              setPage(1);
            }}
          />
        ) : null}
        <div
          ref={panelRef}
          className="select-user-table-frame"
          onKeyDownCapture={onRowsKeyDown}
          onClickCapture={onRadioClick}
        >
          {multiple ? (
            <div className="select-user-table-group">{table}</div>
          ) : (
            <TableRadioGroup
              aria-label={dialogTitle}
              value={draftId}
              isDisabled={loading || isSubmitting}
              onChange={setDraftId}
              className="select-user-table-group"
            >
              {table}
            </TableRadioGroup>
          )}
        </div>
      </div>

      {columnsOpen && metadata ? (
        <ManageColumnsDialog
          isOpen
          onClose={() => setColumnsOpen(false)}
          moduleLabel={pluralLabel}
          allFields={metadata.fields
            .filter((field) => field.views.view && field.apiName !== linkField)
            .map((field) => adapter.adaptField(module, field))}
          selectedColumns={otherCols.map((column) => column.key)}
          onSave={setColumnNames}
        />
      ) : null}

      <div className="select-record-pagination">
        {observed ? (
          <div className="select-record-pagination-icons">
            <Button
              aria-label={t("records.list.previous")}
              variant="icon"
              size="compact"
              isDisabled={page <= 1}
              onPress={() => setPage((p) => Math.max(1, p - 1))}
            >
              <Icons.chevronLeft
                aria-hidden
                className="h-(--size-menu-icon) w-(--size-menu-icon)"
              />
            </Button>
            <Button
              aria-label={t("records.list.next")}
              variant="icon"
              size="compact"
              isDisabled={!moreRecords}
              onPress={() => setPage((p) => p + 1)}
            >
              <Icons.chevronRight
                aria-hidden
                className="h-(--size-menu-icon) w-(--size-menu-icon)"
              />
            </Button>
          </div>
        ) : (
          <>
            <span>
              {totalCount !== null
                ? t("recordUi.picker.totalRecords", { count: totalCount })
                : t("records.utilities.binPage", { page })}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                isDisabled={page <= 1}
                onPress={() => setPage((p) => Math.max(1, p - 1))}
              >
                {t("records.list.previous")}
              </Button>
              <span className="text-sm">{t("records.utilities.binPage", { page })}</span>
              <Button
                variant="secondary"
                size="sm"
                isDisabled={!moreRecords}
                onPress={() => setPage((p) => p + 1)}
              >
                {t("records.list.next")}
              </Button>
            </div>
          </>
        )}
      </div>

      {observed ? null : (
        <div className="select-user-footer">
          <Button
            variant="secondary"
            size="selectUserFooter"
            className="select-user-footer-action select-user-footer-action--cancel"
            isDisabled={isSubmitting}
            onPress={onCancel}
          >
            {cancelLabel ?? t("common.actions.cancel")}
          </Button>
          <Button
            size="selectUserFooter"
            className="select-user-footer-action select-user-footer-action--done"
            isDisabled={
              isSubmitting || (multiple ? selected.size === 0 : !draftId || !selectionChanged)
            }
            onPress={handleDone}
          >
            {doneLabel ?? t("records.lineItems.done")}
          </Button>
        </div>
      )}
    </TopAlignedModal>
  );
}
