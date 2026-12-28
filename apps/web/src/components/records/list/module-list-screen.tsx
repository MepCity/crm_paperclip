"use client";

import type { WorkCalendar } from "@crm/core";
import { MAX_BUTTON_RECORDS } from "@crm/core/custom-actions/limits";
import { MERGE_MAX_RECORDS } from "@crm/core/document-merges/model";
import { NotFoundError, ValidationError } from "@crm/core/errors";
import type { FormatOptions } from "@crm/core/format";
import { isMergeModule } from "@crm/core/inventory-templates/model";
import { hasMacros } from "@crm/core/macros/model";
import { hasMassMail, mailsThroughContact } from "@crm/core/mass-mail/model";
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
  SavedListFilter,
  SettingsChange,
  SortSpec,
  SystemFiltersValue,
  ViewListSettings,
  ViewTab,
  ViewUserStateChange,
} from "@crm/core/records";
import { MAX_SAVED_FILTERS } from "@crm/core/records";
import { activityRules } from "@crm/core/records/activities";
import { DEAL_TEAM_FIELD } from "@crm/core/records/deal-team";
import { isMadeModule } from "@crm/core/records/made-modules";
import { isNoteParent } from "@crm/core/records/note-parents";
import { territoryFieldIn } from "@crm/core/records/territories";
import { isTransferModule } from "@crm/core/transfer/types";
import { useRouter, useSearchParams } from "next/navigation";
import {
  type ComponentType,
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { readSelectionTagsAction } from "@/app/crm/[orgSlug]/tags/actions";
import { KanbanToolbar } from "@/components/records/board/kanban-toolbar";
import { ModuleBoard } from "@/components/records/board/module-board";
import { RecordBoard, type RecordBoardProps } from "@/components/records/board/record-board";
import { AssignCampaignDialog } from "@/components/records/campaigns/assign-campaign-dialog";
import { DeduplicateJob } from "@/components/records/deduplicate/dedup-job";
import {
  writeLabelRecords,
  writePrintListQuery,
  writePrintSelection,
} from "@/components/records/print/print-list-handoff";
import { supportsPrint } from "@/components/records/print/print-modules";
import { WaitingSubmissionsNotice } from "@/components/records/submissions/waiting-submissions-notice";
import { AssignTerritoriesDialog } from "@/components/records/territories/assign-territories-dialog";
import { TerritoryMenu } from "@/components/records/territories/territory-menu";
import { isWebformUsageSupported } from "@/components/records/webforms/webform-modules";
import { NotFoundMessage } from "@/components/shell/not-found-message";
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
import {
  isFixedView,
  type ListQueryConfig,
  landingViewId,
  listColumnNames,
  listFieldDependencies,
  listPageQuery,
} from "@/lib/records/list-page-query";
import { homeCurrencyCode } from "@/lib/records/record-format";
import { EnrollCadenceDialog } from "@/modules/cadences/enroll-cadence-dialog";
import { CanvasListToolbar } from "@/modules/canvas/list/canvas-list-toolbar";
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
import { useMacroMenu } from "@/modules/macros/use-macro-menu";
import { CreateMassMailDialog } from "@/modules/mass-mail/create-dialog";
import { ChartView } from "../presentations/chart-view";
import {
  chosenPresentation,
  LIST_PRESENTATIONS,
  type ListPresentation,
} from "../presentations/presentation";
import { SheetView } from "../presentations/sheet-view";
import { TimelineView } from "../presentations/timeline-view";
import { RowMenuProvider } from "../row-menu";
import { ManageColumnsDialog } from "../search/manage-columns-dialog";
import { SplitToolbar } from "../split/split-toolbar";
import { SplitView } from "../split/split-view";
import { SPLIT_PARAM, useHasSplitViews } from "../split/use-split-views";
import { ExportLauncher } from "../transfer/export-launcher";
import { browserListChoices } from "./browser-list-choices";
import { ChangeOwnerDialog } from "./change-owner-dialog";
import { columnWidthsOf } from "./column-widths";
import { CreateTasksDialog } from "./create-tasks-dialog";
import { DeleteRecordsDialog } from "./delete-records-dialog";
import { effectiveColumns, effectiveFilterGroups } from "./effective-fields";
import {
  clampFilterPanelWidth,
  DEFAULT_FILTER_PANEL_WIDTH,
  type FilterGroup,
  FilterPanel,
} from "./filter-panel";
import { type CreateMenuId, createMenuOf, listMenu } from "./list-menu";
import { ListSkeleton } from "./list-skeleton";
import { ListToolbar } from "./list-toolbar";
import { MassConvertDialog } from "./mass-convert-dialog";
import { type MassTool, massToolAllowed, massToolOf } from "./mass-tools";
import { MassUpdateDialog } from "./mass-update-dialog";
import { massUpdateFieldsInLayoutOrder } from "./mass-update-fields";
import { useViewActions } from "./module-list-custom-view";
import { ModuleListEmptyState, type ModuleListEmptyStateProps } from "./module-list-empty-state";
import type { RelatedModuleDraft } from "./related-module-filter-editor";
import { SavedFilterList, SaveFilterControl } from "./saved-filters";
import { SelectionBar } from "./selection-bar";
import { RemoveTagsDialog, SelectionTagsDialog } from "./selection-tags-dialog";
import type { SystemFilterDraft } from "./system-filter-editor";
import "@/components/parts.css";
import { configuresModule, type RecordAccess, recordAllows, usePermissions } from "@/lib/access";
import { moduleAllows } from "@/lib/access/module-allows";
import {
  useChangeModuleViews,
  useChangeViewState,
  useListSettings,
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
  moduleCreatePath,
  moduleDeduplicatePath,
  moduleDraftsPath,
  moduleImportPath,
  moduleMassEmailPath,
  moduleMassToolPath,
  moduleRecordPath,
  moduleSplitViewCreatePath,
  moduleSubmissionsPath,
  moduleTabPath,
  moduleTagsPath,
  notesImportPath,
  withSearchParams,
} from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import {
  forgetStoredPreferences,
  isPhoneLayout,
  PHONE_LAYOUT,
  useCurrentUserId,
  usePreference,
} from "@/lib/preferences";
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
  parseListSearchParams,
  searchParamsFromListState,
  withSavedSort,
} from "@/lib/records/list-search-params";
import { writeRecordCreatePrefill } from "@/lib/records/record-create-prefill";
import { writeRecordListContext } from "@/lib/records/record-list-context";
import { appliedFromSaved, sameSavedValue, savedValueOf } from "@/lib/records/saved-filters";
import { resolveSortFieldLabels } from "@/lib/records/sort-fields";
import { rememberSettingsReturn } from "@/lib/settings-return";
import { salutationLabelsFrom } from "./person-name";
import { RecordTable } from "./record-table";
import { ViewSettingsMenu } from "./view-settings-menu";
import { ViewTabStrip } from "./view-tab-strip";
import { lastUsedViews, viewTabs } from "./view-tabs";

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

