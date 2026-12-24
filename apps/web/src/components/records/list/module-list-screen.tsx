"use client";

import type { WorkCalendar } from "@crm/core";
import { MAX_BUTTON_RECORDS } from "@crm/core/custom-actions/limits";
import { MERGE_MAX_RECORDS } from "@crm/core/document-merges/model";
import { NotFoundError, ValidationError } from "@crm/core/errors";
import type { FormatOptions } from "@crm/core/format";
import { isMergeModule } from "@crm/core/inventory-templates/model";
import { hasMacros } from "@crm/core/macros/model";
import { hasMassMail } from "@crm/core/mass-mail/model";
import type {
  ActivityFilterValue,
  ActivityKind,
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
import { activityRules, isActivityParent } from "@crm/core/records/activities";
import { DEAL_TEAM_FIELD } from "@crm/core/records/deal-team";
import { isLockable, LOCK_FIELD } from "@crm/core/records/locking";
import { isMadeModule } from "@crm/core/records/made-modules";
import { isNoteParent } from "@crm/core/records/note-parents";
import { territoryFieldIn } from "@crm/core/records/territories";
import { isTransferModule } from "@crm/core/transfer/types";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { KanbanToolbar } from "@/components/records/board/kanban-toolbar";
import { ModuleBoard } from "@/components/records/board/module-board";
import { RecordBoard, type RecordBoardProps } from "@/components/records/board/record-board";
import { DeduplicateJob } from "@/components/records/deduplicate/dedup-job";
import { DeleteNote } from "@/components/records/delete-note";
import { writePrintListQuery } from "@/components/records/print/print-list-handoff";
import { supportsPrint } from "@/components/records/print/print-modules";
import { WaitingSubmissionsNotice } from "@/components/records/submissions/waiting-submissions-notice";
import { AssignTerritoriesDialog } from "@/components/records/territories/assign-territories-dialog";
import { TerritoryMenu } from "@/components/records/territories/territory-menu";
import { isWebformUsageSupported } from "@/components/records/webforms/webform-modules";
import { NotFoundMessage } from "@/components/shell/not-found-message";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { ModuleKey } from "@/components/ui/later-module";
import { Link } from "@/components/ui/link";
import type { MenuAction } from "@/components/ui/menu";
import { toast } from "@/components/ui/toast";
import { english, type MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { builtInViewLabel } from "@/i18n/record-labels";
import { moduleListPrintPath } from "@/lib/crm-paths";
import { useCatalogText } from "@/lib/records/catalog-text";
import {
  combineCriteriaAnd,
  firstLetterCriteria,
  panelFiltersToCriteria,
} from "@/lib/records/filter-criteria";
import type { AppliedFilter } from "@/lib/records/filter-operators";
import { homeCurrencyCode } from "@/lib/records/record-format";
import { EnrollCadenceDialog } from "@/modules/cadences/enroll-cadence-dialog";
import { CanvasListView } from "@/modules/canvas/list/canvas-list-view";
import { ListCanvasContext, useListCanvas } from "@/modules/canvas/list/use-list-canvas";
import { useListScripts } from "@/modules/client-code/use-view-scripts";
import { MassBasisDialog } from "@/modules/compliance/mass-basis";
import { usePrivacyModule } from "@/modules/compliance/use-privacy";
import {
  ButtonRow,
  PlacedButtonsProvider,
  useCustomButtons,
} from "@/modules/custom-actions/placed-buttons";
import { MergeDialog } from "@/modules/document-merges/merge-dialog";
import { MacroDialog } from "@/modules/macros/macro-dialog";
import { CreateMassMailDialog } from "@/modules/mass-mail/create-dialog";
import { AddToCampaignsDialog } from "../campaigns/add-to-campaigns-dialog";
import { ChartView } from "../presentations/chart-view";
import {
  chosenPresentation,
  LIST_PRESENTATIONS,
  type ListPresentation,
} from "../presentations/presentation";
import { SheetView } from "../presentations/sheet-view";
import { TimelineView } from "../presentations/timeline-view";
import { ManageColumnsDialog } from "../search/manage-columns-dialog";
import { SplitToolbar } from "../split/split-toolbar";
import { SplitView } from "../split/split-view";
import { SPLIT_PARAM } from "../split/use-split-views";
import { ExportLauncher } from "../transfer/export-launcher";
import { ChangeOwnerDialog } from "./change-owner-dialog";
import { useColumnWidths } from "./column-widths";
import { CreateTasksDialog } from "./create-tasks-dialog";
import { effectiveColumns, effectiveFilterGroups } from "./effective-fields";
import type { FilterGroup } from "./filter-panel";
import { FilterPanel } from "./filter-panel";
import { ListToolbar } from "./list-toolbar";
import { MassConvertDialog } from "./mass-convert-dialog";
import { MassUpdateDialog } from "./mass-update-dialog";
import { massUpdateFieldsInLayoutOrder } from "./mass-update-fields";
import { useViewActions } from "./module-list-custom-view";
import { ModuleListEmptyState, type ModuleListEmptyStateProps } from "./module-list-empty-state";
import type { RelatedModuleDraft } from "./related-module-filter-editor";
import { SelectionBar } from "./selection-bar";
import { SelectionTagsDialog } from "./selection-tags-dialog";
import type { SystemFilterDraft } from "./system-filter-editor";
import "./module-list-page.css";
import { usePermissions } from "@/lib/access";
import {
  useChangeViewState,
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
import type { ViewSummary } from "@/lib/api/client/http-record-service";
import {
  moduleDeduplicatePath,
  moduleDraftsPath,
  moduleImportPath,
  moduleMassEmailPath,
  moduleRecordPath,
  moduleSubmissionsPath,
  moduleTagsPath,
  notesImportPath,
  withSearchParams,
} from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { usePreference } from "@/lib/preferences";
import {
  type AppliedListFilter,
  hasPanelFilter,
  NO_LIST_FILTER,
  readListFilter,
  writeListFilter,
} from "@/lib/records/list-filter-state";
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
import { rememberSettingsReturn } from "@/lib/settings-return";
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
  /** The field that names a record. */
  linkField: string;
  createLabel: string;
  createHref: string;
  recordHref: (recordId: string) => string;
  /** Ticked cards for the mass actions; omitted draws no checkboxes. */
  selection?: { ids: readonly string[]; onChange: (ids: string[]) => void };
  /** Leaves the board, when it has nothing to show and its settings are cancelled. */
  onExit: () => void;
}

export interface ModuleZeroStateConfig {
  description: string;
  createLabel?: string;
  importLabel?: string;
  importLaterModule?: ModuleKey;
}

/** A row of the list's Actions menu; `tableOnly` rows are not offered on the stage board. */
export type ListMenuAction = Omit<MenuAction, "onAction"> & { tableOnly?: boolean };

const activityModule = (kind: ActivityKind): ModuleApiName =>
  Object.keys(activityRules).find((module) => activityRules[module]?.kind === kind) ?? "Tasks";

export interface ModuleListScreenConfig {
  module: ModuleApiName;
  defaultPresentation?: ListPresentation;
  board?: (input: {
    records: readonly RecordData[];
    metadata: ModuleMetadata;
    orgSlug: string;
    ownerNames: Readonly<Record<string, string>>;
    format?: FormatOptions;
  }) => RecordBoardProps;
  /** A board with rules of its own; other modules show the shared Kanban board. */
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
  /** Rows offer Call next to a phone number; it opens the Log a Call form. */
  phoneCall?: boolean;
  linkWebsite?: boolean;
  /** ISO 4217 code for currency cells of the table; plain number when omitted. */
  cellCurrencyCode?: string;
  badgeColumn?: boolean;
  /** Interim: Search box in the view menu, filtering the view rows by name (Tasks). */
  viewMenuSearch?: boolean;
  /** Fields the Sheet presentation edits in place; omitted keeps the sheet read-only. */
  inlineEditable?: (field: FieldDefinition) => boolean;
  /** Presentations of the module (see `ViewTypeSwitcher`); omitted offers all six. */
  presentations?: readonly ListPresentation[];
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
  inventory?: {
    actions: readonly ListMenuAction[];
    createItems?: readonly MenuAction[];
  };
  /**
   * Toolbar Actions menu of a screen that carries no other inventory, as the original Leads
   * list does; `inventory.actions` wins when both are given.
   */
  toolbarActions?: readonly ListMenuAction[];
  /** Create opens this dialog over the list instead of the create page (Meetings). */
  renderCreateControl?: (props: {
    orgSlug: string;
    currentUserId: string;
    items?: readonly MenuAction[];
  }) => ReactNode;
  /** Another way to create a record: an entry of the create menu that opens this window. */
  createDialog?: {
    id: string;
    labelKey: MessageKey;
    render: (close: () => void) => ReactNode;
  };
  /** Whole-list empty state (no records, no filter/search): heading, text, Create and Import. */
  emptyState?: {
    heading: string;
    text: string;
    cards?: ModuleListEmptyStateProps["cards"];
    createLabel?: string;
  };
  quickCreate?: (props: {
    orgSlug: string;
    currentUserId: string;
    onClose: () => void;
  }) => ReactNode;
}

const MAX_EXPORT_SELECTION = 500;

/**
 * The view a person chose and whose list has not opened yet. It becomes their last used view
 * only when that list opens: a sort or page change made before then cancels the move, and a
 * view stored as used anyway would open in place of the list they kept reading after a reload.
 */
let chosenView: { module: string; id: string } | null = null;

/** Panel rows that are ticked for an applied filter. */
function activeFilterItemIds(applied: AppliedListFilter, groups: readonly FilterGroup[]): string[] {
  const systemRow = (kind: "activities" | "campaigns", fallback: string) =>
    groups.flatMap((group) => group.items).find((item) => item.systemEditor === kind)?.id ??
    fallback;
  return [
    ...applied.filters.map((filter) => filter.itemId),
    ...(applied.activity ? [systemRow("activities", "Activities")] : []),
    ...(applied.campaign ? [systemRow("campaigns", "Campaigns")] : []),
    ...Object.keys(applied.systemDrafts),
    ...Object.keys(applied.relatedDrafts),
  ];
}

export interface ModuleListScreenProps {
  orgSlug: string;
  config: ModuleListScreenConfig;
  /** When omitted, the default view from `useViews` is used. */
  viewId?: string;
  /** The signed-in user; a quick-create dialog uses it as the default Host. */
  currentUserId?: string;
  /** Working week and holidays of the organization, for the Timeline presentation. */
  workCalendar?: WorkCalendar;
}

function ListNotFound() {
  return (
    <div className="p-6 text-md text-text">
      <NotFoundMessage />
    </div>
  );
}

/** The user's own default, else the view used last, else the module's ready-made default. */
function landingViewId(views: readonly ViewSummary[]): string | null {
  const used = views
    .filter((view) => view.lastUsedAt)
    .sort((a, b) => String(b.lastUsedAt).localeCompare(String(a.lastUsedAt)));
  const view =
    views.find((candidate) => candidate.userDefault) ??
    used[0] ??
    views.find((candidate) => candidate.isDefault);
  return view?.id ?? null;
}

// biome-ignore format: preserve line numbers
export function ModuleListScreen({
  orgSlug,
  config,
  viewId: routeViewId,
  currentUserId,
  workCalendar,
}: ModuleListScreenProps) {
  const viewsQuery = useViews(config.module);
  // Choosing another default must not move the list the user is reading.
  const landing = useRef<string | null>(null);
  if (!viewsQuery.data?.some((view) => view.id === landing.current))
    landing.current = landingViewId(viewsQuery.data ?? []);
  const resolvedViewId = routeViewId ?? landing.current;

  if (viewsQuery.isError) throw viewsQuery.error;
  if (viewsQuery.isLoading) {
    return <div className="module-list-page" aria-hidden="true" />;
  }
  if (!resolvedViewId) {
    return <ListNotFound />;
  }

  return (
    // biome-ignore format: preserve line numbers
    <ModuleListScreenLoaded orgSlug={orgSlug} config={config} routeViewId={routeViewId} viewId={resolvedViewId} currentUserId={currentUserId} workCalendar={workCalendar} />
  );
}

// biome-ignore format: preserve line numbers
function ModuleListScreenLoaded({
  orgSlug,
  config,
  routeViewId,
  viewId,
  currentUserId,
  workCalendar,
}: ModuleListScreenProps & { routeViewId?: string; viewId: string }) {
  const permissions = usePermissions();
  const t = useUiTranslations();
  const catalogText = useCatalogText();
  const adapter = useMetadataDisplayAdapter();
  const singularLabel = adapter.getModuleSingular(config.module, config.singularLabel);
  const pluralLabel = adapter.getModulePlural(config.module, config.pluralLabel);
  const orgFormat = useFormat();
  const [customButtons, buttonWindow] = useCustomButtons(orgSlug, config.module);
  const router = useRouter();
  const refreshModuleListData = useRefreshModuleListData(config.module);
  const searchParams = useSearchParams();
  // Leads too: the reference's Records Per Page shows 30 (research/specs/list-views.md, A4-13).
  const [storedPerPage, setStoredPerPage] = usePreference("list.per-page", LIST_PER_PAGE_DEFAULT);
  const columnWidths = useColumnWidths(config.module, viewId);
  const [wrapText, setWrapText] = usePreference(`list.wrap-text.${viewId}`, true);
  // The address reaches the screen after the stored size does. Until then the screen keeps the
  // size it had, or it would load the page being left in the new size.
  const [leftAddress, setLeftAddress] = useState<{ params: string; perPage: number } | null>(null);
  const shownPerPage =
    leftAddress?.params === searchParams.toString() ? leftAddress.perPage : storedPerPage;
  useEffect(() => {
    setLeftAddress((left) => (left?.params === searchParams.toString() ? left : null));
  }, [searchParams]);
  const searchState = useMemo(
    () => parseListSearchParams(searchParams, shownPerPage),
    [searchParams, shownPerPage],
  );
  const requestedPresentation = searchParams.get("presentation");
  const [savedPresentation, savePresentation] = usePreference(
    `list.presentation.${config.module}`,
    "",
  );
  const presentation = chosenPresentation({
    requested: requestedPresentation,
    saved: savedPresentation,
    fallback: config.defaultPresentation ?? "table",
    offered: config.presentations ?? LIST_PRESENTATIONS,
  });
  const listCanvas = useListCanvas(orgSlug, config.module, presentation === "table");
  const openSplit = presentation === "split" ? searchParams.get(SPLIT_PARAM) : null;
  const [filterOpen, setFilterOpen] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // The address owns the applied filter, so reload, back and "back to list" restore it.
  const filterKey = searchState.filter ?? null;
  const applied = useMemo(
    () => readListFilter(orgSlug, config.module, viewId, filterKey),
    [orgSlug, config.module, viewId, filterKey],
  );
  const appliedCriteria = useMemo(
    () =>
      panelFiltersToCriteria(
        applied.filters.map((row) => ({
          field: row.itemId,
          operatorId: row.operatorId,
          value: row.value,
          daysUnit: row.daysUnit,
        })),
      ),
    [applied],
  );
  const appliedItemIds = () => activeFilterItemIds(applied, config.filterGroups);
  const [filterSelection, setFilterSelection] = useState<string[]>(appliedItemIds);
  // Bumped when the filter changes from outside the panel, to seed its editors again.
  const [panelSeed, setPanelSeed] = useState(0);
  const panelFilterKey = useRef(filterKey);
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
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [changeOwnerOpen, setChangeOwnerOpen] = useState(false);
  const [territoriesOpen, setTerritoriesOpen] = useState(false);
  const [selectionTagsOpen, setSelectionTagsOpen] = useState(false);
  const [dedupOpen, setDedupOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportSelected, setExportSelected] = useState<string[] | undefined>(undefined);
  const [campaignsOpen, setCampaignsOpen] = useState(false);
  // The records chosen when the dialog was opened: the selection may be reset while it loads.
  const [basisIds, setBasisIds] = useState<string[] | null>(null);
  const [mergeIds, setMergeIds] = useState<string[] | null>(null);
  const privacyModule = usePrivacyModule(orgSlug, config.module);
  const [enrollCadenceOpen, setEnrollCadenceOpen] = useState(false);
  const [createTasksOpen, setCreateTasksOpen] = useState(false);
  const [massConvertOpen, setMassConvertOpen] = useState(false);
  const [macrosOpen, setMacrosOpen] = useState(false);
  const [massMailOpen, setMassMailOpen] = useState(false);
  const campaignsModule =
    config.module === "Leads" || config.module === "Contacts" ? config.module : null;
  const deleteRecords = useDeleteRecords(config.module);

  const viewsQuery = useViews(config.module);
  const moduleQuery = useModule(config.module);
  // The field exists only while territory management is on and for who may see it.
  const territoryField = territoryFieldIn(moduleQuery.data?.fields ?? []);
  // The organization named the first field of a module it made.
  const linkFieldLabel = adapter.getFieldLabel(config.module, {
    apiName: config.linkField,
    label:
      (isMadeModule(config.module) &&
        moduleQuery.data?.fields.find((field) => field.apiName === config.linkField)?.label) ||
      config.linkFieldLabel,
  });
  const viewQuery = useView(config.module, viewId);
  const users = useUsers();
  const view = viewQuery.data;
  const changeViewState = useChangeViewState(config.module);
  // Only a view somebody chose becomes their last used one; opening a page stores nothing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: marked once, when the chosen list opens
  useEffect(() => {
    if (chosenView?.module !== config.module || chosenView.id !== routeViewId) return;
    chosenView = null;
    changeViewState?.(routeViewId, { used: true });
  }, [routeViewId]);
  const openView = async (id: string) => {
    const name = shownViews.find((item) => item.id === id)?.name ?? "";
    if (!(await scripts.mayOpen({ id, name }))) return;
    chosenView = { module: config.module, id };
    const params = new URLSearchParams();
    if (requestedPresentation) params.set("presentation", presentation);
    router.push(withSearchParams(config.paths.customList(orgSlug, config.module, id), params));
  };
  const [columnsOpen, setColumnsOpen] = useState(false);
  // The person's own column choice for this view, as comma-separated field names.
  const [savedColumns, setSavedColumns] = usePreference(`list.columns.${viewId}`, "");
  const sortedByName = ["Campaigns", "Cases", "Solutions"].includes(config.module);
  const shownViews = (viewsQuery.data ?? [])
    .map((item) => ({ ...item, name: builtInViewLabel(item, config.pluralLabel, pluralLabel, t) }))
    .sort((a, b) => (sortedByName ? a.name.localeCompare(b.name, adapter.language) : 0));
  const [pinnedIds, setPinnedIds] = usePreference(
    `list.pinned.${config.module}`,
    (config.pinnedViews ?? [])
      .flatMap((name) => viewsQuery.data?.find((view) => view.name === name)?.id ?? [])
      .join(","),
  );
  const pinned = pinnedIds ? pinnedIds.split(",") : [];
  const viewActions = useViewActions({
    config,
    orgSlug,
    viewId,
    views: shownViews,
    fields: moduleQuery.data?.fields,
    manage: permissions?.tools.manageViews ?? true,
    pinned,
    onPinnedChange: (ids) => setPinnedIds(ids.join(",")),
    onOpen: openView,
    onColumns: () => setColumnsOpen(true),
    // The new definition decides the columns again.
    onSaved: (id) => {
      if (id === viewId) setSavedColumns("");
    },
  });
  const columnApiNames = useMemo(
    () => (savedColumns ? savedColumns.split(",") : (view?.columns ?? [])),
    [savedColumns, view?.columns],
  );
  const sortFields = useMemo(() => {
    const fields = moduleQuery.data?.fields ?? [];
    const shown = new Map(fields.map((field) => [field.apiName, field]));
    return resolveSortFieldLabels(config, fields).map(({ apiName, label }) => ({
      apiName,
      label:
        apiName === config.linkField
          ? linkFieldLabel
          : adapter.getFieldLabel(config.module, shown.get(apiName) ?? { apiName, label }),
    }));
  }, [adapter, config, moduleQuery.data?.fields, linkFieldLabel]);
  const eligibleSortFields = useMemo(
    () => new Set(sortFields.map((field) => field.apiName)),
    [sortFields],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: only a view change resets the panel
  useEffect(() => {
    if (priorViewId.current === viewId) return;
    priorViewId.current = viewId;
    panelFilterKey.current = filterKey;
    setFilterSelection(appliedItemIds());
    setFilterApplyError(null);
    setSelectedIds([]);
    setAcceptedListSnapshot(null);
  }, [viewId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only an address change seeds the panel
  useEffect(() => {
    if (panelFilterKey.current === filterKey) return;
    panelFilterKey.current = filterKey;
    setFilterSelection(appliedItemIds());
    setFilterApplyError(null);
    setSelectedIds([]);
    setPanelSeed((seed) => seed + 1);
  }, [filterKey]);

  /** Panel criteria and the header's first-letter choice restrict the list together (Interim). */
  const listCriteria = useMemo(
    () =>
      combineCriteriaAnd([
        appliedCriteria,
        firstLetterCriteria(config.linkField, applied.letter),
        applied.territories && territoryField
          ? { field: territoryField, comparator: "equal", value: applied.territories }
          : undefined,
      ]),
    [appliedCriteria, config.linkField, applied.letter, applied.territories, territoryField],
  );
  // Read for the mark of locked rows; it is no column.
  const lockable = isLockable(moduleQuery.data?.fields ?? []);
  const dependencies = useMemo(() => {
    const names = new Set(moduleQuery.data?.fields.map(({ apiName }) => apiName));
    return moduleQuery.data?.fieldDependencies?.filter(({ parent }) => names.has(parent));
  }, [moduleQuery.data]);
  const listQuery = useMemo(() => {
    if (columnApiNames.length === 0) return null;
    // Row presentation may need a field that is not a visible column.
    const queryFields = [
      ...new Set([
        ...columnApiNames,
        ...(config.allDayField ? [config.allDayField] : []),
        ...(lockable ? [LOCK_FIELD] : []),
        // What the mass update may offer depends on these.
        ...(dependencies?.map(({ parent }) => parent) ?? []),
        ...(listCanvas.active ? [config.linkField, ...listCanvas.fields] : []),
      ]),
    ];
    const base = listQueryFromSearchState(viewId, queryFields, searchState, eligibleSortFields);
    return {
      ...base,
      ...(listCriteria ? { filters: listCriteria } : {}),
      ...(applied.activity ? { activityFilter: applied.activity } : {}),
      ...(applied.campaign ? { campaignFilter: applied.campaign } : {}),
      ...(applied.system ? { systemFilters: applied.system } : {}),
      ...(applied.related ? { relatedModules: applied.related } : {}),
      ...(isActivityParent(config.module) ? { includeActivitySummary: true } : {}),
    };
  }, [
    applied,
    columnApiNames,
    config.allDayField,
    config.module,
    lockable,
    dependencies,
    config.linkField,
    listCanvas.active,
    listCanvas.fields,
    eligibleSortFields,
    listCriteria,
    searchState,
    viewId,
  ]);

  const countQuery = useMemo(
    () => ({
      viewId,
      ...(listCriteria ? { filters: listCriteria } : {}),
      ...(applied.activity ? { activityFilter: applied.activity } : {}),
      ...(applied.campaign ? { campaignFilter: applied.campaign } : {}),
      ...(applied.system ? { systemFilters: applied.system } : {}),
      ...(applied.related ? { relatedModules: applied.related } : {}),
    }),
    [
      applied,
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

  const seesCadences = permissions?.features.cadences.view !== false;
  const filterGroups = useMemo(
    () =>
      effectiveFilterGroups(config.filterGroups, adaptedFields, config.linkField, linkFieldLabel, {
        users: users.data?.map((user) => ({ id: user.userId, label: user.name })),
        currencyCode: homeCurrencyCode(orgFormat),
      }).map((group) =>
        seesCadences
          ? group
          : { ...group, items: group.items.filter((item) => item.systemEditor !== "cadences") },
      ),
    [
      seesCadences,
      config.filterGroups,
      config.linkField,
      orgFormat,
      linkFieldLabel,
      adaptedFields,
      users.data,
    ],
  );

  const massUpdateFields = useMemo(
    () =>
      moduleQuery.data
        ? massUpdateFieldsInLayoutOrder(moduleQuery.data).map((field) =>
            adapter.adaptField(config.module, field),
          )
        : [],
    [adapter, config.module, moduleQuery.data],
  );

  const hasTerritories = territoryField !== undefined;

  const hasDealTeams =
    moduleQuery.data?.fields.some(({ apiName }) => apiName === DEAL_TEAM_FIELD) ?? false;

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
    if (requestedPresentation) params.set("presentation", presentation);
    if (openSplit) params.set(SPLIT_PARAM, openSplit);
    return withSearchParams(listBasePath, params);
  }, [listBasePath, searchState, requestedPresentation, presentation, openSplit]);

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

  const scripts = useListScripts({
    orgSlug,
    module: config.module,
    userId: currentUserId,
    view,
    columns,
    records: listQuery && !list.isPlaceholderData ? list.data?.records : undefined,
  });

  /**
   * The list state for an action to build on. After a change the address is ahead of the last
   * render for a moment; starting from the rendered state would bring back what was just removed.
   */
  function addressState(): ListSearchState {
    return window.location.pathname === listBasePath
      ? parseListSearchParams(new URLSearchParams(window.location.search), storedPerPage)
      : searchState;
  }

  function addressFilter(): AppliedListFilter {
    return readListFilter(orgSlug, config.module, viewId, addressState().filter ?? null);
  }

  function navigate(next: ListSearchState) {
    if (!listBasePath) return;
    chosenView = null;
    const params = searchParamsFromListState(next);
    if (requestedPresentation) params.set("presentation", presentation);
    if (openSplit) params.set(SPLIT_PARAM, openSplit);
    const href = withSearchParams(listBasePath, params);
    // The page reads the address in the browser. Staying on it needs no server round trip, during
    // which the rows of the previous filter, sort or page would still be there to click.
    if (window.location.pathname === new URL(href, window.location.href).pathname)
      window.history.pushState(null, "", href);
    else router.push(href);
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
    navigate({ ...addressState(), page: LIST_PAGE_DEFAULT, perPage: next });
    const shown = searchParams.toString();
    const leaving = new URLSearchParams(window.location.search).toString() !== shown;
    setLeftAddress(leaving ? { params: shown, perPage: storedPerPage } : null);
    setStoredPerPage(next);
  }

  /**
   * Column header options write the same address keys as the Sort popover's Apply, and start
   * the new sort on page 1. The Sort popover keeps the open page (MEP-77 behaviour).
   */
  function applyColumnSort(next: SortSpec) {
    navigate({
      ...addressState(),
      page: LIST_PAGE_DEFAULT,
      sortBy: next.field,
      sortOrder: next.order,
    });
  }

  function refreshView() {
    setSelectedIds([]);
    refreshModuleListData();
  }

  /** Stores the new filter and moves to its address, starting on page 1. */
  function applyListFilter(next: AppliedListFilter) {
    const key = writeListFilter(orgSlug, config.module, viewId, next);
    panelFilterKey.current = key;
    setFilterApplyError(null);
    setSelectedIds([]);
    const current = addressState();
    if (key !== (current.filter ?? null) || current.page !== LIST_PAGE_DEFAULT) {
      navigate({ ...current, page: LIST_PAGE_DEFAULT, filter: key });
    }
  }

  function applyPanelFilters(
    filters: AppliedFilter[],
    activityFilter?: ActivityFilterValue | null,
    campaignFilter?: CampaignFilterValue | null,
    systemFilters?: SystemFiltersValue | null,
    systemDrafts?: Record<string, SystemFilterDraft>,
    relatedModules?: RelatedModuleFilter[] | null,
    relatedDrafts?: Record<string, RelatedModuleDraft>,
  ) {
    applyListFilter({
      filters,
      activity: activityFilter ?? null,
      campaign: campaignFilter ?? null,
      system: systemFilters ?? null,
      systemDrafts: systemDrafts ?? {},
      related: relatedModules ?? null,
      relatedDrafts: relatedDrafts ?? {},
      letter: addressFilter().letter,
      territories: addressFilter().territories,
    });
  }

  function clearPanelFilters() {
    const { letter, territories } = addressFilter();
    applyListFilter({ ...NO_LIST_FILTER, letter, territories });
  }

  function handleFilterSelectionChange(next: string[]) {
    setFilterSelection(next);
    if (next.length === 0 && hasPanelFilter(addressFilter())) clearPanelFilters();
  }

  function handleFilterClear() {
    if (!hasPanelFilter(addressFilter())) clearPanelFilters();
  }

  /**
   * The header's letter choice is a criterion of its own; the panel keeps what it applied.
   * A new choice starts on page 1 and drops row selection, like applying a panel filter.
   */
  function applyLetter(letter: string | null) {
    applyListFilter({ ...addressFilter(), letter });
  }

  function clearSelection() {
    setSelectedIds([]);
  }

  function changePresentation(next: ListPresentation, canvasId = "") {
    const params = searchParamsFromListState(searchState);
    params.set("presentation", next);
    setSelectedIds([]);
    savePresentation(next);
    listCanvas.save(canvasId);
    router.push(withSearchParams(listBasePath, params));
  }

  const canvasRecordHref = (id: string) => config.paths.record(orgSlug, config.module, id);
  const appliedSort = appliedSortFromState(searchState, eligibleSortFields);
  const emptyMessage = t("records.list.emptyModule", { plural: pluralLabel });
  const initialLoading =
    listCanvas.pending ||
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
    hasPanelFilter(applied) || applied.letter !== null || applied.territories !== null;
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
  // A board shows records of every column and a split view those of every part, not of one page.
  const manyPages = presentation === "board" || presentation === "split";
  const pageSelectedIds =
    manyPages ? selectedIds : selectedIds.filter((id) => pageRecordIds.has(id));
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
      const deletedAllOnPage = !manyPages && ids.length === records.length;
      clearSelection();
      if (deletedAllOnPage && page > 1) {
        navigate({ ...searchState, page: page - 1 });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : t("records.detail.deleteFailed");
      setDeleteError(message);
      throw error;
    }
  }

  /** Module 6 interim print page: hands the current query over and opens the print route. */
  function openPrintDefaultView() {
    if (!listQuery) return;
    writePrintListQuery(orgSlug, config.module, { ...listQuery, fields: columnApiNames });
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
    if (action === "sheet") {
      changePresentation("sheet");
      return;
    }
    if (action === "mass-email") {
      router.push(moduleMassEmailPath(orgSlug, config.module));
      return;
    }
    if (action === "client-script" || action === "assignment-rules") {
      // The settings page leads back to this list as the person left it.
      rememberSettingsReturn(orgSlug, {
        name: pluralLabel,
        href: `${window.location.pathname}${window.location.search}`,
      });
      const settings = `/crm/${encodeURIComponent(orgSlug)}/settings`;
      router.push(
        action === "assignment-rules"
          ? `${settings}/assignment-rules?module=${encodeURIComponent(config.module)}`
          : `${settings}/client-script?create=1&module=${encodeURIComponent(config.module)}&page=list`,
      );
      return;
    }
    if (action === "approve") {
      router.push(moduleSubmissionsPath(orgSlug, config.module));
      return;
    }
    openSelectedMassAction(action);
  }

  /**
   * These rows work on ticked records, but the toolbar is replaced by the selection bar as soon
   * as a record is ticked. So they tell where to find the action instead of doing nothing.
   */
  function openSelectedMassAction(action: string) {
    const labels: Record<string, string> = {
      "mass-transfer": t("records.actions.changeOwner"),
      "mass-update": t("records.list.massUpdate"),
      "mass-delete": t("common.actions.delete"),
      "mass-convert": t("records.chrome.massConvert"),
      campaigns: t("records.chrome.addCampaigns"),
    };
    const label = labels[action];
    if (!label) return;
    toast({
      variant: "info",
      title: t("records.bulk.selectFirst"),
      message: t("records.bulk.selectFirstHelp", { action: label }),
    });
  }

  const deleteTitle =
    pageSelectedIds.length === 1
      ? t("records.actions.delete", { module: singularLabel })
      : t("records.actions.delete", { module: pluralLabel });
  const selectedRecord = records.find((record) => record.id === pageSelectedIds[0]);
  const selectedName = String(selectedRecord?.fields[config.linkField] || pageSelectedIds[0]);
  const deleteMessage =
    pageSelectedIds.length === 1
      ? t("records.list.deleteSingle", { name: selectedName })
      : t("records.list.deleteMultiple", {
          count: pageSelectedIds.length,
          module: pluralLabel,
        });

  const previousState: ListSearchState = { ...searchState, page: Math.max(1, page - 1) };
  const nextState: ListSearchState = { ...searchState, page: page + 1 };

  const previousParams = searchParamsFromListState(previousState);
  const nextParams = searchParamsFromListState(nextState);
  if (requestedPresentation) {
    previousParams.set("presentation", presentation);
    nextParams.set("presentation", presentation);
  }
  const boardProps =
    presentation === "board" && config.board && !config.boardComponent && moduleQuery.data
      ? config.board({
          records,
          metadata: moduleQuery.data,
          orgSlug,
          ownerNames,
          format: orgFormat,
        })
      : null;
  const boardToolbar = config.boardToolbar ??
    boardProps?.toolbar ?? <KanbanToolbar module={config.module} linkField={config.linkField} />;
  const BoardComponent = config.boardComponent ?? ModuleBoard;
  const previousHref =
    page > 1 && listBasePath ? withSearchParams(listBasePath, previousParams) : null;
  const nextHref = moreRecords && listBasePath ? withSearchParams(listBasePath, nextParams) : null;

  const footer = {
    total,
    page,
    pageSize: perPage,
    recordCount: records.length,
    moreRecords,
    previousHref,
    nextHref,
  };

  // ADR 0017 §8: hidden, not disabled. No provider (isolated tests) = nothing gated.
  const flags = permissions?.modules[config.module];
  const allow = {
    create: flags ? flags.create : true,
    edit: flags ? flags.edit : true,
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
    massEmail:
      hasMassMail(config.module) &&
      (flags?.massEmail ?? true) &&
      moduleQuery.data?.fields.some(({ dataType }) => dataType === "email") !== false,
    convert: flags ? flags.convert : true,
    createTask: permissions?.modules.Tasks?.create ?? true,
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
    (id !== "mass-convert" || allow.convert) &&
    (id !== "mass-email" || !hasMassMail(config.module) || allow.massEmail) &&
    (id !== "drafts" || allow.create);
  /** The rows that lead to a settings page are open to whoever may use that page. */
  const setupTarget = (id: string) => {
    const may =
      id === "client-script"
        ? !permissions || permissions.profile.kind === "administrator"
        : id === "assignment-rules"
          ? !permissions || permissions.admin.manageAutomation
          : null;
    if (may === null) return {};
    return {
      laterModule: undefined,
      ...(may ? {} : { unavailableReason: t("recordTools.page.noRight") }),
    };
  };
  const toolbarActions = (config.inventory?.actions ?? config.toolbarActions)?.filter(
    (item) => toolbarActionAllowed(item.id) && !(item.tableOnly && presentation === "board"),
  );
  const transferModule = isTransferModule(config.module) ? config.module : null;
  const exportSelectedTooLarge = pageSelectedIds.length > MAX_EXPORT_SELECTION;
  const isStandardCreate = config.createLabel === `Create ${config.singularLabel}`;
  const createLabel = isStandardCreate
    ? t("records.actions.create", { module: singularLabel })
    : config.createLabel;
  const viewSettings = (
    <ViewSettingsMenu
      onManageColumns={() => setColumnsOpen(true)}
      onResetColumnSize={columnWidths.reset}
      perPage={searchState.perPage}
      onPerPageChange={changePerPage}
      wrapText={wrapText}
      onWrapTextChange={setWrapText}
    />
  );
  /** What a board or split view needs to read the records of the list by itself. */
  const scopedProps = {
    linkField: config.linkField,
    createLabel,
    createHref: config.paths.create(orgSlug, config.module),
    recordHref: (id: string) => config.paths.record(orgSlug, config.module, id),
    onExit: () => changePresentation("table"),
    orgSlug,
    ownerNames,
    viewId,
    filters: listCriteria,
    search: searchParams.get("search") ?? undefined,
    sort: appliedSort ?? undefined,
    conditions: {
      ...(applied.activity ? { activityFilter: applied.activity } : {}),
      ...(applied.campaign ? { campaignFilter: applied.campaign } : {}),
      ...(applied.system ? { systemFilters: applied.system } : {}),
      ...(applied.related ? { relatedModules: applied.related } : {}),
    },
  };
  const isStandardFilterTitle = config.filterTitle === `Filter ${config.pluralLabel} by`;
  const filterTitle = isStandardFilterTitle
    ? t("records.filter.filterBy", { plural: pluralLabel })
    : config.filterTitle;
  const importItemKey = config.pluralLabel.replaceAll(" ", "_");
  const mayImport = transferModule !== null && allow.import;
  // The reference puts the image row first; it is missing on Leads.
  const createItems: readonly MenuAction[] = [
    ...(allow.create && config.module !== "Leads"
      ? [
          {
            id: "create-from-image",
            label: t("records.chrome.createFromImage"),
            unavailableReason: t("records.chrome.createFromImageUnavailable"),
            onAction: () => {},
          },
        ]
      : []),
    ...(mayImport
      ? [
          {
            id: "import",
            label: Object.hasOwn(english.records.transfer.importItem, importItemKey)
              ? t(`records.transfer.importItem.${importItemKey}` as MessageKey)
              : t("records.transfer.title", { module: pluralLabel }),
            onAction: () => router.push(moduleImportPath(orgSlug, config.module)),
          },
        ]
      : []),
    ...(allow.create && config.createDialog
      ? [
          {
            id: config.createDialog.id,
            label: t(config.createDialog.labelKey),
            onAction: () => setCreateDialogOpen(true),
          },
        ]
      : []),
    ...(config.inventory?.createItems ?? []).filter((item) => item.id !== "import"),
    ...(mayImport &&
    (permissions?.features.notes.create ?? true) &&
    isNoteParent(config.module)
      ? [
          {
            id: "import-notes",
            label: t("records.transfer.importItem.Notes"),
            onAction: () => router.push(notesImportPath(orgSlug, config.module)),
          },
        ]
      : []),
  ];
  const isLeads = config.module === "Leads";
  const isPerson = isLeads || config.module === "Contacts";
  const isActivity = ["Tasks", "Events", "Calls"].includes(config.module);
  const notAvailable = (id: string, label: string): MenuAction => ({
    id,
    label,
    unavailableReason: t("records.bulk.notAvailable"),
    onAction: () => {},
  });
  // Only rows that fit the module and the profile are drawn; `false` leaves a row out.
  const selectionActions = [
    hasMacros(config.module) && {
      id: "run-macro",
      label: t("records.chrome.runMacro"),
      onAction: () => setMacrosOpen(true),
    },
    !isActivity &&
      allow.createTask && {
        id: "create-task",
        label: t("records.bulk.createTask"),
        onAction: () => setCreateTasksOpen(true),
      },
    ownerField &&
      allow.changeOwner && {
        id: "change-owner",
        label: t("records.actions.changeOwner"),
        onAction: () => setChangeOwnerOpen(true),
      },
    hasTerritories &&
      allow.edit && {
        id: "territories",
        label: t("territories.assignTitle"),
        onAction: () => setTerritoriesOpen(true),
      },
    ["Leads", "Contacts", "Accounts", "Deals"].includes(config.module) &&
      allow.enrollCadence && {
        id: "cadences",
        label: t("metadata.relatedLists.cadences"),
        onAction: () => setEnrollCadenceOpen(true),
      },
    isPerson && {
      id: "add-to-campaigns",
      label: t("records.chrome.addCampaigns"),
      onAction: () => setCampaignsOpen(true),
    },
    isPerson && notAvailable("print-mailing-labels", t("recordUi.list.printMailingLabels")),
    notAvailable("print-using-canvas", t("records.chrome.printCanvas")),
    isMergeModule(config.module) &&
      allow.print && {
        id: "mail-merge",
        label: t("records.chrome.mailMerge"),
        unavailableReason:
          pageSelectedIds.length > MERGE_MAX_RECORDS
            ? t("inventoryTemplates.merge.tooMany", { max: MERGE_MAX_RECORDS })
            : pageSelectedIds.length > 1 && !allow.export
              ? t("inventoryTemplates.merge.needsExport")
              : undefined,
        onAction: () => setMergeIds([...pageSelectedIds]),
      },
    isLeads &&
      allow.convert && {
        id: "mass-convert",
        label: t("records.chrome.massConvert"),
        onAction: () => setMassConvertOpen(true),
      },
    allow.delete &&
      allow.massDelete && {
        id: "delete",
        label: t("common.actions.delete"),
        onAction: openDeleteDialog,
      },
    privacyModule &&
      (flags?.edit ?? true) && {
        id: "processing-basis",
        label: t("compliance.basis.mass"),
        onAction: () => setBasisIds([...pageSelectedIds]),
      },
    transferModule &&
      allow.export && {
        id: "export-selected",
        label: exportSelectedTooLarge
          ? t("records.transfer.exportSelectedMax", { max: MAX_EXPORT_SELECTION })
          : t("records.transfer.exportSelected"),
        isDisabled: exportSelectedTooLarge,
        onAction: () => {
          setExportSelected([...pageSelectedIds]);
          setExportOpen(true);
        },
      },
    ...customButtons.at("mass").map((button) => ({
      id: button.id,
      label: button.name,
      unavailableReason:
        pageSelectedIds.length > MAX_BUTTON_RECORDS
          ? t("customActions.buttons.tooMany", { max: MAX_BUTTON_RECORDS })
          : undefined,
      onAction: () => customButtons.press(button, { recordIds: pageSelectedIds }),
    })),
  ].filter((action): action is MenuAction => Boolean(action));
  return (
    <div
      className="module-list-page"
      data-list-variant={config.listVariant}
      data-list-module={config.listVariant ? config.module : undefined}
    >
      <ViewTabStrip
        viewName={builtInViewLabel(view, config.pluralLabel, pluralLabel, t)}
        views={shownViews}
        pinnedViews={pinned}
        searchable={config.module === "Leads" || config.viewMenuSearch}
        onViewChange={openView}
        hideViewManagement={!allow.manageViews}
        viewId={viewId}
        {...viewActions.actions}
      />
      {scripts.notices}
      {selectionActive && ["table", "board", "split", "sheet"].includes(presentation) ? (
        <SelectionBar
          onTags={allow.tags ? () => setSelectionTagsOpen(true) : undefined}
          selectedCount={pageSelectedIds.length}
          onClear={clearSelection}
          onSendEmail={allow.massEmail ? () => setMassMailOpen(true) : undefined}
          hideSendEmail={hasMassMail(config.module) && !allow.massEmail}
          onMassUpdate={massUpdateFields.length > 0 && allow.massUpdate ? () => setMassUpdateOpen(true) : undefined}
          actions={selectionActions}
        />
      ) : (
        <ListCanvasContext.Provider
          value={{ ...listCanvas, choose: (id) => changePresentation("table", id ?? "") }}
        >
        <ListToolbar
          extraActions={
            <>
              {hasTerritories && (
                <TerritoryMenu
                  module={config.module}
                  chosen={applied.territories}
                  onChange={(territories) => applyListFilter({ ...addressFilter(), territories })}
                />
              )}
              <ButtonRow
                buttons={customButtons.at("list")}
                size="listToolbar"
                onPress={(button) => customButtons.press(button, { recordIds: [] })}
              />
            </>
          }
          presentations={config.presentations}
          actionsMenuWidth={config.actionsMenuWidth}
          presentation={presentation}
          onPresentationChange={changePresentation}
          filterOpen={filterOpen}
          onFilterChange={(open) => {
            setFilterSelection(appliedItemIds());
            setFilterOpen(open);
          }}
          onRefresh={presentation === "board" ? undefined : refreshView}
          fields={sortFields}
          sortDisabled={presentation === "chart"}
          sort={appliedSort}
          onSortApply={(next: SortSpec | null) => {
            navigate({
              ...addressState(),
              sortBy: next?.field ?? null,
              sortOrder: next?.order ?? null,
            });
          }}
          actions={toolbarActions?.map((item) => ({
            ...item,
            onAction: () => openToolbarAction(item.id),
            ...setupTarget(item.id),
            // Without a second way to print, the row itself opens the print page.
            ...(item.id === "print" && !item.submenu && supportsPrint(config.module)
              ? { submenuIndicator: false, onAction: openPrintDefaultView }
              : {}),
            ...(item.id === "print" && item.submenu && supportsPrint(config.module)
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
            moreLaterModule: config.inventory && transferModule === null ? "M6" : undefined,
          }}
        />
        </ListCanvasContext.Provider>
      )}
      {presentation === "board" ? (
        <div className="module-list-board-toolbar">{boardToolbar}</div>
      ) : null}
      {presentation === "split" ? (
        <div className="module-list-board-toolbar">
          <SplitToolbar
            module={config.module}
            fields={adaptedFields}
            initialColumns={columnApiNames}
          />
        </div>
      ) : null}
      {buttonWindow}
      {createDialogOpen ? config.createDialog?.render(() => setCreateDialogOpen(false)) : null}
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
          records={records.filter(({ id }) => pageSelectedIds.includes(id))}
          dependencies={dependencies}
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
          ownerField={adapter.adaptField(config.module, ownerField)}
          users={ownerOptions}
          asksForTeam={hasDealTeams && (permissions?.tools.manageDealTeam ?? true)}
          onSuccess={clearSelection}
        />
      ) : null}
      {territoriesOpen ? (
        <AssignTerritoriesDialog
          module={config.module}
          recordIds={pageSelectedIds}
          onClose={() => setTerritoriesOpen(false)}
          onDone={() => {
            setTerritoriesOpen(false);
            clearSelection();
          }}
        />
      ) : null}
      {createTasksOpen ? (
        <CreateTasksDialog
          module={config.module}
          recordIds={pageSelectedIds}
          onClose={() => setCreateTasksOpen(false)}
          onDone={() => {
            setCreateTasksOpen(false);
            clearSelection();
          }}
        />
      ) : null}
      {macrosOpen ? (
        <MacroDialog
          orgSlug={orgSlug}
          module={config.module}
          recordIds={pageSelectedIds}
          onClose={() => setMacrosOpen(false)}
        />
      ) : null}
      {massMailOpen ? (
        <CreateMassMailDialog
          orgSlug={orgSlug}
          module={config.module}
          plural={config.pluralLabel}
          ids={pageSelectedIds}
          onClose={() => setMassMailOpen(false)}
          onCreated={(message) => {
            setMassMailOpen(false);
            clearSelection();
            toast({ variant: "success", title: message });
          }}
        />
      ) : null}
      {massConvertOpen ? (
        <MassConvertDialog
          leadIds={pageSelectedIds}
          onClose={() => setMassConvertOpen(false)}
          onDone={() => {
            setMassConvertOpen(false);
            clearSelection();
          }}
        />
      ) : null}
      {mergeIds ? (
        <MergeDialog
          orgSlug={orgSlug}
          module={config.module}
          recordIds={mergeIds}
          onClose={() => setMergeIds(null)}
        />
      ) : null}
      {basisIds ? (
        <MassBasisDialog
          orgSlug={orgSlug}
          module={config.module}
          ids={basisIds}
          onClose={() => setBasisIds(null)}
          onSaved={() => {
            setBasisIds(null);
            clearSelection();
            toast({ variant: "success", title: t("compliance.basis.done") });
          }}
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
          details={<DeleteNote module={config.module} ids={pageSelectedIds} />}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          busy={deleteRecords.isPending}
          errorMessage={deleteError}
          onConfirm={confirmDelete}
        />
      ) : null}
      {viewActions.dialogs}
      {columnsOpen && moduleQuery.data ? (
        <ManageColumnsDialog
          isOpen
          onClose={() => setColumnsOpen(false)}
          moduleLabel={pluralLabel}
          allFields={adaptedFields.flatMap((field) =>
            field.views.view
              ? [field.apiName === config.linkField ? { ...field, label: linkFieldLabel } : field]
              : [],
          )}
          selectedColumns={columns.map((field) => field.apiName)}
          onSave={(names) => setSavedColumns(names.join(","))}
        />
      ) : null}
      {isWebformUsageSupported(config.module) ? (
        <WaitingSubmissionsNotice module={config.module} />
      ) : null}
      <div className="module-list-body">
        {filterOpen ? (
          <FilterPanel
            key={`${viewId}:${panelSeed}`}
            timeZone={orgFormat.timeZone}
            title={filterTitle}
            searchLabel={t("records.filter.searchChoices")}
            searchPlaceholder={t("common.actions.search")}
            groups={filterGroups}
            initialFilters={applied.filters}
            initialActivityFilter={applied.activity}
            initialCampaignFilter={applied.campaign}
            initialSystemDrafts={applied.systemDrafts}
            initialRelatedDrafts={applied.relatedDrafts}
            userOptions={users.data?.map((user) => ({ id: user.userId, label: user.name }))}
            selectedIds={filterSelection}
            onSelectionChange={handleFilterSelectionChange}
            applyErrorMessage={filterApplyError}
            onApply={applyPanelFilters}
            onClear={handleFilterClear}
          />
        ) : null}
        <div className="module-list-table-host">
          {boardProps ? (
            <RecordBoard {...boardProps} toolbar={undefined} />
          ) : presentation === "board" && moduleQuery.data ? (
            <BoardComponent
              metadata={{ ...moduleQuery.data, fields: adaptedFields }}
              {...scopedProps}
              perPage={searchState.perPage}
              selection={{ ids: selectedIds, onChange: setSelectedIds }}
            />
          ) : presentation === "chart" ? (
            <ChartView
              module={config.module}
              label={pluralLabel}
              fields={adaptedFields}
              query={countQuery}
              ownerNames={ownerNames}
            />
          ) : presentation === "timeline" ? (
            <TimelineView
              module={config.module}
              label={pluralLabel}
              fields={adaptedFields}
              query={listQuery}
              linkField={config.linkField}
              linkFieldLabel={linkFieldLabel}
              recordHref={(id) => config.paths.record(orgSlug, config.module, id)}
              ownerNames={ownerNames}
              workCalendar={workCalendar}
              footer={footer}
            />
          ) : config.emptyState && records.length === 0 && total === 0 && !hasActiveFilter && !searchParams.get("search") ? (
            <ModuleListEmptyState
              heading={catalogText(config.emptyState.heading)}
              text={catalogText(config.emptyState.text)}
              cards={config.emptyState.cards?.map((card) => ({
                ...card,
                heading: catalogText(card.heading),
                text: catalogText(card.text),
              }))}
              createLabel={
                config.emptyState.createLabel && catalogText(config.emptyState.createLabel)
              }
              onCreate={() => router.push(config.paths.create(orgSlug, config.module))}
              onImport={() => router.push(moduleImportPath(orgSlug, config.module))}
            />
          ) : presentation === "sheet" ? (
            <SheetView
              // Another page, order or filter starts at its first cell.
              key={searchParams.toString()}
              module={config.module}
              label={pluralLabel}
              columns={columns}
              records={records}
              linkField={config.linkField}
              linkFieldLabel={linkFieldLabel}
              recordHref={(id) => config.paths.record(orgSlug, config.module, id)}
              inlineEditable={config.inlineEditable ?? (() => false)}
              users={ownerOptions}
              ownerNames={ownerNames}
              format={orgFormat}
              emptyMessage={emptyMessage}
              footer={footer}
              selection={{ ids: pageSelectedIds, onChange: setSelectedIds }}
              settings={viewSettings}
              create={
                allow.create
                  ? {
                      label: singularLabel,
                      ...(config.quickCreate
                        ? { onPress: () => setQuickCreateOpen(true) }
                        : { href: config.paths.create(orgSlug, config.module) }),
                    }
                  : undefined
              }
            />
          ) : presentation === "split" && moduleQuery.data ? (
            <SplitView
              {...scopedProps}
              metadata={{ ...moduleQuery.data, fields: adaptedFields }}
              columns={columnApiNames}
              selection={{ ids: selectedIds, onChange: setSelectedIds }}
            />
          ) : listCanvas.active && moduleQuery.data ? (
            <CanvasListView
              label={pluralLabel}
              design={listCanvas.active}
              fields={adaptedFields}
              records={records}
              linkField={config.linkField}
              recordHref={canvasRecordHref}
              selectedIds={pageSelectedIds}
              onSelectedIdsChange={setSelectedIds}
              ownerNames={ownerNames}
              format={orgFormat}
              emptyMessage={emptyMessage}
              footer={footer}
            />
          ) : (
<PlacedButtonsProvider value={customButtons}>
            <RecordTable
              laterInventory={Boolean(config.inventory)}
              badgeColumn={
                (config.badgeColumn ?? true) ||
                Object.keys(listPage.activitySummaries ?? {}).length > 0
              }
              activitySummaries={listPage.activitySummaries}
              shared={listPage.shared}
              activityHref={(activity) =>
                moduleRecordPath(orgSlug, activityModule(activity.kind), activity.activityId)
              }
              columnWidths={columnWidths.widths}
              onColumnResize={columnWidths.resize}
              phoneCallModule={config.phoneCall ? config.module : undefined}
              linkWebsite={config.linkWebsite}
              numericDates={config.listVariant === "activities"}
              module={config.module}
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
              alphabet={{ value: applied.letter, onChange: applyLetter }}
              wrapText={wrapText}
              emptyMessage={emptyMessage}
              emptyContent={
                config.zeroState && total === 0 && !hasActiveFilter && records.length === 0 ? (
                  <div data-part="zero-state" className="flex flex-col items-center justify-center p-8 text-center">
                    <p className="max-w-lg text-sm text-(--color-text-secondary) mb-6">
                      {catalogText(config.zeroState.description)}
                    </p>
                    <div className="flex items-center justify-center gap-3">
                      <Link
                        href={config.paths.create(orgSlug, config.module)}
                        className="inline-flex items-center justify-center h-8 px-4 text-xs font-semibold rounded bg-(--color-brand-primary) text-(--color-brand-foreground) hover:opacity-95"
                      >
                        {config.zeroState.createLabel
                          ? catalogText(config.zeroState.createLabel)
                          : createLabel}
                      </Link>
                      <Link
                        href={moduleImportPath(orgSlug, config.module)}
                        laterModule={config.zeroState.importLaterModule}
                        className="inline-flex items-center justify-center h-8 px-4 text-xs font-semibold rounded border border-(--color-panel-border) bg-(--color-surface) text-(--color-text-primary) hover:bg-(--color-surface-hover)"
                      >
                        {config.zeroState.importLabel
                          ? catalogText(config.zeroState.importLabel)
                          : t("common.actions.import")}
                      </Link>
                    </div>
                  </div>
                ) : undefined
              }
              settings={viewSettings}
              ownerNames={ownerNames}
              format={orgFormat}
              footer={footer}
            />
</PlacedButtonsProvider>
          )}
        </div>
      </div>
    </div>
  );
}
