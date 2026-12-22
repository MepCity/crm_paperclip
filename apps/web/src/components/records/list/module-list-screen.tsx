"use client";

import { NotFoundError, ValidationError } from "@crm/core/errors";
import type { FormatOptions } from "@crm/core/format";
import type {
  ActivityFilterValue,
  CampaignFilterValue,
  Criteria,
  FieldDefinition,
  ListQuery,
  ListResult,
  ModuleApiName,
  ModuleMetadata,
  RecordData,
  RelatedModuleFilter,
  SortSpec,
  SystemFiltersValue,
} from "@crm/core/records";
import { IMPORT_MODULES, TRANSFER_MODULES } from "@crm/core/transfer/types";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { RecordBoard, type RecordBoardProps } from "@/components/records/board/record-board";
import { DeduplicateJob } from "@/components/records/deduplicate/dedup-job";
import { writePrintListQuery } from "@/components/records/print/print-list-handoff";
import { supportsListPrint } from "@/components/records/print/print-modules";
import { WaitingSubmissionsNotice } from "@/components/records/submissions/waiting-submissions-notice";
import { isWebformUsageSupported } from "@/components/records/webforms/webform-modules";
import { NotFoundMessage } from "@/components/shell/not-found-message";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { ModuleKey } from "@/components/ui/later-module";
import { Link } from "@/components/ui/link";
import type { MenuAction } from "@/components/ui/menu";
import { english, type MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { builtInViewLabel } from "@/i18n/record-labels";
import { moduleListPrintPath } from "@/lib/crm-paths";
import {
  combineCriteriaAnd,
  firstLetterCriteria,
  panelFiltersToCriteria,
} from "@/lib/records/filter-criteria";
import type { AppliedFilter } from "@/lib/records/filter-operators";
import { EnrollCadenceDialog } from "@/modules/cadences/enroll-cadence-dialog";
import { AddToCampaignsDialog } from "../campaigns/add-to-campaigns-dialog";
import { ManageColumnsDialog } from "../search/manage-columns-dialog";
import { ExportLauncher } from "../transfer/export-launcher";
import { ChangeOwnerDialog } from "./change-owner-dialog";
import { effectiveColumns, effectiveFilterGroups } from "./effective-fields";
import type { FilterGroup } from "./filter-panel";
import { FilterPanel } from "./filter-panel";
import { ListToolbar } from "./list-toolbar";
import { MassUpdateDialog } from "./mass-update-dialog";
import { massUpdateFieldsInLayoutOrder } from "./mass-update-fields";
import { useCustomViewModal } from "./module-list-custom-view";
import { ModuleListEmptyState } from "./module-list-empty-state";
import type { RelatedModuleDraft } from "./related-module-filter-editor";
import { SelectionBar } from "./selection-bar";
import { SelectionTagsDialog } from "./selection-tags-dialog";
import type { SystemFilterDraft } from "./system-filter-editor";
import "./module-list-page.css";
import { usePermissions } from "@/lib/access";
import {
  useDeleteRecords,
  useModule,
  useRecordCount,
  useRecordList,
  useRefreshModuleListData,
  useUserNames,
  useUsers,
  useView,
  useViews,
} from "@/lib/api/client/hooks";
import {
  moduleDeduplicatePath,
  moduleDraftsPath,
  moduleImportPath,
  moduleSubmissionsPath,
  moduleTagsPath,
  withSearchParams,
} from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { usePreference } from "@/lib/preferences";
import {
  appliedSortFromState,
  LIST_PAGE_DEFAULT,
  LIST_PER_PAGE_DEFAULT,
  type ListPerPage,
  type ListSearchState,
  listQueryFromSearchState,
  parseListSearchParams,
  searchParamsFromListState,
} from "@/lib/records/list-search-params";
import { writeRecordListContext } from "@/lib/records/record-list-context";
import { resolveSortFieldLabels } from "@/lib/records/sort-fields";
import { RecordTable } from "./record-table";
import { ViewSettingsMenu } from "./view-settings-menu";
import { ViewTabStrip } from "./view-tab-strip";

export interface ModuleListPaths {
  defaultList: (orgSlug: string, module: ModuleApiName) => string;
  customList: (orgSlug: string, module: ModuleApiName, viewId: string) => string;
  record: (orgSlug: string, module: ModuleApiName, recordId: string) => string;
  create: (orgSlug: string, module: ModuleApiName) => string;
  tags?: (orgSlug: string, module: ModuleApiName) => string;
  drafts?: (orgSlug: string, module: ModuleApiName) => string;
}

export interface ModuleListBoardProps {
  metadata: ModuleMetadata;
  orgSlug: string;
  ownerNames: Readonly<Record<string, string>>;
  viewId: string;
  filters?: Criteria;
  search?: string;
  sort?: SortSpec;
  perPage: number;
  /** The filter panel's other applied conditions; the board's queries carry them like the table's. */
  conditions?: Pick<
    ListQuery,
    "activityFilter" | "campaignFilter" | "systemFilters" | "relatedModules"
  >;
}

export interface ModuleZeroStateConfig {
  description: string;
  createLabel?: string;
  importLabel?: string;
  importLaterModule?: ModuleKey;
}

export interface ModuleListScreenConfig {
  module: ModuleApiName;
  defaultPresentation?: "table" | "board";
  board?: (input: {
    records: readonly RecordData[];
    metadata: ModuleMetadata;
    orgSlug: string;
    ownerNames: Readonly<Record<string, string>>;
    format?: FormatOptions;
  }) => RecordBoardProps;
  boardComponent?: React.ComponentType<ModuleListBoardProps>;
  boardToolbar?: ReactNode;
  linkField: string;
  pluralLabel: string;
  singularLabel: string;
  createLabel: string;
  filterTitle: string;
  filterGroups: readonly FilterGroup[];
  sortFieldLabels: readonly string[];
  linkFieldLabel: string;
  paths: ModuleListPaths;
  zeroState?: ModuleZeroStateConfig;
  pinnedViews?: readonly string[];
  phoneLaterModule?: ModuleKey;
  linkWebsite?: boolean;
  /** ISO 4217 code for currency cells of the table; plain number when omitted. */
  cellCurrencyCode?: string;
  badgeColumn?: boolean;
  /** L-41 is visible in this module’s saved list evidence. */
  activityRibbon?: boolean;
  /** Interim: Search box in the view menu, filtering the view rows by name (Tasks). */
  viewMenuSearch?: boolean;
  /** View type tile ids to draw (see `ViewTypeSwitcher`); omitted draws all six. */
  viewTypeTileIds?: readonly string[];
  /** Measured Actions menu width in px (Activities rows 38-39). */
  actionsMenuWidth?: number;
  /** Activities-only list look (MEP-590 difference table); other modules keep the shared look. */
  listVariant?: "activities";
  /** Row hover tools in order (Activities rows 32-33); omitted draws ellipsis + note. */
  /** Meetings: draw the Related To module pictogram. */
  relatedToPictogram?: boolean;
  /** Boolean field marking all-day rows (date-only Start/End cells). */
  allDayField?: string;
  /** Row edit pencil links to the record edit page; leave off until the module has an edit form. */
  rowEditLink?: boolean;
  rowTools?: readonly ("edit" | "ellipsis" | "note")[];
  /** Screen inventory absent from field metadata; omitted for the original Leads screen. */
  /** Selection bar Tags adds tags to the selected records (Solutions, Cases). */
  selectionTags?: boolean;
  inventory?: {
    actions: readonly Omit<MenuAction, "onAction">[];
    createItems?: readonly MenuAction[];
  };
  /**
   * Toolbar Actions menu of a screen that carries no other inventory, as the original Leads
   * list does; `inventory.actions` wins when both are given.
   */
  toolbarActions?: readonly Omit<MenuAction, "onAction">[];
  /** Create opens this dialog over the list instead of the create page (Meetings). */
  renderCreateControl?: (props: {
    orgSlug: string;
    currentUserId: string;
    items?: readonly MenuAction[];
  }) => ReactNode;
  /** Whole-list empty state (no records, no filter/search): heading, text, Create and Import. */
  emptyState?: { heading: string; text: string };
  quickCreate?: (props: {
    orgSlug: string;
    currentUserId: string;
    onClose: () => void;
  }) => ReactNode;
}

const MAX_EXPORT_SELECTION = 500;

function isTransferModule(module: string): module is (typeof TRANSFER_MODULES)[number] {
  return (TRANSFER_MODULES as readonly string[]).includes(module);
}

export interface ModuleListScreenProps {
  orgSlug: string;
  config: ModuleListScreenConfig;
  /** When omitted, the default view from `useViews` is used. */
  viewId?: string;
  /** The signed-in user; a quick-create dialog uses it as the default Host. */
  currentUserId?: string;
  userRole?: "admin" | "member";
  isAdmin?: boolean;
}

function ListNotFound() {
  return (
    <div className="p-6 text-md text-text">
      <NotFoundMessage />
    </div>
  );
}

// biome-ignore format: preserve line numbers
export function ModuleListScreen({
  orgSlug,
  config,
  viewId: routeViewId,
  currentUserId, userRole, isAdmin: explicitIsAdmin,
}: ModuleListScreenProps) {
  const isAdmin = Boolean(explicitIsAdmin ?? userRole === "admin"), viewsQuery = useViews(config.module);
  const resolvedViewId = useMemo(() => {
    if (routeViewId) return routeViewId;
    return viewsQuery.data?.find((view) => view.isDefault)?.id ?? null;
  }, [routeViewId, viewsQuery.data]);

  if (viewsQuery.isError) throw viewsQuery.error;
  if (viewsQuery.isLoading) {
    return <div className="module-list-page" aria-hidden="true" />;
  }
  if (!resolvedViewId) {
    return <ListNotFound />;
  }

  return (
    // biome-ignore format: preserve line numbers
    <ModuleListScreenLoaded orgSlug={orgSlug} config={config} routeViewId={routeViewId} viewId={resolvedViewId} currentUserId={currentUserId} userRole={userRole} isAdmin={isAdmin} />
  );
}

// biome-ignore format: preserve line numbers
function ModuleListScreenLoaded({
  orgSlug,
  config,
  routeViewId,
  viewId,
  currentUserId, userRole, isAdmin: explicitIsAdmin,
}: ModuleListScreenProps & { routeViewId?: string; viewId: string }) {
  const permissions = usePermissions();
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const singularLabel = adapter.getModuleSingular(config.module, config.singularLabel);
  const pluralLabel = adapter.getModulePlural(config.module, config.pluralLabel);
  const linkFieldLabel = adapter.getFieldLabel(config.module, { apiName: config.linkField, label: config.linkFieldLabel });
  const orgFormat = useFormat();
  const isAdmin = Boolean(explicitIsAdmin ?? userRole === "admin");
  const router = useRouter();
  const refreshModuleListData = useRefreshModuleListData(config.module);
  const searchParams = useSearchParams();
  const [storedPerPage, setStoredPerPage] = usePreference("list.per-page", config.module === "Leads" ? 10 : LIST_PER_PAGE_DEFAULT);
  const [wrapText, setWrapText] = usePreference(`list.wrap-text.${viewId}`, true);
  const searchState = useMemo(
    () => parseListSearchParams(searchParams, storedPerPage),
    [searchParams, storedPerPage],
  );
  const requestedPresentation = searchParams.get("presentation");
  const hasBoard = Boolean(config.board || config.boardComponent);
  const presentation = hasBoard
    ? requestedPresentation === "table" || requestedPresentation === "board"
      ? requestedPresentation
      : (config.defaultPresentation ?? "table")
    : "table";
  const [filterOpen, setFilterOpen] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [filterSelection, setFilterSelection] = useState<string[]>([]);
  const [appliedFilters, setAppliedFilters] = useState<AppliedFilter[]>([]);
  const [appliedCriteria, setAppliedCriteria] = useState<Criteria | undefined>(undefined);
  const [appliedActivityFilter, setAppliedActivityFilter] = useState<ActivityFilterValue | null>(
    null,
  );
  const [appliedCampaignFilter, setAppliedCampaignFilter] = useState<CampaignFilterValue | null>(
    null,
  );
  const [appliedSystemFilters, setAppliedSystemFilters] = useState<SystemFiltersValue | null>(null);
  const [appliedRelatedModules, setAppliedRelatedModules] = useState<RelatedModuleFilter[] | null>(
    null,
  );
  const [appliedRelatedDrafts, setAppliedRelatedDrafts] = useState<
    Record<string, RelatedModuleDraft>
  >({});
  const [appliedSystemDrafts, setAppliedSystemDrafts] = useState<Record<string, SystemFilterDraft>>(
    {},
  );
  const [letter, setLetter] = useState<string | null>(null);
  const [filterApplyError, setFilterApplyError] = useState<string | null>(null);
  const [acceptedListSnapshot, setAcceptedListSnapshot] = useState<{
    list: ListResult;
    total: number;
  } | null>(null);
  const priorViewId = useRef(viewId);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [massUpdateOpen, setMassUpdateOpen] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [changeOwnerOpen, setChangeOwnerOpen] = useState(false);
  const [selectionTagsOpen, setSelectionTagsOpen] = useState(false);
  const [dedupOpen, setDedupOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportSelected, setExportSelected] = useState<string[] | undefined>(undefined);
  const [campaignsOpen, setCampaignsOpen] = useState(false);
  const [enrollCadenceOpen, setEnrollCadenceOpen] = useState(false);
  const campaignsModule =
    config.module === "Leads" || config.module === "Contacts" ? config.module : null;
  const deleteRecords = useDeleteRecords(config.module);

  const viewsQuery = useViews(config.module);
  const moduleQuery = useModule(config.module);
  const viewQuery = useView(config.module, viewId);
  const users = useUsers();
  const view = viewQuery.data;
  // biome-ignore format: preserve line numbers
  const { onNewView, onEditView, modalElement } = useCustomViewModal({ config, orgSlug, currentUserId, isAdmin, view, views: viewsQuery.data, moduleFields: moduleQuery.data?.fields });
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [selectedColumns, setSelectedColumns] = useState<{
    viewId: string;
    names: string[];
  } | null>(null);
  const columnApiNames =
    selectedColumns?.viewId === viewId ? selectedColumns.names : (view?.columns ?? []);
  const sortFields = useMemo(
    () => resolveSortFieldLabels(config, moduleQuery.data?.fields ?? []),
    [config, moduleQuery.data?.fields],
  );
  const eligibleSortFields = useMemo(
    () => new Set(sortFields.map((field) => field.apiName)),
    [sortFields],
  );

  useEffect(() => {
    if (priorViewId.current === viewId) return;
    priorViewId.current = viewId;
    setAppliedFilters([]);
    setAppliedCriteria(undefined);
    setAppliedActivityFilter(null);
    setAppliedCampaignFilter(null);
    setAppliedSystemFilters(null);
    setAppliedSystemDrafts({});
    setAppliedRelatedModules(null);
    setAppliedRelatedDrafts({});
    setLetter(null);
    setFilterSelection([]);
    setFilterApplyError(null);
    setSelectedIds([]);
    setAcceptedListSnapshot(null);
  }, [viewId]);

  /** Panel criteria and the header's first-letter choice restrict the list together (Interim). */
  const listCriteria = useMemo(
    () => combineCriteriaAnd([appliedCriteria, firstLetterCriteria(config.linkField, letter)]),
    [appliedCriteria, config.linkField, letter],
  );
  const listQuery = useMemo(() => {
    if (columnApiNames.length === 0) return null;
    // Row presentation may need a field that is not a visible column.
    const queryFields = config.allDayField
      ? [...new Set([...columnApiNames, config.allDayField])]
      : columnApiNames;
    const base = listQueryFromSearchState(viewId, queryFields, searchState, eligibleSortFields);
    return {
      ...base,
      ...(listCriteria ? { filters: listCriteria } : {}),
      ...(appliedActivityFilter ? { activityFilter: appliedActivityFilter } : {}),
      ...(appliedCampaignFilter ? { campaignFilter: appliedCampaignFilter } : {}),
      ...(appliedSystemFilters ? { systemFilters: appliedSystemFilters } : {}),
      ...(appliedRelatedModules ? { relatedModules: appliedRelatedModules } : {}),
      ...(config.activityRibbon ? { includeActivitySummary: true } : {}),
    };
  }, [
    appliedActivityFilter,
    appliedCampaignFilter,
    appliedSystemFilters,
    appliedRelatedModules,
    columnApiNames,
    config.allDayField,
    config.activityRibbon,
    eligibleSortFields,
    listCriteria,
    searchState,
    viewId,
  ]);

  const countQuery = useMemo(
    () => ({
      viewId,
      ...(listCriteria ? { filters: listCriteria } : {}),
      ...(appliedActivityFilter ? { activityFilter: appliedActivityFilter } : {}),
      ...(appliedCampaignFilter ? { campaignFilter: appliedCampaignFilter } : {}),
      ...(appliedSystemFilters ? { systemFilters: appliedSystemFilters } : {}),
      ...(appliedRelatedModules ? { relatedModules: appliedRelatedModules } : {}),
    }),
    [
      appliedActivityFilter,
      appliedCampaignFilter,
      appliedSystemFilters,
      appliedRelatedModules,
      listCriteria,
      viewId,
    ],
  );

  const list = useRecordList(
    config.module,
    listQuery ?? { viewId, page: 1, perPage: 30, fields: [] },
    { enabled: listQuery !== null },
  );
  const count = useRecordCount(config.module, countQuery);

  const listValidationError =
    list.isError && list.error instanceof ValidationError ? list.error : null;
  const countValidationError =
    count.isError && count.error instanceof ValidationError ? count.error : null;
  const hasFilterValidationError = Boolean(listValidationError || countValidationError);

  useEffect(() => {
    if (
      list.isSuccess &&
      !list.isPlaceholderData &&
      !list.isFetching &&
      count.isSuccess &&
      !count.isFetching &&
      list.data &&
      count.data !== undefined &&
      !hasFilterValidationError
    ) {
      setAcceptedListSnapshot({ list: list.data, total: count.data });
    }
  }, [
    count.data,
    count.isFetching,
    count.isSuccess,
    hasFilterValidationError,
    list.data,
    list.isFetching,
    list.isPlaceholderData,
    list.isSuccess,
  ]);

  const serverFilterMessage = useMemo(() => {
    const error = listValidationError ?? countValidationError;
    if (!error) return null;
    const messages =
      error.fieldErrors.filters ??
      error.fieldErrors.activityFilter ??
      error.fieldErrors.campaignFilter ??
      error.fieldErrors.relatedModules ??
      Object.entries(error.fieldErrors).find(([key]) => key.startsWith("systemFilters."))?.[1];
    return messages?.[0] ?? error.message;
  }, [countValidationError, listValidationError]);

  useEffect(() => {
    if (serverFilterMessage) setFilterApplyError(serverFilterMessage);
  }, [serverFilterMessage]);

  const ownerNames = useUserNames();

  const adaptedFields = useMemo(() => {
    return (moduleQuery.data?.fields ?? []).map((field) =>
      adapter.adaptField(config.module, field),
    );
  }, [adapter, config.module, moduleQuery.data?.fields]);

  const columns = useMemo((): FieldDefinition[] => {
    return effectiveColumns(columnApiNames, adaptedFields);
  }, [columnApiNames, adaptedFields]);

  const filterGroups = useMemo(
    () =>
      effectiveFilterGroups(config.filterGroups, adaptedFields, config.linkField, linkFieldLabel),
    [config.filterGroups, config.linkField, linkFieldLabel, adaptedFields],
  );

  const massUpdateFields = useMemo(
    () => (moduleQuery.data ? massUpdateFieldsInLayoutOrder(moduleQuery.data) : []),
    [moduleQuery.data],
  );

  const ownerField = useMemo(
    () => moduleQuery.data?.fields.find((field) => field.dataType === "ownerlookup") ?? null,
    [moduleQuery.data?.fields],
  );

  const ownerOptions = useMemo(
    () =>
      (users.data ?? []).map((member) => ({
        id: member.userId,
        name: member.name,
        email: member.email,
      })),
    [users.data],
  );

  const listBasePath = useMemo(() => {
    if (routeViewId) return config.paths.customList(orgSlug, config.module, routeViewId);
    return config.paths.defaultList(orgSlug, config.module);
  }, [config.module, config.paths, orgSlug, routeViewId]);

  const listHrefForContext = useMemo(() => {
    if (!listBasePath) return null;
    const params = searchParamsFromListState(searchState);
    if (hasBoard && requestedPresentation) params.set("presentation", presentation);
    return withSearchParams(listBasePath, params);
  }, [listBasePath, searchState, hasBoard, requestedPresentation, presentation]);

  useEffect(() => {
    const pageData = list.data;
    if (!listQuery || !pageData || !listHrefForContext || list.isPlaceholderData) return;
    writeRecordListContext(orgSlug, {
      module: config.module,
      viewId,
      listHref: listHrefForContext,
      page: pageData.page,
      perPage: pageData.perPage,
      recordIds: pageData.records.map((record) => record.id),
    });
  }, [
    config.module,
    list.data,
    list.isPlaceholderData,
    listHrefForContext,
    listQuery,
    orgSlug,
    viewId,
  ]);

  function navigate(next: ListSearchState) {
    if (!listBasePath) return;
    const params = searchParamsFromListState(next);
    if (hasBoard && requestedPresentation) params.set("presentation", presentation);
    const href = withSearchParams(listBasePath, params);
    router.push(href);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset selection when list context changes
  useEffect(() => {
    setSelectedIds([]);
  }, [
    viewId,
    searchState.page,
    searchState.perPage,
    searchState.sortBy,
    searchState.sortOrder,
    filterSelection,
  ]);

  /** A page-size choice is stored as a preference and applied to the address from page 1. */
  function changePerPage(next: ListPerPage) {
    setStoredPerPage(next);
    navigate({ ...searchState, page: LIST_PAGE_DEFAULT, perPage: next });
  }

  /**
   * Column header options write the same address keys as the Sort popover's Apply, and start
   * the new sort on page 1. The Sort popover keeps the open page (MEP-77 behaviour).
   */
  function applyColumnSort(next: SortSpec) {
    navigate({
      ...searchState,
      page: LIST_PAGE_DEFAULT,
      sortBy: next.field,
      sortOrder: next.order,
    });
  }

  function refreshView() {
    setSelectedIds([]);
    refreshModuleListData();
  }

  function applyPanelFilters(
    applied: AppliedFilter[],
    activityFilter?: ActivityFilterValue | null,
    campaignFilter?: CampaignFilterValue | null,
    systemFilters?: SystemFiltersValue | null,
    systemDrafts?: Record<string, SystemFilterDraft>,
    relatedModules?: RelatedModuleFilter[] | null,
    relatedDrafts?: Record<string, RelatedModuleDraft>,
  ) {
    const inputs = applied.map((row) => ({
      field: row.itemId,
      operatorId: row.operatorId,
      value: row.value,
      daysUnit: row.daysUnit,
    }));
    setFilterApplyError(null);
    setAppliedFilters(applied);
    setAppliedCriteria(panelFiltersToCriteria(inputs));
    setAppliedActivityFilter(activityFilter ?? null);
    setAppliedCampaignFilter(campaignFilter ?? null);
    setAppliedSystemFilters(systemFilters ?? null);
    setAppliedSystemDrafts(systemDrafts ?? {});
    setAppliedRelatedModules(relatedModules ?? null);
    setAppliedRelatedDrafts(relatedDrafts ?? {});
    setSelectedIds([]);
    if (searchState.page !== LIST_PAGE_DEFAULT) {
      navigate({ ...searchState, page: LIST_PAGE_DEFAULT });
    }
  }

  function clearPanelFilters() {
    setAppliedFilters([]);
    setAppliedCriteria(undefined);
    setAppliedActivityFilter(null);
    setAppliedCampaignFilter(null);
    setAppliedSystemFilters(null);
    setAppliedSystemDrafts({});
    setAppliedRelatedModules(null);
    setAppliedRelatedDrafts({});
    setFilterApplyError(null);
    setSelectedIds([]);
    if (searchState.page !== LIST_PAGE_DEFAULT) {
      navigate({ ...searchState, page: LIST_PAGE_DEFAULT });
    }
  }

  function handleFilterSelectionChange(next: string[]) {
    setFilterSelection(next);
    if (
      next.length === 0 &&
      (appliedCriteria !== undefined ||
        appliedActivityFilter !== null ||
        appliedCampaignFilter !== null ||
        appliedSystemFilters !== null ||
        appliedRelatedModules !== null)
    ) {
      clearPanelFilters();
    }
  }

  function handleFilterClear() {
    if (
      appliedCriteria === undefined &&
      appliedActivityFilter === null &&
      appliedCampaignFilter === null &&
      appliedSystemFilters === null &&
      appliedRelatedModules === null
    ) {
      clearPanelFilters();
    }
  }

  /**
   * The header's letter choice is a criterion of its own; the panel keeps what it applied.
   * A new choice starts on page 1 and drops row selection, like applying a panel filter.
   */
  function applyLetter(letterChoice: string | null) {
    setLetter(letterChoice);
    setSelectedIds([]);
    if (searchState.page !== LIST_PAGE_DEFAULT) {
      navigate({ ...searchState, page: LIST_PAGE_DEFAULT });
    }
  }

  function clearSelection() {
    setSelectedIds([]);
  }

  const appliedSort = appliedSortFromState(searchState, eligibleSortFields);
  const emptyMessage = t("records.list.emptyModule", { plural: pluralLabel });
  const initialLoading =
    moduleQuery.isLoading ||
    (viewQuery.isLoading && !view) ||
    (listQuery !== null && list.isLoading && !list.data);

  if (viewQuery.isError && viewQuery.error instanceof NotFoundError) {
    return <ListNotFound />;
  }
  if (viewQuery.isError && !(viewQuery.error instanceof NotFoundError)) {
    throw viewQuery.error;
  }
  if (list.isError && list.error instanceof NotFoundError) {
    return <ListNotFound />;
  }
  if (list.isError && !listValidationError) throw list.error;
  if (count.isError && count.error instanceof NotFoundError) {
    return <ListNotFound />;
  }
  if (count.isError && !countValidationError) throw count.error;
  if (users.isError) throw users.error;
  if (moduleQuery.isError) throw moduleQuery.error;

  const listSettled = list.isSuccess && !list.isPlaceholderData && !list.isFetching;
  const countSettled = count.isSuccess && !count.isFetching;
  const hasActiveFilter =
    listCriteria !== undefined || appliedActivityFilter !== null || appliedCampaignFilter !== null;
  const awaitingFilteredPair =
    hasActiveFilter && !(listSettled && countSettled && !hasFilterValidationError);
  const useAcceptedSnapshot =
    acceptedListSnapshot !== null && (hasFilterValidationError || awaitingFilteredPair);

  const listPage = useAcceptedSnapshot ? acceptedListSnapshot.list : (list.data ?? null);

  if (initialLoading || !view || !listQuery || !listPage) {
    return <div className="module-list-page" aria-hidden="true" />;
  }

  const records = listPage.records;
  const total = useAcceptedSnapshot ? acceptedListSnapshot.total : (count.data ?? null);
  const moreRecords = listPage.moreRecords;
  const page = listPage.page;
  const perPage = listPage.perPage;

  const pageRecordIds = new Set(records.map((record) => record.id));
  const pageSelectedIds = selectedIds.filter((id) => pageRecordIds.has(id));
  const selectionActive = pageSelectedIds.length > 0;

  function openDeleteDialog() {
    setDeleteError(null);
    setDeleteOpen(true);
  }

  async function confirmDelete() {
    const ids = [...pageSelectedIds];
    if (ids.length === 0) return;
    setDeleteError(null);
    try {
      await deleteRecords.mutateAsync(ids);
      setDeleteOpen(false);
      const deletedAllOnPage = ids.length === records.length;
      clearSelection();
      if (deletedAllOnPage && page > 1) {
        navigate({ ...searchState, page: page - 1 });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Delete failed.";
      setDeleteError(message);
      throw error;
    }
  }

  /** Module 6 interim print page: hands the current query over and opens the print route. */
  function openPrintDefaultView() {
    if (!listQuery) return;
    writePrintListQuery(orgSlug, config.module, listQuery);
    router.push(moduleListPrintPath(orgSlug, config.module, viewId));
  }

  function openToolbarAction(action: string) {
    // The module-wide cleanup works on the whole module, so it never needs a row selection.
    if (action === "deduplicate") {
      setDedupOpen(true);
      return;
    }
    if (action === "export" && transferModule) {
      setExportSelected(undefined);
      setExportOpen(true);
      return;
    }
    if (action === "tags") {
      const href = config.paths.tags
        ? config.paths.tags(orgSlug, config.module)
        : moduleTagsPath(orgSlug, config.module);
      router.push(href);
      return;
    }
    if (action === "drafts") {
      const href = config.paths.drafts
        ? config.paths.drafts(orgSlug, config.module)
        : moduleDraftsPath(orgSlug, config.module);
      router.push(href);
      return;
    }
    if (action === "approve") {
      router.push(moduleSubmissionsPath(orgSlug, config.module));
      return;
    }
    openSelectedMassAction(action);
  }

  function openSelectedMassAction(action: string) {
    if (!["mass-transfer", "mass-update", "mass-delete", "campaigns"].includes(action)) return;
    if (!selectionActive) return;
    if (action === "campaigns" && campaignsModule) setCampaignsOpen(true);
    if (action === "mass-transfer") setChangeOwnerOpen(true);
    if (action === "mass-update") setMassUpdateOpen(true);
    if (action === "mass-delete") openDeleteDialog();
  }

  const deleteTitle =
    pageSelectedIds.length === 1
      ? t("records.actions.delete", { module: singularLabel })
      : t("records.actions.delete", { module: pluralLabel });
  const deleteMessage =
    pageSelectedIds.length === 1
      ? t("records.list.deleteSingle", { module: singularLabel })
      : t("records.list.deleteMultiple", {
          count: pageSelectedIds.length,
          module: pluralLabel,
        });

  const previousState: ListSearchState = { ...searchState, page: Math.max(1, page - 1) };
  const nextState: ListSearchState = { ...searchState, page: page + 1 };

  const previousParams = searchParamsFromListState(previousState);
  const nextParams = searchParamsFromListState(nextState);
  if (hasBoard && requestedPresentation) {
    previousParams.set("presentation", presentation);
    nextParams.set("presentation", presentation);
  }
  const boardProps =
    presentation === "board" && config.board && moduleQuery.data
      ? config.board({
          records,
          metadata: moduleQuery.data,
          orgSlug,
          ownerNames,
          format: orgFormat,
        })
      : null;
  const previousHref =
    page > 1 && listBasePath ? withSearchParams(listBasePath, previousParams) : null;
  const nextHref = moreRecords && listBasePath ? withSearchParams(listBasePath, nextParams) : null;

  const inert = () => {};
  // ADR 0017 §8: hidden, not disabled. No provider (isolated tests) = nothing gated.
  const flags = permissions?.modules[config.module];
  const allow = {
    create: flags ? flags.create : true,
    import: flags ? flags.import : true,
    export: flags ? flags.export : true,
    massUpdate: flags ? flags.massUpdate : true,
    massDelete: flags ? flags.massDelete : true,
    delete: flags ? flags.delete : true,
    changeOwner: flags ? flags.changeOwner : true,
    merge: flags ? flags.merge : true,
    print: flags ? flags.print : true,
    tags: permissions ? permissions.tools.tags : true,
    manageViews: permissions ? permissions.tools.manageViews : true,
    enrollCadence: flags?.enrollCadence ?? true,
  };
  const toolbarActionAllowed = (id: string) =>
    (id !== "export" || allow.export) &&
    (id !== "import" || allow.import) &&
    (id !== "tags" || allow.tags) &&
    (id !== "print" || allow.print) &&
    (id !== "deduplicate" || allow.merge) &&
    (id !== "mass-update" || allow.massUpdate) &&
    (id !== "mass-delete" || (allow.massDelete && allow.delete)) &&
    (id !== "mass-transfer" || allow.changeOwner) &&
    (id !== "drafts" || allow.create);
  const toolbarActions = (config.inventory?.actions ?? config.toolbarActions)?.filter((item) =>
    toolbarActionAllowed(item.id),
  );
  const transferModule = isTransferModule(config.module) ? config.module : null;
  const exportSelectedTooLarge = pageSelectedIds.length > MAX_EXPORT_SELECTION;
  const importEnabled = (IMPORT_MODULES as readonly string[]).includes(config.module);
  const isStandardCreate = config.createLabel === `Create ${config.singularLabel}`;
  const createLabel = isStandardCreate
    ? t("records.actions.create", { module: singularLabel })
    : config.createLabel;
  const isStandardFilterTitle = config.filterTitle === `Filter ${config.pluralLabel} by`;
  const filterTitle = isStandardFilterTitle
    ? t("records.filter.filterBy", { plural: pluralLabel })
    : config.filterTitle;
  const createItems: readonly MenuAction[] | undefined = importEnabled && allow.import
    ? [
        {
          id: "import",
          label: Object.hasOwn(english.records.transfer.importItem, config.pluralLabel)
            ? t(`records.transfer.importItem.${config.pluralLabel}` as MessageKey)
            : `Import ${config.pluralLabel}`,
          onAction: () => router.push(moduleImportPath(orgSlug, config.module)),
        },
        ...(config.inventory?.createItems ?? []).filter((item) => item.id !== "import"),
      ]
    : config.inventory?.createItems;
  const allSelectionActions: MenuAction[] = [
    { id: "run-macro", label: "Run Macro", onAction: inert },
    { id: "create-task", label: "Create Task", onAction: inert },
    {
      id: "change-owner",
      label: t("records.actions.changeOwner"),
      onAction: ownerField ? () => setChangeOwnerOpen(true) : inert,
    },
    {
      id: "cadences",
      label: "Cadences",
      onAction: ["Leads", "Contacts", "Deals"].includes(config.module)
        ? () => setEnrollCadenceOpen(true)
        : inert,
    },
    {
      id: "add-to-campaigns",
      label: "Add to Campaigns",
      onAction: campaignsModule ? () => setCampaignsOpen(true) : inert,
    },
    { id: "print-mailing-labels", label: "Print Mailing Labels", onAction: inert },
    { id: "print-using-canvas", label: "Print Using Canvas", onAction: inert },
    { id: "mail-merge", label: "Mail Merge", onAction: inert },
    { id: "mass-convert", label: "Mass Convert", onAction: inert },
    { id: "delete", label: t("common.actions.delete"), onAction: openDeleteDialog },
    {
      id: "export-selected",
      label: exportSelectedTooLarge
        ? t("records.transfer.exportSelectedMax", { max: MAX_EXPORT_SELECTION })
        : t("records.transfer.exportSelected"),
      isDisabled: exportSelectedTooLarge,
      onAction: transferModule
        ? () => {
            setExportSelected([...pageSelectedIds]);
            setExportOpen(true);
          }
        : inert,
    },
  ];
  const hiddenSelectionActions = new Set<string>([
    ...(allow.changeOwner ? [] : ["change-owner"]),
    ...(allow.delete && allow.massDelete ? [] : ["delete"]),
    ...(allow.export ? [] : ["export-selected"]),
    ...(!["Leads", "Contacts", "Accounts", "Deals"].includes(config.module) || !allow.enrollCadence ? ["cadences"] : []),
  ]);
  const selectionActions = allSelectionActions.filter((a) => !hiddenSelectionActions.has(a.id));
  return (
    <div
      className="module-list-page"
      data-list-variant={config.listVariant}
      data-list-module={config.listVariant ? config.module : undefined}
    >
      <ViewTabStrip
        viewName={builtInViewLabel(view, config.pluralLabel, pluralLabel, t)}
        views={viewsQuery.data?.map((item) => ({ ...item, name: builtInViewLabel(item, config.pluralLabel, pluralLabel, t) })).sort((a,b) => ["Campaigns","Cases","Solutions"].includes(config.module) ? a.name.localeCompare(b.name, adapter.language) : 0)}
        hideEmptyCreatedGroup={["Campaigns","Cases","Solutions"].includes(config.module)}
        pinnedViews={config.pinnedViews?.map((name) => {
          const item = viewsQuery.data?.find((candidate) => candidate.name === name);
          return item ? builtInViewLabel(item, config.pluralLabel, pluralLabel, t) : name;
        })}
        searchable={config.module === "Leads" || config.viewMenuSearch}
        onViewChange={(id) => {
          const params = new URLSearchParams();
          if (hasBoard && requestedPresentation) params.set("presentation", presentation);
          router.push(
            withSearchParams(config.paths.customList(orgSlug, config.module, id), params),
          );
        }}
        hideViewManagement={!allow.manageViews}
        onNewView={allow.manageViews ? onNewView : undefined}
        onEditView={allow.manageViews ? onEditView : undefined}
      />
      {selectionActive && presentation === "table" ? (
        <SelectionBar
          laterInventory={Boolean(config.inventory)}
          tagsEnabled={Boolean(config.selectionTags) && allow.tags}
          onTags={config.selectionTags && allow.tags ? () => setSelectionTagsOpen(true) : undefined}
          selectedCount={pageSelectedIds.length}
          onClear={clearSelection}
          onMassUpdate={massUpdateFields.length > 0 && allow.massUpdate ? () => setMassUpdateOpen(true) : undefined}
          actions={selectionActions}
        />
      ) : (
        <ListToolbar
          viewTypeTileIds={config.viewTypeTileIds}
          actionsMenuWidth={config.actionsMenuWidth}
          presentation={hasBoard ? presentation : undefined}
          onPresentationChange={
            hasBoard
              ? (next) => {
                  const params = searchParamsFromListState(searchState);
                  params.set("presentation", next);
                  setSelectedIds([]);
                  router.push(withSearchParams(listBasePath, params));
                }
              : undefined
          }
          filterOpen={filterOpen}
          onFilterChange={(open) => {
            const activeIds = appliedFilters.map((filter) => filter.itemId);
            if (appliedActivityFilter) activeIds.push("Activities");
            activeIds.push(...Object.keys(appliedSystemDrafts));
            setFilterSelection(activeIds);
            setFilterOpen(open);
          }}
          onRefresh={presentation === "board" ? undefined : refreshView}
          fields={sortFields}
          sort={appliedSort}
          onSortApply={(next: SortSpec | null) => {
            navigate({
              ...searchState,
              sortBy: next?.field ?? null,
              sortOrder: next?.order ?? null,
            });
          }}
          actions={toolbarActions?.map((item) => ({
            ...item,
            onAction: () => openToolbarAction(item.id),
            ...(item.id === "print" && item.submenu && supportsListPrint(config.module)
              ? {
                  submenu: item.submenu.map((child) =>
                    child.id === "print-default"
                      ? { ...child, laterModule: undefined, onAction: openPrintDefaultView }
                      : child,
                  ),
                }
              : {}),
          }))}
          createControl={allow.create ? config.renderCreateControl?.({ orgSlug, currentUserId: currentUserId ?? "", items: createItems }) : undefined}
          hideCreate={!allow.create}
          create={{
            label: createLabel,
            href: config.quickCreate ? undefined : config.paths.create(orgSlug, config.module),
            onPress: config.quickCreate ? () => setQuickCreateOpen(true) : undefined,
            items: createItems,
            moreLaterModule: config.inventory && !importEnabled ? "M6" : undefined,
          }}
        />
      )}
      {presentation === "board" && (config.boardToolbar || boardProps?.toolbar) ? (
        <div className="module-list-board-toolbar">
          {config.boardToolbar ?? boardProps?.toolbar}
        </div>
      ) : null}
      {quickCreateOpen
        ? config.quickCreate?.({
            orgSlug,
            currentUserId: currentUserId ?? "",
            onClose: () => setQuickCreateOpen(false),
          })
        : null}
      {massUpdateOpen && massUpdateFields.length > 0 ? (
        <MassUpdateDialog
          isOpen
          onOpenChange={setMassUpdateOpen}
          module={config.module}
          recordIds={pageSelectedIds}
          fields={massUpdateFields}
          users={ownerOptions}
          onSuccess={clearSelection}
        />
      ) : null}
      {selectionTagsOpen ? (
        <SelectionTagsDialog
          orgSlug={orgSlug}
          module={config.module}
          recordIds={pageSelectedIds}
          onOpenChange={setSelectionTagsOpen}
          onSuccess={clearSelection}
        />
      ) : null}
      {changeOwnerOpen && ownerField ? (
        <ChangeOwnerDialog
          isOpen
          onOpenChange={setChangeOwnerOpen}
          module={config.module}
          recordIds={pageSelectedIds}
          ownerField={ownerField}
          users={ownerOptions}
          onSuccess={clearSelection}
        />
      ) : null}
      {enrollCadenceOpen && ["Leads", "Contacts", "Accounts", "Deals"].includes(config.module) ? (
        <EnrollCadenceDialog
          isOpen
          onOpenChange={setEnrollCadenceOpen}
          orgSlug={orgSlug}
          module={config.module as "Leads" | "Contacts" | "Accounts" | "Deals"}
          recordIds={pageSelectedIds}
          onSuccess={clearSelection}
        />
      ) : null}
      {transferModule ? (
        <ExportLauncher
          key={exportSelected ? "selected" : "view"}
          module={transferModule}
          moduleLabel={config.pluralLabel}
          viewId={viewId}
          selectedIds={exportSelected}
          open={exportOpen}
          onOpenChange={setExportOpen}
        />
      ) : null}
      {campaignsOpen && campaignsModule ? (
        <AddToCampaignsDialog
          module={campaignsModule}
          recordIds={pageSelectedIds}
          onDone={() => {
            setCampaignsOpen(false);
            clearSelection();
          }}
          onCancel={() => setCampaignsOpen(false)}
        />
      ) : null}
      {dedupOpen && moduleQuery.data ? (
        <DeduplicateJob
          module={config.module}
          pluralLabel={config.pluralLabel}
          fields={moduleQuery.data.fields}
          conflictGroupsHref={(fields) => moduleDeduplicatePath(orgSlug, config.module, fields)}
          onClose={() => setDedupOpen(false)}
        />
      ) : null}
      {deleteOpen ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => {
            if (!open && !deleteRecords.isPending) setDeleteOpen(false);
          }}
          title={deleteTitle}
          message={deleteMessage}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          busy={deleteRecords.isPending}
          errorMessage={deleteError}
          onConfirm={confirmDelete}
        />
      ) : null}
      {modalElement}
      {columnsOpen && moduleQuery.data ? (
        <ManageColumnsDialog
          isOpen
          onClose={() => setColumnsOpen(false)}
          moduleLabel={pluralLabel}
          allFields={moduleQuery.data.fields.filter((field) => field.views.view)}
          selectedColumns={columns.map((field) => field.apiName)}
          onSave={(names) => setSelectedColumns({ viewId, names })}
        />
      ) : null}
      {isWebformUsageSupported(config.module) ? (
        <WaitingSubmissionsNotice module={config.module} />
      ) : null}
      <div className="module-list-body">
        {filterOpen ? (
          <FilterPanel
            key={viewId}
            timeZone={orgFormat.timeZone}
            title={filterTitle}
            searchLabel={t("records.filter.searchChoices")}
            searchPlaceholder={t("common.actions.search")}
            groups={filterGroups}
            initialFilters={appliedFilters}
            initialActivityFilter={appliedActivityFilter}
            initialCampaignFilter={appliedCampaignFilter}
            initialSystemDrafts={appliedSystemDrafts}
            initialRelatedDrafts={appliedRelatedDrafts}
            userOptions={users.data?.map((user) => ({ id: user.userId, label: user.name }))}
            selectedIds={filterSelection}
            onSelectionChange={handleFilterSelectionChange}
            applyErrorMessage={filterApplyError}
            onApply={applyPanelFilters}
            onClear={handleFilterClear}
          />
        ) : null}
        <div className="module-list-table-host">
          {presentation === "board" && config.boardComponent && moduleQuery.data ? (
            <config.boardComponent
              metadata={moduleQuery.data}
              orgSlug={orgSlug}
              ownerNames={ownerNames}
              viewId={viewId}
              filters={listCriteria}
              search={searchParams.get("search") ?? undefined}
              sort={appliedSort ?? undefined}
              perPage={searchState.perPage}
              conditions={{
                ...(appliedActivityFilter ? { activityFilter: appliedActivityFilter } : {}),
                ...(appliedCampaignFilter ? { campaignFilter: appliedCampaignFilter } : {}),
                ...(appliedSystemFilters ? { systemFilters: appliedSystemFilters } : {}),
                ...(appliedRelatedModules ? { relatedModules: appliedRelatedModules } : {}),
              }}
            />
          ) : boardProps ? (
            <RecordBoard {...boardProps} toolbar={undefined} />
          ) : config.emptyState && records.length === 0 && total === 0 && !hasActiveFilter && !searchParams.get("search") ? (
            <ModuleListEmptyState
              heading={config.emptyState.heading}
              text={config.emptyState.text}
              onCreate={() => router.push(config.paths.create(orgSlug, config.module))}
              onImport={() => router.push(moduleImportPath(orgSlug, config.module))}
            />
          ) : (
            <RecordTable
              laterInventory={Boolean(config.inventory)}
              badgeColumn={config.badgeColumn}
              activitySummaries={config.activityRibbon ? listPage.activitySummaries : undefined}
              phoneLaterModule={config.phoneLaterModule}
              linkWebsite={config.linkWebsite}
              currencyCode={config.cellCurrencyCode}
              numericDates={config.listVariant === "activities"}
              rowTools={config.rowTools}
              relatedToPictogram={config.relatedToPictogram}
              allDayField={config.allDayField}
              rowEditHref={
                config.rowEditLink
                  ? (record) => `${config.paths.record(orgSlug, config.module, record.id)}/edit`
                  : undefined
              }
              columns={columns}
              records={records}
              linkField={config.linkField}
              linkFieldLabel={linkFieldLabel}
              rowHref={(record) => config.paths.record(orgSlug, config.module, record.id)}
              selectedIds={pageSelectedIds}
              onSelectedIdsChange={(ids) => {
                const allowed = new Set(records.map((record) => record.id));
                setSelectedIds([...ids].filter((id) => allowed.has(id)));
              }}
              sortableFields={eligibleSortFields}
              onSortChange={applyColumnSort}
              alphabet={{ value: letter, onChange: applyLetter }}
              wrapText={wrapText}
              emptyMessage={emptyMessage}
              emptyContent={
                config.zeroState && total === 0 && !hasActiveFilter && !letter && records.length === 0 ? (
                  <div data-part="zero-state" className="flex flex-col items-center justify-center p-8 text-center">
                    <p className="max-w-lg text-sm text-(--color-text-secondary) mb-6">
                      {config.zeroState.description}
                    </p>
                    <div className="flex items-center justify-center gap-3">
                      <Link
                        href={config.paths.create(orgSlug, config.module)}
                        className="inline-flex items-center justify-center h-8 px-4 text-xs font-semibold rounded bg-(--color-brand-primary) text-(--color-brand-foreground) hover:opacity-95"
                      >
                        {config.zeroState.createLabel ?? createLabel}
                      </Link>
                      <Link
                        href={moduleImportPath(orgSlug, config.module)}
                        laterModule={config.zeroState.importLaterModule}
                        className="inline-flex items-center justify-center h-8 px-4 text-xs font-semibold rounded border border-(--color-panel-border) bg-(--color-surface) text-(--color-text-primary) hover:bg-(--color-surface-hover)"
                      >
                        {config.zeroState.importLabel ?? "Import"}
                      </Link>
                    </div>
                  </div>
                ) : undefined
              }
              settings={
                <ViewSettingsMenu
                  onManageColumns={() => setColumnsOpen(true)}
                  perPage={searchState.perPage}
                  onPerPageChange={changePerPage}
                  wrapText={wrapText}
                  onWrapTextChange={setWrapText}
                />
              }
              ownerNames={ownerNames}
              format={orgFormat}
              footer={{
                total,
                page,
                pageSize: perPage,
                recordCount: records.length,
                moreRecords,
                previousHref,
                nextHref,
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