const activityModule = (kind: ActivityKind): ModuleApiName =>
  Object.keys(activityRules).find((module) => activityRules[module]?.kind === kind) ?? "Tasks";

export interface ListOverviewProps {
  /** The fields under the names the reader knows. */
  fields: readonly FieldDefinition[];
  /** English name of the ready-made view with every record. */
  allView: string | undefined;
}

export interface ModuleListScreenConfig extends ListQueryConfig {
  /** Figures about the module that stand above the tabs of its views. */
  overview?: ComponentType<ListOverviewProps>;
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
  pluralLabel: string;
  singularLabel: string;
  createLabel: string;
  filterTitle: string;
  filterGroups: readonly FilterGroup[];
  paths: ModuleListPaths;
  pinnedViews?: readonly string[];
  /** Rows offer Call next to a phone number; it opens the Log a Call form. */
  phoneCall?: boolean;
  linkWebsite?: boolean;
  /** ISO 4217 code for currency cells of the table; plain number when omitted. */
  cellCurrencyCode?: string;
  badgeColumn?: boolean;
  /** Fields the Sheet presentation edits in place; omitted keeps the sheet read-only. */
  inlineEditable?: (field: FieldDefinition) => boolean;
  /** Measured Actions menu width in px (Activities rows 38-39). */
  actionsMenuWidth?: number;
  /** Activities-only list look (MEP-590 difference table); other modules keep the shared look. */
  listVariant?: "activities";
  /** Row hover tools in order (Activities rows 32-33); omitted draws ellipsis + note. */
  /** Meetings: draw the Related To module pictogram. */
  relatedToPictogram?: boolean;
  /** Row edit pencil links to the record edit page; leave off until the module has an edit form. */
  rowEditLink?: boolean;
  rowTools?: readonly ("edit" | "ellipsis" | "note")[];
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
  /** The page that stands in for the list of a module without records. */
  emptyState?: {
    heading: string;
    text: string;
    cards?: ModuleListEmptyStateProps["cards"];
    createLabel?: string;
  };
  /** Its list opens on that page by every address while there are no records. */
  alwaysLands?: boolean;
  quickCreate?: (props: {
    orgSlug: string;
    currentUserId: string;
    onClose: () => void;
  }) => ReactNode;
}

const MAX_EXPORT_SELECTION = 500;

/** Reading the same view again within this time is not written down again. */
const USED_AGAIN_MS = 60 * 60 * 1000;
/** After this time on screen without a fresh load, the refresh icon appears. */
const LIST_FRESH_MS = 60 * 1000;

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
  /** The address of a module without records: its landing page instead of an empty list. */
  begin?: boolean;
  /** Half-filled wizards wait in a module whose menu has no Drafts row. */
  hasDrafts?: boolean;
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
  currentUserId,
  workCalendar,
  begin,
  hasDrafts,
}: ModuleListScreenProps) {
  const viewsQuery = useViews(config.module);
  // Choosing another default must not move the list the user is reading.
  const landing = useRef<string | null>(null);
  if (!viewsQuery.data?.some((view) => view.id === landing.current))
    landing.current = landingViewId(viewsQuery.data ?? []);
  const resolvedViewId = routeViewId ?? landing.current;

  if (viewsQuery.isError) throw viewsQuery.error;
  if (viewsQuery.isLoading) {
    return <ListSkeleton />;
  }
  if (!resolvedViewId) {
    return <ListNotFound />;
  }

  return (
    // biome-ignore format: preserve line numbers
    <ModuleListScreenLoaded orgSlug={orgSlug} config={config} routeViewId={routeViewId} viewId={resolvedViewId} currentUserId={currentUserId} workCalendar={workCalendar} begin={begin} hasDrafts={hasDrafts} />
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
  begin,
  hasDrafts,
}: ModuleListScreenProps & { routeViewId?: string; viewId: string }) {
  const permissions = usePermissions();
  const Overview = config.overview;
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
  const { settings, change: changeSettings } = useListSettings(config.module, viewId);
  const [phoneViewSettings, setPhoneViewSettings] = useState<
    Record<string, SettingsChange<ViewListSettings>>
  >({});
  const [phoneDropdown, setPhoneDropdown] = useState<boolean>();
  const [phonePerPage, setPhonePerPage] = useState<ListPerPage>();
  const [phoneSorts, setPhoneSorts] = useState<Record<string, SortSpec | null>>({});
  const [phoneTabs, setPhoneTabs] = useState<Record<string, { tab: ViewTab; tabAt: string }>>({});
  useEffect(() => {
    const media = window.matchMedia?.(PHONE_LAYOUT);
    const clearPhoneLayout = (event: MediaQueryListEvent) => {
      if (event.matches) return;
      setPhoneViewSettings({});
      setPhoneDropdown(undefined);
      setPhonePerPage(undefined);
      setPhoneSorts({});
      setPhoneTabs({});
      setPhoneFilterOpen(false);
    };
    media?.addEventListener?.("change", clearPhoneLayout);
    return () => media?.removeEventListener?.("change", clearPhoneLayout);
  }, []);
  function changeViewLayout(patch: SettingsChange<ViewListSettings>) {
    if (isPhoneLayout()) {
      setPhoneViewSettings((current) => ({
        ...current,
        [viewId]: { ...current[viewId], ...patch },
      }));
    } else changeSettings.ofView(patch);
  }
  const layout = { ...settings, ...phoneViewSettings[viewId] };

  // Counts at once, before the settings of the account show it.
  const [pickedPerPage, setPickedPerPage] = useState<number | null>(null);
  const storedPerPage = phonePerPage ?? pickedPerPage ?? settings.perPage ?? LIST_PER_PAGE_DEFAULT;
  const columnWidths = columnWidthsOf({ widths: layout.widths ?? undefined }, changeViewLayout);
  const wrapText = layout.wrapText ?? true;
  // The address reaches the screen after the stored size does. Until then the screen keeps the
  // size it had, or it would load the page being left in the new size.
  const [leftAddress, setLeftAddress] = useState<{ params: string; perPage: number } | null>(null);
  const shownPerPage =
    leftAddress?.params === searchParams.toString() ? leftAddress.perPage : storedPerPage;
  useEffect(() => {
    setLeftAddress((left) => (left?.params === searchParams.toString() ? left : null));
  }, [searchParams]);
  const viewsQuery = useViews(config.module);
  const changeViewState = useChangeViewState(config.module);
  const changeModuleViews = useChangeModuleViews(config.module);
  const viewSummary = viewsQuery.data?.find((item) => item.id === viewId);
  const viewFixed = isFixedView(viewSummary);
  // The order a person chose stays with the view until they take it off.
  const userSort = viewFixed
    ? null
    : viewId in phoneSorts
      ? phoneSorts[viewId]
      : viewSummary?.userSort;
  const savedSort = userSort ? `${userSort.field}:${userSort.order}` : "";
  const keepSort = (sort: SortSpec | null) => {
    if (viewFixed) return;
    if (isPhoneLayout()) setPhoneSorts((current) => ({ ...current, [viewId]: sort }));
    else changeViewState?.(viewId, { sort });
  };
  const searchState = useMemo(
    () => withSavedSort(parseListSearchParams(searchParams, shownPerPage), savedSort),
    [searchParams, shownPerPage, savedSort],
  );
  const requestedPresentation = searchParams.get("presentation");
  const presentation = chosenPresentation({
    requested: requestedPresentation,
    saved: settings.presentation ?? "",
    fallback: config.defaultPresentation ?? "table",
    offered: config.presentations ?? LIST_PRESENTATIONS,
  });
  const listCanvas = useListCanvas(orgSlug, config.module, presentation === "table");
  const hasSplitViews = useHasSplitViews(config.module);
  const openSplit = presentation === "split" ? searchParams.get(SPLIT_PARAM) : null;
  const filterOpen = settings.filterOpen ?? true;
  const [phoneFilterOpen, setPhoneFilterOpen] = useState(false);
  const [filterAnimated, setFilterAnimated] = useState(false);
  const [refreshVisible, setRefreshVisible] = useState(false);
  const revealRefresh = () => setRefreshVisible(true);
  const [storedFilterWidth, setStoredFilterWidth] = usePreference(
    `list-filter-width:${config.module}`,
    DEFAULT_FILTER_PANEL_WIDTH,
  );
  const [filterWidthDraft, setFilterWidthDraft] = useState<number | null>(null);
  const filterWidth = clampFilterPanelWidth(filterWidthDraft ?? storedFilterWidth);
  const setFilterOpen = (open: boolean) => {
    if (open !== filterOpen) {
      setFilterAnimated(true);
      revealRefresh();
      changeSettings.ofModule({ filterOpen: open });
    }
  };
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
  const [massUpdateOpen, setMassUpdateOpen] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [changeOwnerOpen, setChangeOwnerOpen] = useState(false);
  const [territoriesOpen, setTerritoriesOpen] = useState(false);
  const [selectionTagsOpen, setSelectionTagsOpen] = useState(false);
  const [removeTagsOpen, setRemoveTagsOpen] = useState(false);
  const [carriedTags, setCarriedTags] = useState<{
    key: string;
    tags: Awaited<ReturnType<typeof readSelectionTagsAction>>;
  } | null>(null);
  const [dedupOpen, setDedupOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportSelected, setExportSelected] = useState<string[] | undefined>(undefined);
  const [campaignWindow, setCampaignWindow] = useState<"existing" | "new" | null>(null);
  // The records chosen when the dialog was opened: the selection may be reset while it loads.
  const [basisIds, setBasisIds] = useState<string[] | null>(null);
  const [mergeIds, setMergeIds] = useState<string[] | null>(null);
  const privacyModule = usePrivacyModule(orgSlug, config.module);
  const [cadenceWindow, setCadenceWindow] = useState<"enroll" | "unenroll" | null>(null);
  const [createTasksOpen, setCreateTasksOpen] = useState(false);
  const [massConvertOpen, setMassConvertOpen] = useState(false);
  const [macroId, setMacroId] = useState<string | null>(null);
  const macroRows = useMacroMenu({
    orgSlug,
    module: config.module,
    isNeeded: selectedIds.length > 0,
    onRun: setMacroId,
  });
  const [massMailOpen, setMassMailOpen] = useState(false);
  const campaignsModule =
    config.module === "Leads" || config.module === "Contacts" ? config.module : null;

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
  const tabs = viewTabs(
    (viewsQuery.data ?? []).map((item) => ({ ...item, ...phoneTabs[item.id] })),
    config.pinnedViews,
  );
  const browserUserId = useCurrentUserId();
  // The view a person last had open is the one the module opens with next time.
  // biome-ignore lint/correctness/useExhaustiveDependencies: marked once, when the list opens
  useEffect(() => {
    // Opening a view on a phone must not change the view the wide list opens next time.
    if (isPhoneLayout()) return;
    const views = viewsQuery.data ?? [];
    const opened = tabs.pinned.includes(viewId) || tabs.open.includes(viewId);
    const scope = browserUserId ? { orgSlug, userId: browserUserId } : null;
    const old = scope && browserListChoices(scope, config.module, views, config.pinnedViews);
    const carries = scope && old && changeModuleViews;
    if (carries) {
      const has = old.carried.some((item) => item.viewId === viewId && item.tab && item.tab !== "closed");
      changeModuleViews({
        carriedSettings: old.carriedSettings,
        carried:
          opened || has
            ? old.carried
            : [
                ...old.carried.filter((item) => item.viewId !== viewId),
                { ...old.carried.find((item) => item.viewId === viewId), viewId, tab: "open" },
              ],
      }).then(
        () => forgetStoredPreferences(scope, old.keys),
        // They stay in the browser for the next time.
        () => {},
      );
    }
    const last = lastUsedViews(views)[0];
    const known =
      last?.id === routeViewId && Date.now() - Date.parse(String(last?.lastUsedAt)) < USED_AGAIN_MS;
    const change: ViewUserStateChange = {
      ...(routeViewId && !known ? { used: true } : {}),
      ...(opened || carries ? {} : { tab: "open" as const }),
    };
    if (Object.keys(change).length) changeViewState?.(viewId, change);
  }, [viewId, config.module]);
  const openView = async (id: string) => {
    const name = shownViews.find((item) => item.id === id)?.name ?? "";
    if (!(await scripts.mayOpen({ id, name }))) return;
    const params = new URLSearchParams();
    if (requestedPresentation) params.set("presentation", presentation);
    router.push(withSearchParams(config.paths.customList(orgSlug, config.module, id), params));
  };
  const [columnsOpen, setColumnsOpen] = useState(false);
  /** The one record a row menu acts on; null: the ticked ones. */
  const [rowTarget, setRowTarget] = useState<string | null>(null);
  // The person's own column choice for this view, as comma-separated field names.
  const savedColumns = layout.columns ?? undefined;
  const setSavedColumns = (columns: readonly string[]) =>
    changeViewLayout({ columns: columns.length ? columns : null });
  const shownViews = (viewsQuery.data ?? [])
    .map((item) => ({ ...item, name: builtInViewLabel(item, config.pluralLabel, pluralLabel, t) }))
    .sort((a, b) => a.name.localeCompare(b.name, adapter.language));
  const viewActions = useViewActions({
    config,
    orgSlug,
    viewId,
    views: shownViews,
    manage: permissions?.tools.manageViews ?? true,
    tabs,
    onTab: (id, tab) => {
      if (isPhoneLayout()) {
        const tabAt = new Date().toISOString();
        setPhoneTabs((current) => ({ ...current, [id]: { tab, tabAt } }));
      } else changeViewState?.(id, { tab });
    },
    editable: presentation === "table",
    onOpen: openView,
  });
  const columnApiNames = useMemo(
    () => listColumnNames(view, savedColumns, viewFixed, moduleQuery.data?.fields),
    [savedColumns, view, viewFixed, moduleQuery.data?.fields],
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
  const dependencies = useMemo(() => listFieldDependencies(moduleQuery.data), [moduleQuery.data]);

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
  const listQuery = useMemo(
    () =>
      listPageQuery({
        viewId,
        columns: columnApiNames,
        metadata: moduleQuery.data,
        config,
        state: searchState,
        eligibleSortFields,
        canvasFields: listCanvas.active ? [config.linkField, ...listCanvas.fields] : [],
        restrictions: countQuery,
      }),
    [
      columnApiNames,
      config,
      countQuery,
      eligibleSortFields,
      listCanvas.active,
      listCanvas.fields,
      moduleQuery.data,
      searchState,
      viewId,
    ],
  );

  const list = useRecordList(
    config.module,
    listQuery ?? { viewId, page: 1, perPage: 30, fields: [] },
    { enabled: listQuery !== null },
  );
  const count = useRecordCount(config.module, countQuery);

  // Reveal refresh once the data on screen has aged or the reader returns to the tab.
  useEffect(() => {
    if (refreshVisible || !list.dataUpdatedAt) return;
    const timer = window.setTimeout(() => setRefreshVisible(true), LIST_FRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") setRefreshVisible(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [list.dataUpdatedAt, refreshVisible]);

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
  const salutations = useMemo(
    () => [
      ...new Set([
        ...salutationLabelsFrom(moduleQuery.data?.fields),
        ...salutationLabelsFrom(adaptedFields),
      ]),
    ],
    [moduleQuery.data?.fields, adaptedFields],
  );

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

  // The server can render navigable rows before the client has hydrated this list.
  useLayoutEffect(() => {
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
      ? withSavedSort(
          parseListSearchParams(new URLSearchParams(window.location.search), storedPerPage),
          savedSort,
        )
      : searchState;
  }

  function addressFilter(): AppliedListFilter {
    return readListFilter(orgSlug, config.module, viewId, addressState().filter ?? null);
  }

  function navigate(next: ListSearchState) {
    if (!listBasePath) return;
    const params = searchParamsFromListState(next);
    if (requestedPresentation) params.set("presentation", presentation);
    if (openSplit) params.set(SPLIT_PARAM, openSplit);
    openAddress(params);
  }

  // The page reads the address in the browser. Staying on it needs no server round trip, during
  // which the rows of the previous filter, sort or page would still be there to click, and whose
  // late answer would draw the page anew and lose what was selected meanwhile.
  function openAddress(params: URLSearchParams) {
    const href = withSearchParams(listBasePath, params);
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
    if (isPhoneLayout()) setPhonePerPage(next);
    else {
      setPickedPerPage(next);
      changeSettings.ofModule({ perPage: next });
    }
  }

  /**
   * Column header options write the same address keys as the Sort popover's Apply, and start
   * the new sort on page 1. The Sort popover keeps the open page (MEP-77 behaviour).
   */
  function applyColumnSort(next: SortSpec) {
    keepSort(next);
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
      savedId: addressFilter().savedId,
    });
  }

  function clearPanelFilters() {
    const { letter, territories } = addressFilter();
    applyListFilter({ ...NO_LIST_FILTER, letter, territories });
  }

  const savedFilters = viewsQuery.data?.find((item) => item.id === viewId)?.savedFilters ?? [];
  const activeSaved = savedFilters.find((item) => item.id === applied.savedId);
  const savedAsIs = activeSaved !== undefined && sameSavedValue(activeSaved.value, savedValueOf(applied));

  function savedToApplied(filter: SavedListFilter): AppliedListFilter {
    const kindOf = (itemId: string) => {
      const kind = config.filterGroups
        .flatMap((group) => group.items)
        .find((item) => item.id === itemId)?.systemEditor;
      return kind === "activities" || kind === "campaigns" ? undefined : kind;
    };
    return appliedFromSaved(filter.value, kindOf, new Date(), orgFormat.timeZone);
  }

  function chooseSavedFilter(filter: SavedListFilter) {
    const { letter, territories } = addressFilter();
    const saved = savedToApplied(filter);
    const open = new Set(
      filterGroups.flatMap(({ items }) => items.flatMap((item) => (item.disabled ? [] : item.id))),
    );
    const used = [
      ...saved.filters.map(({ itemId }) => itemId),
      ...Object.keys(saved.systemDrafts),
      ...Object.keys(saved.relatedDrafts),
    ];
    // The server refuses it, and the list would go on showing the rows of the filter before.
    if (!hasPanelFilter(saved) || used.some((id) => !open.has(id))) {
      toast({ variant: "danger", title: t("records.filter.savedUnusable") });
      return;
    }
    const next = { ...saved, letter, territories, savedId: filter.id };
    applyListFilter(next);
    setFilterSelection(activeFilterItemIds(next, config.filterGroups));
    setPanelSeed((seed) => seed + 1);
  }

  const keepFilter = (saveFilter: SavedListFilter) =>
    changeViewState?.(viewId, { saveFilter }, () =>
      toast({
        variant: "danger",
        title: t("records.filter.saveFailed", { max: MAX_SAVED_FILTERS }),
      }),
    );

  function deleteSavedFilter(id: string) {
    changeViewState?.(viewId, { deleteFilter: id });
    // Deleting the filter that is applied takes it off the list too.
    if (applied.savedId === id) clearPanelFilters();
  }

  function saveFilterAs(name: string) {
    const id = crypto.randomUUID();
    const current = addressFilter();
    keepFilter({ id, name, value: savedValueOf(current) });
    applyListFilter({ ...current, savedId: id });
  }

  function updateSavedFilter() {
    if (activeSaved) keepFilter({ ...activeSaved, value: savedValueOf(addressFilter()) });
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
    if (rowTarget !== null) setSelectedIds(selectedIds.filter((id) => id !== rowTarget));
    else setSelectedIds([]);
    setRowTarget(null);
  }

  async function choosePresentation(next: ListPresentation) {
    // The first split view of a module is made on a page of its own; until then nothing changes.
    if (next === "split" && allow.manageViews && !(await hasSplitViews().catch(() => true)))
      router.push(moduleSplitViewCreatePath(orgSlug, config.module));
    else changePresentation(next);
  }

  function changePresentation(next: ListPresentation, canvasId = "") {
    const params = searchParamsFromListState(searchState);
    params.set("presentation", next);
    setSelectedIds([]);
    if (!isPhoneLayout() && next !== settings.presentation)
      changeSettings.ofModule({ presentation: next });
    listCanvas.save(canvasId);
    openAddress(params);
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
    return <ListSkeleton />;
  }

  const records = listPage.records;
  const total = useAcceptedSnapshot ? acceptedListSnapshot.total : (count.data ?? null);
  const moreRecords = listPage.moreRecords;
  const page = listPage.page;
  const perPage = listPage.perPage;

  // A module without records opens on a card of its own; its list stays reachable by view address.
  const showLanding =
    (begin || (config.alwaysLands && config.emptyState)) &&
    records.length === 0 &&
    total === 0 &&
    !hasActiveFilter;
  const pageRecordIds = new Set(records.map((record) => record.id));
  // A board shows records of every column and a split view those of every part, not of one page.
  const manyPages = presentation === "board" || presentation === "split";
  const pageSelectedIds =
    manyPages ? selectedIds : selectedIds.filter((id) => pageRecordIds.has(id));
  const selectionActive = pageSelectedIds.length > 0;

  // A row's own menu acts on that row alone and leaves the ticked rows as they are.
  const actionIds = rowTarget === null ? pageSelectedIds : [rowTarget];
  const tickedKey = pageSelectedIds.join(",");
  const tagsToRemove = carriedTags?.key === tickedKey ? carriedTags.tags : [];
  /** Asked for when the Tags menu opens; ticking rows alone reads nothing. */
  function readCarriedTags() {
    readSelectionTagsAction(orgSlug, config.module, pageSelectedIds).then(
      (tags) => setCarriedTags({ key: tickedKey, tags }),
      () => setCarriedTags(null),
    );
  }
  const onRow = (record: RecordData, open: () => void) => () => {
    setRowTarget(record.id);
    open();
  };
  const onSelection = (open: () => void) => () => {
    setRowTarget(null);
    open();
  };

  const openDeleteDialog = () => setDeleteOpen(true);

  function recordsDeleted() {
    const deletedAllOnPage = !manyPages && actionIds.length === records.length;
    setDeleteOpen(false);
    clearSelection();
    if (deletedAllOnPage && page > 1) navigate({ ...searchState, page: page - 1 });
  }

  /** Module 6 interim print page: hands the current query over and opens the print route. */
  function openPrint(withDesign: boolean) {
    if (!listQuery) return;
    writePrintListQuery(orgSlug, config.module, { ...listQuery, fields: columnApiNames });
    writePrintSelection(orgSlug, config.module, viewId, pageSelectedIds);
    const path = moduleListPrintPath(orgSlug, config.module, viewId);
    router.push(withDesign ? `${path}${path.includes("?") ? "&" : "?"}canvas=1` : path);
  }

  /** The labels have a tab of their own, which takes over what this one keeps for it. */
  function openMailingLabels() {
    if (!listQuery) return;
    writePrintListQuery(orgSlug, config.module, { ...listQuery, fields: columnApiNames });
    writeLabelRecords(orgSlug, config.module, pageSelectedIds);
    const path = moduleListPrintPath(orgSlug, config.module, viewId);
    window.open(`${path}${path.includes("?") ? "&" : "?"}labels=1`, "_blank");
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
    if (action === "reorder-purchase") {
      router.push(moduleTabPath(orgSlug, config.module, "generate-po"));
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
    if (action === "client-script") {
      // The settings page leads back to this list as the person left it.
      rememberSettingsReturn(orgSlug, {
        name: pluralLabel,
        href: `${window.location.pathname}${window.location.search}`,
      });
      router.push(
        `/crm/${encodeURIComponent(orgSlug)}/settings/client-script?create=1&module=${encodeURIComponent(config.module)}&page=list`,
      );
      return;
    }
    if (action === "approve") {
      router.push(moduleSubmissionsPath(orgSlug, config.module));
      return;
    }
    const massTool = massToolOf(action);
    if (massTool) router.push(moduleMassToolPath(orgSlug, config.module, massTool));
    if (action === "campaigns") {
      // Campaigns are given to ticked records, whose bar has the action.
      toast({
        variant: "info",
        title: t("records.bulk.selectFirst"),
        message: t("records.bulk.selectFirstHelp", { action: t("records.chrome.addCampaigns") }),
      });
    }
  }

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

  const pinnedColumns = columns.flatMap(({ apiName }) =>
    layout.fixed?.includes(apiName) ? [apiName] : [],
  );
  const filterableFields = new Set(
    filterGroups.flatMap((group) =>
      group.id === "fields"
        ? group.items.flatMap((item) => (item.editor && !item.disabled ? [item.id] : []))
        : [],
    ),
  );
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
      (mailsThroughContact(config.module) ||
        moduleQuery.data?.fields.some(({ dataType }) => dataType === "email") !== false),
    convert: flags ? flags.convert : true,
    createTask: permissions?.modules.Tasks?.create ?? true,
    // Membership is written with the right to create in Campaigns.
    addToCampaigns: moduleAllows(permissions, "Campaigns", "create"),
  };
  const toolbarActionAllowed = (id: string) =>
    (id !== "export" || allow.export) &&
    (id !== "import" || allow.import) &&
    (id !== "tags" || allow.tags) &&
    (id !== "print" || (allow.print && supportsPrint(config.module))) &&
    (id !== "deduplicate" || allow.merge) &&
    (!massToolOf(id) || massToolAllowed(massToolOf(id) as MassTool, config.module, flags)) &&
    (id !== "mass-email" || !hasMassMail(config.module) || allow.massEmail) &&
    (id !== "reorder-purchase" ||
      ((permissions?.modules.Products?.view ?? true) &&
        (permissions?.modules.Purchase_Orders?.create ?? true))) &&
    (id !== "drafts" || allow.create);
  /** The rows that lead to a settings page are open to whoever may use that page. */
  const setupTarget = (id: string) => {
    const may =
      id !== "client-script" || !permissions || permissions.profile.kind === "administrator";
    if (!may) return { unavailableReason: t("recordTools.page.noRight") };
    // Only the modules a web form can fill have records waiting there.
    return id === "approve" && !isWebformUsageSupported(config.module)
      ? { unavailableReason: t("records.bulk.notAvailable") }
      : {};
  };
  const toolbarActions = listMenu(config.module, pluralLabel, t, hasDrafts, presentation === "board").filter((item) =>
    toolbarActionAllowed(item.id),
  );
  const transferModule = isTransferModule(config.module) ? config.module : null;
  const exportSelectedTooLarge = pageSelectedIds.length > MAX_EXPORT_SELECTION;
  const isStandardCreate = config.createLabel === `Create ${config.singularLabel}`;
  const createLabel = isStandardCreate
    ? t("records.actions.create", { module: singularLabel })
    : config.createLabel;
  const viewSettings = (
    <ViewSettingsMenu
      onManageColumns={viewFixed ? undefined : () => setColumnsOpen(true)}
      onResetColumnSize={columnWidths.reset}
      perPage={searchState.perPage}
      onPerPageChange={changePerPage}
      wrapText={wrapText}
      onWrapTextChange={(wrap) => changeViewLayout({ wrapText: wrap })}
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
  const mayImport = transferModule !== null && allow.import;
  const mayImportNotes =
    mayImport && (permissions?.features.notes.create ?? true) && isNoteParent(config.module);
  const createRow = (id: CreateMenuId): MenuAction | null => {
    const row = (label: string, onAction: () => void) => ({ id, label, onAction });
    const missing = (label: string, reason: string) => ({
      ...row(label, () => {}),
      unavailableReason: reason,
    });
    const none = t("records.bulk.notAvailable");
    switch (id) {
      case "create-from-image":
        return allow.create
          ? {
              ...missing(
                t("records.chrome.createFromImage"),
                t("records.chrome.createFromImageUnavailable"),
              ),
            }
          : null;
      case "import":
        return mayImport
          ? {
              ...row(
                Object.hasOwn(english.records.transfer.importItem, config.module)
                  ? t(`records.transfer.importItem.${config.module}` as MessageKey)
                  : t("records.transfer.title", { module: pluralLabel }),
                () => router.push(moduleImportPath(orgSlug, config.module)),
              ),
            }
          : null;
      case "import-line-items":
        return mayImport
          ? missing(t(`records.transfer.importLines.${config.module}` as MessageKey), none)
          : null;
      case "import-notes":
        return mayImportNotes
          ? row(t("records.transfer.importItem.Notes"), () =>
              router.push(notesImportPath(orgSlug, config.module)),
            )
          : null;
      case "facebook-sync":
        return missing(t("records.chrome.facebookSync"), none);
      case "linkedin-sync":
        return missing(t("records.chrome.linkedinSync"), none);
      case "tiktok-sync":
        return missing(t("records.chrome.tiktokSync"), none);
    }
  };
  const createItems: readonly MenuAction[] = [
    ...createMenuOf(config.module).flatMap((id) => createRow(id) ?? []),
    ...(allow.create && config.createDialog
      ? [
          {
            id: config.createDialog.id,
            label: t(config.createDialog.labelKey),
            onAction: () => setCreateDialogOpen(true),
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
      submenu: macroRows(pluralLabel),
      onAction: () => {},
    },
    !isActivity &&
      allow.createTask && {
        id: "create-task",
        label: t("records.bulk.createTask"),
        onAction: () => setCreateTasksOpen(true),
      },
    !isActivity && notAvailable("set-reminder", t("records.bulk.setReminder")),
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
        onAction: () => {},
        submenu: [
          {
            id: "enroll-cadence",
            label: t("setup.cadences.enroll.enroll"),
            onAction: onSelection(() => setCadenceWindow("enroll")),
          },
          {
            id: "unenroll-cadence",
            label: t("setup.cadences.enroll.unenroll"),
            onAction: onSelection(() => setCadenceWindow("unenroll")),
          },
        ],
      },
    isPerson &&
      allow.addToCampaigns && {
      id: "add-to-campaigns",
      label: t("records.chrome.addCampaigns"),
      onAction: () => {},
      submenu: [
        {
          id: "existing-campaign",
          label: t("recordUi.campaigns.existing"),
          onAction: onSelection(() => setCampaignWindow("existing")),
        },
        {
          id: "new-campaign",
          label: t("recordUi.campaigns.createNew"),
          onAction: onSelection(() => setCampaignWindow("new")),
        },
      ],
    },
    isPerson &&
      allow.print && {
        id: "print-mailing-labels",
        label: t("recordUi.list.printMailingLabels"),
        onAction: openMailingLabels,
      },
    allow.print && {
      id: "print-using-canvas",
      label: t("records.chrome.printCanvas"),
      unavailableReason: listCanvas.print ? undefined : t("canvas.empty.print.title"),
      onAction: () => openPrint(true),
    },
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
  ]
    .filter((action): action is MenuAction => Boolean(action))
    .map((action) => ({ ...action, onAction: onSelection(action.onAction) }));
  const rowMenu = (record: RecordData): MenuAction[] => {
    const access = (record as { $access?: RecordAccess }).$access;
    const mayEdit = allow.edit && recordAllows(access, "edit");
    const linked = config.module === "Leads" || config.module === "Contacts" ? "Who_Id" : "What_Id";
    const createFor = (module: ModuleApiName, field: string) => ({
      id: `create-${module}`,
      label: t("records.actions.create", {
        module: t(`metadata.modules.${module}.singular` as MessageKey),
      }),
      onAction: () => {
        const name = String(record.fields[config.linkField] ?? "");
        writeRecordCreatePrefill(orgSlug, {
          module,
          fields: { [field]: { module: config.module, id: record.id, name } },
        });
        router.push(moduleCreatePath(orgSlug, module));
      },
    });
    const more = isActivity
      ? []
      : [
          ...((permissions?.modules.Calls?.create ?? true) ? [createFor("Calls", linked)] : []),
          ...((permissions?.modules.Events?.create ?? true) ? [createFor("Events", linked)] : []),
          ...(["Leads", "Contacts", "Accounts", "Deals"].includes(config.module) &&
          (permissions?.modules.Appointments__s?.create ?? true)
            ? [createFor("Appointments__s", "Appointment_For")]
            : []),
        ];
    const rows: (MenuAction | false | null | undefined)[] = [
      allow.massEmail && {
        id: "send-email",
        label: t("records.actions.sendEmail"),
        onAction: onRow(record, () => setMassMailOpen(true)),
      },
      !isActivity &&
        allow.createTask && {
          id: "create-task",
          label: t("records.bulk.createTask"),
          onAction: onRow(record, () => setCreateTasksOpen(true)),
        },
      allow.tags &&
        mayEdit && {
          id: "add-tags",
          label: t("records.actions.addTags"),
          onAction: onRow(record, () => setSelectionTagsOpen(true)),
        },
      ownerField &&
        allow.changeOwner &&
        mayEdit && {
          id: "change-owner",
          label: t("records.chrome.changeOwnerRow"),
          onAction: onRow(record, () => setChangeOwnerOpen(true)),
        },
      allow.delete &&
        recordAllows(access, "delete") && {
          id: "delete",
          label: t("common.actions.delete"),
          onAction: onRow(record, openDeleteDialog),
        },
      {
        id: "copy-url",
        label: t("records.chrome.copyUrl"),
        onAction: () => {
          const url = new URL(
            config.paths.record(orgSlug, config.module, record.id),
            window.location.origin,
          );
          void navigator.clipboard
            .writeText(url.href)
            .then(() => toast({ variant: "success", title: t("records.chrome.urlCopied") }));
        },
      },
      more.length > 0 && {
        id: "more",
        label: t("records.chrome.moreActions"),
        onAction: () => {},
        submenu: more,
      },
    ];
    return rows.filter((action): action is MenuAction => Boolean(action));
  };
  if (showLanding) {
    const landing = config.emptyState;
    return (
      <>
        <ModuleListEmptyState
          heading={landing ? catalogText(landing.heading) : pluralLabel}
          text={landing && catalogText(landing.text)}
          cards={landing?.cards?.map((card) => ({
            heading: catalogText(card.heading),
            text: catalogText(card.text),
          }))}
          createLabel={landing?.createLabel ? catalogText(landing.createLabel) : createLabel}
          onCreate={
            allow.create
              ? () =>
                  config.quickCreate
                    ? setQuickCreateOpen(true)
                    : router.push(config.paths.create(orgSlug, config.module))
              : undefined
          }
          onImport={
            mayImport && createMenuOf(config.module).includes("import")
              ? () => router.push(moduleImportPath(orgSlug, config.module))
              : undefined
          }
        />
        {quickCreateOpen
          ? config.quickCreate?.({
              orgSlug,
              currentUserId: currentUserId ?? "",
              onClose: () => setQuickCreateOpen(false),
            })
          : null}
      </>
    );
  }
  return (
    <div
      className="module-list-page"
      data-split-presentation={presentation === "split" || undefined}
      data-list-variant={config.listVariant}
      data-list-module={config.listVariant ? config.module : undefined}
    >
      {Overview ? <Overview fields={adaptedFields} allView={config.pinnedViews?.[0]} /> : null}
      <ViewTabStrip
        viewName={builtInViewLabel(view, config.pluralLabel, pluralLabel, t)}
        views={shownViews}
        pinnedViews={tabs.pinned}
        openViews={tabs.open}
        closedViews={tabs.closed}
        onViewChange={openView}
        onMenuOpen={revealRefresh}
        hideViewManagement={!allow.manageViews}
        viewId={viewId}
        asDropdown={phoneDropdown ?? viewSummary?.asDropdown}
        onAsDropdown={
          changeModuleViews
            ? (asDropdown) => {
                if (isPhoneLayout()) setPhoneDropdown(asDropdown);
                else
                  void changeModuleViews({ asDropdown }).catch(() =>
                    toast({ variant: "danger", title: t("recordUi.common.updateFailed") }),
                  );
              }
            : undefined
        }
        {...viewActions.actions}
      />
      {scripts.notices}
      {selectionActive && ["table", "board", "split", "sheet"].includes(presentation) ? (
        <SelectionBar
          tags={
            allow.tags
              ? {
                  onAdd: onSelection(() => setSelectionTagsOpen(true)),
                  onRemove: tagsToRemove.length
                    ? onSelection(() => setRemoveTagsOpen(true))
                    : undefined,
                  onOpen: readCarriedTags,
                }
              : undefined
          }
          selectedCount={pageSelectedIds.length}
          onClear={clearSelection}
          onSendEmail={allow.massEmail ? onSelection(() => setMassMailOpen(true)) : undefined}
          hideSendEmail={hasMassMail(config.module) && !allow.massEmail}
          onMassUpdate={massUpdateFields.length > 0 && allow.massUpdate ? onSelection(() => setMassUpdateOpen(true)) : undefined}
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
          onPresentationChange={(next) => void choosePresentation(next)}
          phoneFilter={{
            open: phoneFilterOpen,
            onChange: (open) => {
              setFilterSelection(appliedItemIds());
              if (open) setPanelSeed((seed) => seed + 1);
              setPhoneFilterOpen(open);
            },
          }}
          filterOpen={filterOpen}
          onFilterChange={(open) => {
            setFilterSelection(appliedItemIds());
            setFilterOpen(open);
          }}
          onFilterClear={hasPanelFilter(applied) ? clearPanelFilters : undefined}
          saveFilter={
            hasPanelFilter(applied) && !savedAsIs && changeViewState ? (
              <SaveFilterControl
                changesSaved={activeSaved !== undefined}
                onUpdate={updateSavedFilter}
                onCreate={saveFilterAs}
              />
            ) : null
          }
          onRefresh={refreshVisible ? refreshView : undefined}
          onToolbarUse={revealRefresh}
          fields={sortFields}
          sortDisabled={presentation === "chart"}
          sort={appliedSort}
          onSortApply={(next: SortSpec | null) => {
            keepSort(next);
            navigate({
              ...addressState(),
              sortBy: next?.field ?? null,
              sortOrder: next?.order ?? null,
            });
          }}
          actions={toolbarActions.map((item) => ({
            ...item,
            onAction: () => openToolbarAction(item.id),
            ...setupTarget(item.id),
            ...(item.id === "print"
              ? {
                  submenu: [
                    {
                      id: "print-default",
                      label: t("records.chrome.printDefault"),
                      onAction: () => openPrint(false),
                    },
                    ...(item.accent
                      ? [
                          {
                            id: "print-canvas",
                            label: t("records.chrome.printCanvas"),
                            accent: true,
                            ...(listCanvas.print
                              ? { onAction: () => openPrint(true) }
                              : { laterModule: "M6" as const }),
                          },
                        ]
                      : []),
                  ],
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
          }}
        />
        </ListCanvasContext.Provider>
      )}
      {listCanvas.active ? (
        <CanvasListToolbar
          active={listCanvas.active}
          designs={listCanvas.designs}
          moduleLabel={pluralLabel}
          onDesign={(id) => changePresentation("table", id)}
          editHref={
            permissions?.admin.moduleCustomization && configuresModule(permissions, config.module)
              ? `/crm/${orgSlug}/settings/canvas/${listCanvas.active.id}`
              : undefined
          }
          selection={{
            ids: records.map(({ id }) => id),
            selected: pageSelectedIds,
            onChange: setSelectedIds,
          }}
          pagination={{ value: searchState.perPage, onChange: changePerPage }}
          criteria={
            savedFilters.length ? {
              value: savedAsIs ? (activeSaved?.id ?? "") : "",
              options: savedFilters,
              onChange: (id) => {
                const filter = savedFilters.find((item) => item.id === id);
                if (filter) chooseSavedFilter(filter);
                else {
                  clearPanelFilters();
                  setFilterSelection([]);
                  setPanelSeed((seed) => seed + 1);
                }
              },
            } : undefined
          }
        />
      ) : null}
      {presentation === "board" ? (
        <div className="module-list-board-toolbar">{boardToolbar}</div>
      ) : null}
      {presentation === "split" ? (
        <div className="module-list-board-toolbar">
          <SplitToolbar
            module={config.module}
            fields={adaptedFields}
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
          recordIds={actionIds}
          fields={massUpdateFields}
          records={records.filter(({ id }) => actionIds.includes(id))}
          dependencies={dependencies}
          users={ownerOptions}
          onSuccess={clearSelection}
        />
      ) : null}
      {selectionTagsOpen ? (
        <SelectionTagsDialog
          orgSlug={orgSlug}
          module={config.module}
          recordIds={actionIds}
          onOpenChange={setSelectionTagsOpen}
          onSuccess={clearSelection}
        />
      ) : null}
      {removeTagsOpen ? (
        <RemoveTagsDialog
          orgSlug={orgSlug}
          module={config.module}
          recordIds={actionIds}
          tags={tagsToRemove}
          onOpenChange={setRemoveTagsOpen}
          onSuccess={() => {
            setCarriedTags(null);
            clearSelection();
          }}
        />
      ) : null}
      {changeOwnerOpen && ownerField ? (
        <ChangeOwnerDialog
          isOpen
          onOpenChange={setChangeOwnerOpen}
          module={config.module}
          recordIds={actionIds}
          ownerField={adapter.adaptField(config.module, ownerField)}
          users={ownerOptions}
          asksForTeam={hasDealTeams && (permissions?.tools.manageDealTeam ?? true)}
          onSuccess={clearSelection}
        />
      ) : null}
      {territoriesOpen ? (
        <AssignTerritoriesDialog
          module={config.module}
          recordIds={actionIds}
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
          recordIds={actionIds}
          onClose={() => setCreateTasksOpen(false)}
          onDone={() => {
            setCreateTasksOpen(false);
            clearSelection();
          }}
        />
      ) : null}
      {macroId ? (
        <MacroDialog
          orgSlug={orgSlug}
          module={config.module}
          recordIds={actionIds}
          show={{ macro: macroId }}
          onClose={() => setMacroId(null)}
        />
      ) : null}
      {massMailOpen ? (
        <CreateMassMailDialog
          orgSlug={orgSlug}
          module={config.module}
          plural={config.pluralLabel}
          ids={actionIds}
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
          leadIds={actionIds}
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
      {cadenceWindow && ["Leads", "Contacts", "Accounts", "Deals"].includes(config.module) ? (
        <EnrollCadenceDialog
          isOpen
          mode={cadenceWindow}
          onOpenChange={() => setCadenceWindow(null)}
          orgSlug={orgSlug}
          module={config.module as "Leads" | "Contacts" | "Accounts" | "Deals"}
          recordIds={actionIds}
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
      {campaignWindow && campaignsModule ? (
        <AssignCampaignDialog
          start={campaignWindow}
          module={campaignsModule}
          recordIds={actionIds}
          onDone={() => {
            setCampaignWindow(null);
            clearSelection();
          }}
          onCancel={() => setCampaignWindow(null)}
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
        <DeleteRecordsDialog
          module={config.module}
          ids={actionIds}
          records={records}
          linkField={config.linkField}
          singular={singularLabel}
          plural={pluralLabel}
          onClose={() => setDeleteOpen(false)}
          onDone={recordsDeleted}
        />
      ) : null}
      {viewActions.dialog}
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
          onSave={setSavedColumns}
        />
      ) : null}
      {isWebformUsageSupported(config.module) ? (
        <WaitingSubmissionsNotice module={config.module} />
      ) : null}
      <RowMenuProvider value={rowMenu}>
      <div
        className="module-list-body"
        data-filter-open={filterOpen ? "true" : "false"}
        data-phone-filter-open={phoneFilterOpen ? "true" : "false"}
        data-filter-animated={filterAnimated && filterWidthDraft === null ? "true" : undefined}
        style={{ "--filter-panel-width": `${filterWidth}px` } as CSSProperties}
      >
        {filterOpen || phoneFilterOpen ? (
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
            width={filterWidth}
            onWidthDraft={setFilterWidthDraft}
            onWidthResize={(next) =>
              setStoredFilterWidth(
                next === null ? DEFAULT_FILTER_PANEL_WIDTH : clampFilterPanelWidth(next),
              )
            }
            savedFilters={
              <SavedFilterList
                module={config.module}
                viewId={viewId}
                filters={savedFilters}
                activeId={activeSaved?.id ?? null}
                toApplied={savedToApplied}
                onChoose={chooseSavedFilter}
                onRename={(filter, name) => keepFilter({ ...filter, name })}
                onDelete={deleteSavedFilter}
              />
            }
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
          ) : presentation === "sheet" ? (
            <PlacedButtonsProvider value={customButtons}>
              <SheetView
                // Another page, order or filter starts at its first cell.
                key={searchParams.toString()}
                module={config.module}
                label={pluralLabel}
                columns={columns}
                records={records}
                activitySummaries={listPage.activitySummaries}
                activityHref={(activity) =>
                  moduleRecordPath(orgSlug, activityModule(activity.kind), activity.activityId)
                }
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
            </PlacedButtonsProvider>
          ) : presentation === "split" && moduleQuery.data ? (
            <SplitView
              {...scopedProps}
              metadata={{ ...moduleQuery.data, fields: adaptedFields }}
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
              laterInventory
              pinnedColumns={pinnedColumns}
              onPinColumn={(name) => {
                const fixed = pinnedColumns.includes(name)
                  ? pinnedColumns.filter((other) => other !== name)
                  : [...pinnedColumns, name];
                changeViewLayout({ fixed: fixed.length ? fixed : null });
              }}
              onHideColumn={
                viewFixed
                  ? undefined
                  : (name) =>
                      setSavedColumns(
                        columns
                          .flatMap((field) => (field.apiName === name ? [] : field.apiName)),
                      )
              }
              filterableFields={filterableFields}
              onFilterColumn={(name) => {
                setFilterSelection([...new Set([...appliedItemIds(), name])]);
                if (isPhoneLayout()) {
                  if (!phoneFilterOpen) setPanelSeed((seed) => seed + 1);
                  setPhoneFilterOpen(true);
                } else setFilterOpen(true);
              }}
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
              phoneCallModule={config.phoneCall === false ? undefined : config.module}
              linkWebsite={config.linkWebsite}
              numericDates={config.listVariant === "activities"}
              module={config.module}
              salutations={salutations}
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
              settings={viewSettings}
              ownerNames={ownerNames}
              format={orgFormat}
              footer={footer}
            />
</PlacedButtonsProvider>
          )}
        </div>
      </div>
      </RowMenuProvider>
    </div>
  );
}
