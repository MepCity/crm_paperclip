"use client";

import { NotFoundError } from "@crm/core/errors";
import { isMergeModule } from "@crm/core/inventory-templates/model";
import { hasMacros } from "@crm/core/macros/model";
import type {
  FieldDefinition,
  ListQuery,
  ModuleApiName,
  ModuleMetadata,
  RecordData,
  RecordId,
  RecordInput,
} from "@crm/core/records";
import { deletedWith } from "@crm/core/records/delete-cascade";
import { offeredField } from "@crm/core/records/field-dependencies";
import { LOCK_ACTIONS } from "@crm/core/records/locking";
import { DEAL_REGISTRATIONS } from "@crm/core/records/partners";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { type ReactNode, useMemo, useState, useSyncExternalStore } from "react";
import {
  type EditorSave,
  useRecordConflict,
} from "@/components/records/conflict/use-record-conflict";
import { AbmCard } from "@/components/records/detail/abm-card";
import { AllDayProvider } from "@/components/records/detail/all-day-context";
import { BusinessCard } from "@/components/records/detail/business-card";
import { useCustomRelatedLists } from "@/components/records/detail/custom-related-lists";
import { DetailsCard } from "@/components/records/detail/details-card";
import { LastUpdateLabel } from "@/components/records/detail/last-update-label";
import { LinkedPartiesCard } from "@/components/records/detail/linked-parties-card";
import { NumericDatesProvider } from "@/components/records/detail/numeric-dates-context";
import { type RecordCommand, RecordHeader } from "@/components/records/detail/record-header";
import { RuleScores } from "@/components/records/detail/rule-scores";
import { SegmentCard } from "@/components/records/detail/segment-card";
import { businessCardFields } from "@/components/records/detail/setup/custom-card";
import { useRecordSetup } from "@/components/records/detail/setup/use-record-setup";
import { TimelineSurface } from "@/components/records/detail/timeline";
import { useRailVisible } from "@/components/records/detail/use-rail-visible";
import {
  LockRecordDialog,
  RecordLockNotice,
  useRecordLock,
} from "@/components/records/locking/record-lock";
import { supportsPrint } from "@/components/records/print/print-modules";
import {
  type SeriesScope,
  SeriesScopeDialog,
} from "@/components/records/series/series-scope-dialog";
import {
  deleteSeriesFromHere,
  fetchSeries,
  hasSeries,
  type SeriesInfo,
} from "@/components/records/series/use-series";
import { useRecordSharing } from "@/components/records/sharing/api";
import { RecordTags } from "@/components/records/tags/record-tags";
import { TerritoryCard } from "@/components/records/territories/territory-card";
import { RecordNotFoundMessage } from "@/components/shell/not-found-message";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { resolveLaterModule } from "@/components/ui/later-module";
import { Link } from "@/components/ui/link";
import { toast } from "@/components/ui/toast";
import { translator } from "@/i18n/catalogs";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useRecordLabel } from "@/i18n/record-labels";
import { type RecordAccess, recordAllows, usePermissions } from "@/lib/access";
import { moduleAllows } from "@/lib/access/module-allows";
import {
  refreshAfterRecordDeletion,
  useConversionTargets,
  useConvertDocument,
  useDeleteRecords,
  useModule,
  useRecord,
  useRecordList,
  useRefreshModuleListData,
  useUpdateRecord,
  useUserNames,
  useUsers,
  useViews,
} from "@/lib/api/client/hooks";
import { usePageRenderTime } from "@/lib/api/client/page-hydration";
import { useOptionalClientRecordService } from "@/lib/api/client/provider";
import { moduleRecordPrintPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { useCurrentUserId } from "@/lib/preferences";
import { coordinatesText } from "@/lib/records/composite-address";
import { withCustomAddressDetails } from "@/lib/records/composite-address-detail";
import { recordNavigationQuery } from "@/lib/records/list-page-query";
import { recordFormat } from "@/lib/records/record-format";
import {
  type RecordListContext,
  readRecordListContext,
  referringRecordListHref,
  removeRecordFromListContext,
  subscribeRecordListContext,
} from "@/lib/records/record-list-context";
import { recordNeighborsOnPage } from "@/lib/records/record-neighbors";
import { recordLayoutState } from "@/lib/records/record-rules";
import { openActivityCreate } from "@/modules/activity-add-new";
import { resubmitRecordApproval } from "@/modules/approvals/api";
import {
  RecordApprovalNotice,
  recordApprovalKey,
  useRecordApproval,
} from "@/modules/approvals/record-approval-notice";
import { BlueprintStrip, useRecordBlueprint } from "@/modules/blueprints/record-blueprint";
import { EnrollCadenceDialog } from "@/modules/cadences/enroll-cadence-dialog";
import { downloadIcs } from "@/modules/calendar/ics";
import { DesignedCards, DesignedRecordFrame } from "@/modules/canvas/record/designed-record";
import { useRecordCanvas } from "@/modules/canvas/record/use-record-canvas";
import { RecordWidgetButtons, useWidgetLists } from "@/modules/client-code/offered-widgets";
import { useRecordScripts } from "@/modules/client-code/use-view-scripts";
import { WidgetMail } from "@/modules/client-code/widget-mail";
import { PrivacyNotice, RecordPrivacySection } from "@/modules/compliance/record-privacy";
import { PlacedButtonsProvider, useCustomButtons } from "@/modules/custom-actions/placed-buttons";
import { RecordLinks } from "@/modules/custom-actions/record-links";
import { moduleEntry, resolveModuleLaterKey } from "@/modules/directory";
import { MergeDialog } from "@/modules/document-merges/merge-dialog";
import { RecordCompose, recordRecipient } from "@/modules/emails/compose/record-compose";
import type { MessageDraftSeed } from "@/modules/emails/message-compose";
import { useFeedsAccess } from "@/modules/feeds/feeds-access";
import { hasRecordFeed, RecordFeedTab, useFollowMenuGroup } from "@/modules/feeds/use-record-feed";
import { RecordKiosks } from "@/modules/kiosks/offered-kiosks";
import { MacroDialog } from "@/modules/macros/macro-dialog";
import { useMacroMenu } from "@/modules/macros/use-macro-menu";
import { RegistrationReview } from "@/modules/partner-programs/registration-review";
import { arrangeLists } from "@/modules/record-page-table";
import { RecordInteractions } from "@/modules/signals/record-interactions";
import type {
  HeaderConfirmRequest,
  ModuleScreenDefinition,
  RelatedListDefinition,
} from "@/modules/types";
import { RecordComponents } from "@/modules/ui-builder/component-host";
import { RecordPortrait } from "../files/file-list";
import { RecordFilesProvider } from "../files/record-files-context";
import { RecordMasksProvider } from "../masked-values";
import { AccountsLinkedContactSummary } from "./accounts-linked-contact-summary";
import { InlineEditProvider } from "./inline-edit-context";
import { metadataRelatedLists } from "./metadata-related-lists";
import { createsActivities, RecordCallProvider } from "./record-call-context";
import { RelatedCardsContainer } from "./related-cards-container";
import { RelatedCountsProvider } from "./related-counts";
import {
  applyRelatedListLayout,
  OrganizeRelatedListsDialog,
  useRelatedListLayout,
} from "./related-list-layout";
import { RecordTimelineHistory } from "./timeline/record-timeline-history";
import { useRememberRecord } from "./use-remember-record";
import { useUsedLists } from "./use-used-lists";

// Activity modules whose lists show numeric dates; their details match.
const NUMERIC_DATE_MODULES = new Set(["Events", "Calls", "Tasks"]);

export type RecordDetailPaths = {
  defaultList: (orgSlug: string, module: ModuleApiName) => string;
  record: (orgSlug: string, module: ModuleApiName, recordId: RecordId) => string;
  edit: (orgSlug: string, module: ModuleApiName, recordId: RecordId) => string;
  clone: (orgSlug: string, module: ModuleApiName, recordId: RecordId) => string;
  merge: (orgSlug: string, module: ModuleApiName, recordId: RecordId) => string;
};

export type RecordDetailSlotsContext = {
  module: ModuleMetadata;
  record: RecordData;
  orgSlug: string;
  saveRecord: (input: RecordInput) => Promise<void>;
  /** Asked before a change is saved another way; throws to refuse it. */
  beforeSave: (input: RecordInput) => Promise<void>;
  /** Whether the viewer may change this field of the record now. */
  canChange: (field: FieldDefinition) => boolean;
};

export type RecordDetailSlots = {
  overviewPrefix?: ReactNode;
  contactSummary?: ReactNode;
  relatedRailAfterFooter?: ReactNode;
};

export type RecordDetailScreenProps = {
  orgSlug: string;
  recordId: RecordId;
  paths: RecordDetailPaths;
  definition: ModuleScreenDefinition;
  now?: Date;
  buildRelatedLists?: (record: RecordData) => readonly RelatedListDefinition[];
  linkedContactSummaryPath?: (recordId: RecordId) => string;
  buildDetailSlots?: (context: RecordDetailSlotsContext) => RecordDetailSlots;
  saveRecord?: (input: RecordInput, seen: RecordInput) => EditorSave;
};

function useModuleListContext(
  orgSlug: string,
  moduleApiName: ModuleApiName,
): RecordListContext | null | undefined {
  return useSyncExternalStore(
    (listener) => subscribeRecordListContext(orgSlug, moduleApiName, listener),
    () => readRecordListContext(orgSlug, moduleApiName),
    () => undefined,
  );
}

function RecordNotFound({ error }: { error: Error }) {
  return (
    <div className="p-6 text-md text-text">
      <RecordNotFoundMessage error={error} />
    </div>
  );
}

function RecordLoadingShell({ definition }: { definition: ModuleScreenDefinition }) {
  return (
    <div
      className="flex h-full min-h-0 flex-col"
      {...definition.detail.loadingAttributes}
      aria-hidden="true"
    />
  );
}

const APPOINTMENT_ACTIONS = ["complete", "reschedule", "cancel"] as const;

export function RecordDetailScreen({
  orgSlug,
  recordId,
  paths,
  definition,
  now: suppliedNow,
  buildRelatedLists,
  linkedContactSummaryPath,
  buildDetailSlots,
  saveRecord: saveRecordOverride,
}: RecordDetailScreenProps) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const renderedAt = usePageRenderTime();
  const recordLabel = useRecordLabel();
  const adapter = useMetadataDisplayAdapter();
  const baseFormat = useFormat();
  const moduleApiName = definition.apiName;
  const rules = definition.detail;
  const StatusSection = rules.statusRibbon?.component;
  const router = useRouter();
  const [selectedTabId, setSelectedTabId] = useState("overview");
  const [timelineTab, setTimelineTab] = useState("history");
  const [statusOverride, setStatusOverride] = useState<string | null | undefined>(undefined);
  const [railVisible, setRailVisible] = useRailVisible(orgSlug);
  const activityLayout = rules.layout === "activity";
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [enrollCadenceOpen, setEnrollCadenceOpen] = useState(false);
  /** The open compose window, and what a widget wrote for it. */
  const [compose, setCompose] = useState<MessageDraftSeed | null>(null);
  const [macroId, setMacroId] = useState<string | null>(null);
  const [menuOpened, setMenuOpened] = useState(false);
  const macroRows = useMacroMenu({
    orgSlug,
    module: moduleApiName,
    isNeeded: menuOpened,
    onRun: setMacroId,
  });
  const [mergeOpen, setMergeOpen] = useState(false);
  const [headerConfirm, setHeaderConfirm] = useState<HeaderConfirmRequest | null>(null);
  const [headerDialog, setHeaderDialog] = useState<((close: () => void) => ReactNode) | null>(null);
  const [headerConfirmBusy, setHeaderConfirmBusy] = useState(false);
  const [headerConfirmError, setHeaderConfirmError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const updateRecord = useUpdateRecord(moduleApiName);
  const conflict = useRecordConflict();
  const deleteRecords = useDeleteRecords(moduleApiName);
  const refreshModuleLists = useRefreshModuleListData(moduleApiName);
  const [series, setSeries] = useState<SeriesInfo | null>(null);
  const [seriesBusy, setSeriesBusy] = useState(false);
  const convertDocument = useConvertDocument(moduleApiName, recordId);
  const convertTargets = useConversionTargets(moduleApiName, recordId);
  const recordService = useOptionalClientRecordService();
  const listContext = useModuleListContext(orgSlug, moduleApiName);
  const viewsQueryEnabled = listContext === null;
  const moduleQuery = useModule(moduleApiName);
  const recordQuery = useRecord(moduleApiName, recordId);
  const approval = useRecordApproval(orgSlug, moduleApiName, recordId);
  const queryClient = useQueryClient();
  const blueprint = useRecordBlueprint(orgSlug, moduleApiName, recordId);
  const [customButtons, buttonWindow] = useCustomButtons(orgSlug, moduleApiName);
  const lock = useRecordLock(orgSlug, moduleQuery.data, recordQuery.data);
  const [lockOpen, setLockOpen] = useState(false);
  const canvas = useRecordCanvas(orgSlug, moduleApiName);
  const setup = useRecordSetup(orgSlug, moduleApiName, recordId);
  const { data: sharing } = useRecordSharing(
    orgSlug,
    moduleApiName,
    recordId,
    Boolean(recordQuery.data),
  );
  const usersQuery = useUsers();
  useRememberRecord(moduleApiName, recordId, Boolean(recordQuery.data));
  const feedsAccess = useFeedsAccess();
  const followGroup = useFollowMenuGroup(orgSlug, definition.apiName, recordId);
  const viewsQuery = useViews(moduleApiName, { enabled: viewsQueryEnabled });

  const fallbackViewId = useMemo(() => {
    return viewsQuery.data?.find((view) => view.isDefault)?.id ?? null;
  }, [viewsQuery.data]);

  const fallbackListQuery = useMemo((): ListQuery | null => {
    if (listContext !== null) return null;
    if (!fallbackViewId) return null;
    return recordNavigationQuery(fallbackViewId);
  }, [fallbackViewId, listContext]);

  const fallbackList = useRecordList(
    moduleApiName,
    fallbackListQuery ?? recordNavigationQuery("pending"),
    { enabled: fallbackListQuery !== null },
  );

  const ownerNames = useUserNames();
  const currentUserId = useCurrentUserId() ?? "";

  const timelineUserOptions = useMemo(
    () =>
      (usersQuery.data ?? []).map((user) => ({
        id: user.userId,
        label: user.name,
      })),
    [usersQuery.data],
  );

  const adaptedModule = useMemo(
    () => (moduleQuery.data ? adapter.adaptModule(moduleQuery.data) : null),
    [adapter, moduleQuery.data],
  );

  const openedRecord = recordQuery.data;
  const scriptFields = useMemo(() => {
    if (!adaptedModule || !openedRecord) return [];
    const { hidden: ruledOut } = recordLayoutState(adaptedModule, openedRecord.fields, {
      userId: currentUserId,
      timeZone: baseFormat.timeZone,
    });
    return adaptedModule.fields.filter(
      ({ apiName, views }) => views.view && !ruledOut.has(apiName),
    );
  }, [adaptedModule, openedRecord, currentUserId, baseFormat.timeZone]);
  const scripts = useRecordScripts({
    orgSlug,
    module: moduleApiName,
    recordId,
    userId: currentUserId,
    fields: scriptFields,
    record: openedRecord,
  });

  const permissions = usePermissions();
  const customLists = useCustomRelatedLists(orgSlug, definition, recordQuery.data);
  const widgetLists = useWidgetLists(orgSlug, moduleApiName);
  const rawRelatedLists = useMemo(() => {
    const lists =
      recordQuery.data && buildRelatedLists
        ? buildRelatedLists(recordQuery.data)
        : (rules.relatedLists ?? []);
    return [
      ...metadataRelatedLists(
        moduleApiName,
        [...arrangeLists(moduleApiName, lists), ...customLists],
        moduleQuery.data,
      ),
      ...widgetLists,
    ];
  }, [
    buildRelatedLists,
    customLists,
    moduleApiName,
    moduleQuery.data,
    recordQuery.data,
    rules.relatedLists,
    widgetLists,
  ]);
  const usedLists = useUsedLists(
    moduleApiName,
    recordId,
    rawRelatedLists.flatMap((item) => (item.onlyWhenUsed ? [item.id] : [])),
  );
  const usedKey = [...usedLists].join();
  const relatedLists = useMemo(() => {
    const used = usedKey.split(",");
    const closed: readonly string[] = permissions?.teamModules?.[moduleApiName]?.closedLists ?? [];
    return rawRelatedLists.flatMap((item) => {
      if (closed.includes(item.id)) return [];
      if (item.onlyWhenUsed && !used.includes(item.id)) return [];
      if (item.linkedModule && !moduleAllows(permissions, item.linkedModule, "view")) return [];
      const isProjects = item.id === "projects";
      if (isProjects && !moduleAllows(permissions, "Projects", "view")) return [];
      let upperControls = item.upperControls;
      if (isProjects && !moduleAllows(permissions, "Projects", "create"))
        upperControls = upperControls?.filter((control) => control.id !== "new-project");
      let railAction = item.railAction;
      if (item.id === "cadences") {
        upperControls = upperControls?.map((ctrl) =>
          ctrl.id === "enroll" && !ctrl.onAction
            ? { ...ctrl, onAction: () => setEnrollCadenceOpen(true) }
            : ctrl,
        );
        if (railAction && !railAction.onAction) {
          railAction = { ...railAction, onAction: () => setEnrollCadenceOpen(true) };
        }
      }
      return {
        ...item,
        upperControls,
        railAction,
        title: item.typedTitle ? item.title : adapter.getRelatedListTitle(item.id, item.title),
      };
    });
  }, [adapter, moduleApiName, permissions, rawRelatedLists, usedKey]);
  const hasRelatedLists = relatedLists.length > 0;
  const [listLayout, setListLayout] = useRelatedListLayout(moduleApiName);
  const [organizeOpen, setOrganizeOpen] = useState(false);
  const shownRelatedLists = useMemo(
    () => applyRelatedListLayout(relatedLists, listLayout),
    [relatedLists, listLayout],
  );
  const relatedEntries = useMemo(() => {
    const selfModuleKey = resolveModuleLaterKey(moduleApiName);
    const railLaterModule = (key?: (typeof relatedLists)[number]["moduleKey"]) =>
      key === selfModuleKey ? undefined : resolveLaterModule(key);
    return shownRelatedLists.map((item) => ({
      id: item.id,
      countKey: item.columnKey,
      label: item.title,
      targetId: item.targetId,
      moduleKey: item.moduleKey,
      laterModule: railLaterModule(item.moduleKey),
      railAction: item.railAction
        ? {
            id: item.railAction.id,
            label: item.railAction.label,
            moduleKey: item.railAction.moduleKey,
            laterModule: railLaterModule(item.railAction.moduleKey),
            onAction: item.railAction.onAction,
          }
        : undefined,
    }));
  }, [moduleApiName, shownRelatedLists]);

  const singularLabel = adaptedModule?.singularLabel ?? definition.singularLabel;
  const loading =
    moduleQuery.isLoading || recordQuery.isLoading || usersQuery.isLoading || canvas.loading;

  if (loading) return <RecordLoadingShell definition={definition} />;

  if (recordQuery.isError) {
    if (recordQuery.error instanceof NotFoundError)
      return <RecordNotFound error={recordQuery.error} />;
    throw recordQuery.error;
  }
  if (moduleQuery.isError) throw moduleQuery.error;
  if (usersQuery.isError) throw usersQuery.error;
  if (viewsQueryEnabled && viewsQuery.isError) throw viewsQuery.error;
  if (!listContext && fallbackListQuery && fallbackList.isError) throw fallbackList.error;

  const module = moduleQuery.data;
  const record = recordQuery.data;
  if (!module || !record) return <RecordLoadingShell definition={definition} />;
  const orgFormat = recordFormat(baseFormat, record.fields);

  const orderedIds =
    listContext?.recordIds ?? fallbackList.data?.records.map((row) => row.id) ?? [];
  const backHref =
    listContext?.listHref ??
    (listContext === null ? referringRecordListHref(orgSlug, moduleApiName) : null) ??
    paths.defaultList(orgSlug, definition.tab);

  const { previousId, nextId } = recordNeighborsOnPage(orderedIds, recordId);

  const statusField = module.fields.find((field) => field.apiName === rules.statusRibbon?.field);
  const serverStatus =
    rules.statusRibbon?.readValue(record.fields[rules.statusRibbon.field]) ?? null;
  const displayStatus = statusOverride !== undefined ? statusOverride : serverStatus;
  const displayRecord = rules.statusRibbon
    ? { ...record, fields: { ...record.fields, [rules.statusRibbon.field]: displayStatus } }
    : record;
  const {
    title,
    subtitle,
    subtitleLaterModule,
    subtitleHref,
    portraitIcon,
    hasPortrait,
    recordNavigation,
    titleSuffix,
  } = rules.header(record, {
    orgSlug,
    format: orgFormat,
  });
  const lastUpdate = rules.lastUpdate(
    record,
    suppliedNow ?? new Date(renderedAt ?? Date.now()),
    orgFormat,
  );
  const { hidden: hiddenByRules } = recordLayoutState(module, displayRecord.fields, {
    userId: currentUserId,
    timeZone: baseFormat.timeZone,
  });
  const hidden = new Set([...hiddenByRules, ...scripts.hidden]);
  // Lines made of several fields, such as an address, leave out the hidden ones as well.
  const shownRecord = hidden.size
    ? {
        ...displayRecord,
        fields: {
          ...displayRecord.fields,
          ...Object.fromEntries([...hidden].map((name) => [name, null])),
        },
      }
    : displayRecord;
  const visible = (entry: { field: { apiName: string } }) => !hidden.has(entry.field.apiName);
  const businessFields = businessCardFields(
    rules.businessCard,
    adaptedModule ?? module,
    shownRecord,
  ).filter(visible);
  const sectionMetadata = { ...(adaptedModule ?? module), layout: module.layout };
  const detailSections = withCustomAddressDetails(
    rules.sections(sectionMetadata, shownRecord),
    sectionMetadata,
    shownRecord,
  )
    .flatMap((section) => {
      const shown = section.fields.filter(visible);
      return section.fields.length && !shown.length ? [] : [{ ...section, fields: shown }];
    })
    .map((section) => ({
      ...section,
      title: adapter.getLayoutSectionLabel(moduleApiName, section.title),
      fields: section.fields.map((entry) => ({
        ...entry,
        value:
          (entry.field.custom
            ? null
            : coordinatesText(entry.field.apiName, shownRecord.fields, orgFormat)) ?? entry.value,
      })),
    }));

  const drawnSections = detailSections.flatMap((section) => {
    const fields = section.fields.filter(({ field }) => !rules.unpainted?.(field));
    return section.fields.length && !fields.length ? [] : [{ ...section, fields }];
  });

  const seenOnPage = record.fields;
  const conflictFields = (adaptedModule ?? module).fields;
  async function persistRecord(input: RecordInput, seen = seenOnPage) {
    await scripts.allow(input);
    if (saveRecordOverride)
      return (await saveRecordOverride(input, seen)) === false ? false : undefined;
    const saved = await conflict.save(input, seen, conflictFields, (changes, baseline) =>
      updateRecord.mutateAsync({ id: recordId, input: changes, seen: baseline }),
    );
    if (!saved) return false as const;
    await recordQuery.refetch();
  }

  async function saveFromAction(input: RecordInput) {
    await persistRecord(input);
  }

  async function openDeleteDialog() {
    setDeleteError(null);
    if (hasSeries(moduleApiName)) {
      try {
        setSeries(await fetchSeries(orgSlug, moduleApiName, recordId));
      } catch {
        // Without the answer nobody would be asked whether the later occurrences go too.
        toast({ variant: "danger", title: t("records.series.unknownChange") });
        return;
      }
    }
    setDeleteOpen(true);
  }

  async function confirmDelete(scope: SeriesScope = "this") {
    setDeleteError(null);
    try {
      if (scope === "later") {
        await deleteSeriesFromHere(orgSlug, moduleApiName, recordId);
        refreshAfterRecordDeletion(queryClient, orgSlug, moduleApiName, [recordId]);
      } else await deleteRecords.mutateAsync([recordId]);
      removeRecordFromListContext(orgSlug, moduleApiName, recordId);
      setDeleteOpen(false);
      router.push(backHref);
    } catch (error) {
      const message = error instanceof Error ? error.message : t("records.detail.deleteFailed");
      setDeleteError(message);
      throw error;
    }
  }

  // ADR 0017 §8: profile ∧ `$access`; hidden, not disabled. No provider = nothing gated.
  const moduleFlags = permissions?.modules[moduleApiName];
  const recordAccess = (displayRecord as { $access?: RecordAccess }).$access;
  // ADR 0018 §5: a pending approval leaves edit to approvers and administrators, delete to
  // administrators; the controls the lock would refuse are not offered.
  const mayEdit =
    (moduleFlags?.edit ?? true) &&
    recordAllows(recordAccess, "edit") &&
    (approval?.canEdit ?? true);
  const editForbidden = lock.forbids("edit");
  /** A lock that leaves fields open still lets the member edit those. */
  const canEdit = mayEdit && (!editForbidden || Boolean(lock.info?.lock?.editableFields.length));
  /** The bars above the cards save one field at once, so a refusal must be known beforehand. */
  const canChange = (field: FieldDefinition) =>
    canEdit &&
    !field.readOnly &&
    !lock.holds(field.apiName) &&
    (approval?.editableFields?.includes(field.apiName) ?? true);
  const detailSlots = buildDetailSlots?.({
    module,
    record: displayRecord,
    orgSlug,
    saveRecord: saveFromAction,
    beforeSave: scripts.allow,
    canChange,
  });
  const canDelete =
    (moduleFlags?.delete ?? true) &&
    recordAllows(recordAccess, "delete") &&
    (approval?.canDelete ?? true) &&
    !lock.forbids("delete");
  const canCreate = moduleFlags?.create ?? true;
  const canChangeOwner =
    (moduleFlags?.changeOwner ?? true) &&
    mayEdit &&
    (approval?.editableFields?.includes("Owner") ?? true) &&
    !sharing?.ownerFixed &&
    !lock.forbids("change_owner");
  // The profile's convert tool is about leads. A document offers the targets the user may create.
  const canConvert =
    (moduleApiName !== "Leads" || (moduleFlags?.convert ?? true)) &&
    mayEdit &&
    !lock.forbids("convert");
  // A merge edits one record and deletes the others, so no lock allows it.
  const canMerge = (moduleFlags?.merge ?? true) && mayEdit && !LOCK_ACTIONS.some(lock.forbids);
  const canPrint = moduleFlags?.print ?? true;
  const canEnrollCadence =
    ["Leads", "Contacts", "Accounts", "Deals"].includes(moduleApiName) &&
    (moduleFlags?.enrollCadence ?? true) &&
    mayEdit;
  const canSendEmail = (moduleFlags?.sendEmail ?? true) && !lock.forbids("send_email");
  const showTimeline = permissions ? permissions.tools.recordTimeline : true;
  const hiddenActionIds = new Set<string>([
    ...(canEdit ? [] : ["edit", "service-state"]),
    ...APPOINTMENT_ACTIONS.flatMap((action) =>
      canEdit && permissions?.features.appointments?.[action] !== false
        ? []
        : [`appointment-${action}`],
    ),
    ...(canDelete ? [] : ["delete"]),
    ...(canCreate ? [] : ["clone"]),
    ...(canChangeOwner ? [] : ["change-owner"]),
    ...(canConvert ? [] : ["convert"]),
    ...(canMerge ? [] : ["find-merge-duplicates"]),
    ...(canPrint ? [] : ["print-preview", "export-pdf", "mail-merge"]),
    ...((moduleFlags?.share ?? true) ? [] : ["share"]),
    ...(canEnrollCadence ? [] : ["enroll-cadence"]),
    ...(canSendEmail ? [] : ["send-email"]),
    ...(moduleAllows(permissions, "Projects", "create")
      ? []
      : ["create-project", "save-as-template"]),
  ]);

  const thisPage = { name: title, href: paths.record(orgSlug, definition.tab, recordId) };
  const recordMenu = rules.moreOptions({
    onEdit: () => router.push(paths.edit(orgSlug, definition.tab, recordId)),
    onClone: () => router.push(paths.clone(orgSlug, definition.tab, recordId)),
    onDelete: () => void openDeleteDialog(),
    onEnrollCadence: canEnrollCadence ? () => setEnrollCadenceOpen(true) : undefined,
    ...(definition.merge
      ? {
          onFindMergeDuplicates: () => router.push(paths.merge(orgSlug, definition.tab, recordId)),
        }
      : {}),
    ...(supportsPrint(moduleApiName)
      ? {
          onPrintPreview: () =>
            window.open(
              moduleRecordPrintPath(orgSlug, definition.tab, recordId),
              "_blank",
              "noopener",
            ),
          onExportPdf: () =>
            router.push(moduleRecordPrintPath(orgSlug, definition.tab, recordId, { pdf: true })),
        }
      : {}),
  });
  const moreMenuGroups = setup.connect(recordMenu, {
    ...thisPage,
    module: singularLabel,
    organize: hasRelatedLists ? () => setOrganizeOpen(true) : undefined,
  });

  const lockTarget = {
    orgSlug,
    module: moduleApiName,
    recordId,
    onChanged: () => void recordQuery.refetch(),
  };
  // The menus of the modules an administrator made have no row of their own for it.
  const madeMacroGroup =
    hasMacros(moduleApiName) &&
    !moreMenuGroups.some(({ items }) => items.some(({ id }) => id === "run-macro"))
      ? [{ id: "macros", items: [{ id: "run-macro", label: t("records.chrome.runMacro") }] }]
      : [];
  const lockGroup = lock.info?.canLock
    ? [
        {
          id: "locking",
          items: [
            { id: "lock", label: t("recordUi.lock.lock"), onAction: () => setLockOpen(true) },
          ],
        },
      ]
    : [];

  // Module rules supply the optional status ribbon after the update label.
  // Accounts and Contacts draw the update label in the tab row instead (AD-35 / D-35).
  const lastUpdateInTabRow = rules.lastUpdatePlacement === "tab-row";
  const statusBar =
    statusField && StatusSection ? (
      <StatusSection
        module={moduleApiName}
        recordId={recordId}
        field={statusField}
        value={displayStatus}
        onValueChange={setStatusOverride}
        beforeSave={scripts.allow}
        readOnly={!canChange(statusField) || blueprint?.field === statusField.apiName}
      />
    ) : null;
  const businessCard = (
    <BusinessCard fields={businessFields} ownerNames={ownerNames} format={orgFormat} />
  );
  const ruleScores = (
    <>
      <TerritoryCard module={moduleApiName} record={record} />
      <SegmentCard module={moduleApiName} record={record} />
      <AbmCard module={moduleApiName} record={record} />
      <RuleScores module={moduleApiName} record={record} />
    </>
  );
  const relatedContext = {
    orgSlug,
    parentMetadata: moduleQuery.data,
    record,
    module: moduleApiName,
    recordPath: (targetModule: ModuleApiName, id: RecordId) =>
      paths.record(orgSlug, targetModule, id),
    navigate: (path: string) => router.push(path),
  };
  const designed = Boolean(canvas.design) && !canvas.standard;
  // A page without the list of related lists, designed ones too, shows the links as a card.
  const linksCard = (
    <RecordLinks orgSlug={orgSlug} module={moduleApiName} recordId={recordId} place="card" />
  );
  const overview = (
    <RecordFilesProvider module={moduleApiName} recordId={record.id}>
      <NumericDatesProvider value={NUMERIC_DATE_MODULES.has(moduleApiName)}>
        <AllDayProvider value={record.fields.All_day === true}>
          <RecordCallProvider
            value={
              createsActivities(moduleApiName)
                ? () =>
                    openActivityCreate(
                      orgSlug,
                      "Calls",
                      moduleApiName,
                      record,
                      (path) => router.push(path),
                      paths.record(orgSlug, definition.tab, recordId),
                    )
                : null
            }
          >
            {scripts.notices}
            {approval ? (
              <RecordApprovalNotice
                approval={approval}
                resubmit={async () => {
                  await resubmitRecordApproval(
                    orgSlug,
                    moduleApiName,
                    recordId,
                    approval.requestId,
                  );
                  await Promise.all([
                    queryClient.invalidateQueries({
                      queryKey: recordApprovalKey(orgSlug, moduleApiName, recordId),
                    }),
                    recordQuery.refetch(),
                  ]);
                  refreshModuleLists();
                }}
              />
            ) : null}
            {moduleApiName === DEAL_REGISTRATIONS && (
              <RegistrationReview orgSlug={orgSlug} recordId={recordId} />
            )}
            <PrivacyNotice orgSlug={orgSlug} module={moduleApiName} recordId={recordId} />
            {lock.info?.lock ? (
              <RecordLockNotice
                {...lockTarget}
                lock={lock.info.lock}
                metadata={module}
                userNames={ownerNames}
              />
            ) : null}
            {blueprint ? (
              <BlueprintStrip
                orgSlug={orgSlug}
                module={moduleApiName}
                recordId={recordId}
                status={blueprint}
                onMoved={() => setStatusOverride(undefined)}
              />
            ) : null}
            {orgSlug ? (
              <>
                <RecordKiosks orgSlug={orgSlug} module={moduleApiName} recordId={recordId} />
                <RecordWidgetButtons orgSlug={orgSlug} module={moduleApiName} recordId={recordId} />
              </>
            ) : null}
            {buttonWindow}
            {lastUpdate && !lastUpdateInTabRow ? <LastUpdateLabel text={lastUpdate} /> : null}
            {designed ? null : statusBar}
            <RecordMasksProvider module={moduleApiName} record={record}>
              <InlineEditProvider
                key={recordId}
                eligible={(field) =>
                  canChange(field) &&
                  field.apiName !== blueprint?.field &&
                  rules.inlineEditable(field)
                }
                users={(usersQuery.data ?? []).map((user) => ({
                  id: user.userId,
                  name: user.name,
                  email: user.email,
                }))}
                ownerNames={ownerNames}
                recordPath={(targetModule, id) => {
                  const targetDef = moduleEntry(targetModule);
                  return paths.record(
                    orgSlug,
                    (targetDef?.tab ?? targetModule) as ModuleApiName,
                    id,
                  );
                }}
                offered={(field) =>
                  offeredField(module.fieldDependencies, field, displayRecord.fields)
                }
                save={persistRecord}
                module={moduleApiName}
                recordId={recordId}
              >
                <PlacedButtonsProvider value={customButtons}>
                  <DesignedCards
                    canvas={canvas}
                    record={shownRecord}
                    fields={(adaptedModule ?? module).fields.filter(
                      ({ apiName }) => !hidden.has(apiName),
                    )}
                    businessFields={businessFields}
                    sections={detailSections}
                    relatedLists={relatedLists}
                    relatedContext={relatedContext}
                    ownerNames={ownerNames}
                    format={orgFormat}
                    blocks={{ status: statusBar, card: businessCard, scores: ruleScores }}
                  >
                    {detailSlots?.overviewPrefix}
                    {businessCard}
                    {rules.BetweenCards ? <rules.BetweenCards record={displayRecord} /> : null}
                    {detailSlots?.contactSummary ??
                      (rules.linkedContactSummary && linkedContactSummaryPath ? (
                        <AccountsLinkedContactSummary
                          accountRecord={displayRecord}
                          contactRecordPath={linkedContactSummaryPath}
                        />
                      ) : null)}
                    {rules.linkedParties ? (
                      <LinkedPartiesCard
                        record={shownRecord}
                        fields={rules.linkedParties}
                        orgSlug={orgSlug}
                      />
                    ) : null}
                    <DetailsCard
                      sections={drawnSections}
                      ownerNames={ownerNames}
                      format={orgFormat}
                      railLayout={railVisible ? "shown" : "hidden"}
                      activity={activityLayout}
                    />
                    {ruleScores}
                    {hasRelatedLists ? null : linksCard}
                    {/* A narrow window has no room for the side column, which holds the links. */}
                    {hasRelatedLists && rules.SidePanel ? (
                      <div className="hidden @max-[900px]:block">
                        <RecordLinks
                          orgSlug={orgSlug}
                          module={moduleApiName}
                          recordId={recordId}
                          place="card"
                          offerAdd={Boolean(rules.relatedListRail?.linksGroup)}
                        />
                      </div>
                    ) : null}
                    {hasRelatedLists ? (
                      <RelatedCardsContainer
                        relatedLists={shownRelatedLists}
                        footer={{
                          onAddRelatedList: () => setOrganizeOpen(true),
                          canvas,
                          onCreatePage: setup.customize.newDesign
                            ? () => setup.openSettings(setup.customize.newDesign ?? "", thisPage)
                            : undefined,
                        }}
                        context={relatedContext}
                      />
                    ) : null}
                  </DesignedCards>
                </PlacedButtonsProvider>
                {canvas.design && !canvas.standard ? linksCard : null}
                {orgSlug ? (
                  <RecordComponents
                    orgSlug={orgSlug}
                    module={moduleApiName}
                    recordId={recordId}
                    version={String(record.fields.Modified_Time ?? "")}
                  />
                ) : null}
              </InlineEditProvider>
            </RecordMasksProvider>
            <RecordPrivacySection
              orgSlug={orgSlug}
              module={moduleApiName}
              recordId={recordId}
              editHref={paths.edit(orgSlug, definition.tab, recordId)}
              listHref={paths.defaultList(orgSlug, definition.tab)}
              users={ownerNames}
            />
          </RecordCallProvider>
        </AllDayProvider>
      </NumericDatesProvider>
    </RecordFilesProvider>
  );

  const optionLabel = (text: string) => {
    const translated = recordLabel(text);
    return translated !== text ? translated : adapter.getRelatedListTitle("", text);
  };
  const timeline = (
    <TimelineSurface
      subtabs={rules.timeline.subtabs}
      activeSubtabId={timelineTab}
      onSubtabChange={setTimelineTab}
    >
      {timelineTab === "interactions" ? (
        <RecordInteractions orgSlug={orgSlug} module={moduleApiName} recordId={recordId} />
      ) : (
        <RecordTimelineHistory
          key={`${moduleApiName}:${recordId}`}
          module={moduleApiName}
          recordId={recordId}
          heading={t("records.chrome.timelineHistory")}
          filterButtonLabel={t("recordUi.timeline.historyFilter")}
          format={orgFormat}
          initialFilterExpanded={false}
          modulesLabel={t("recordUi.search.modules")}
          modulesAllLabel={t("records.chrome.allModules")}
          moduleOptions={rules.timeline.modules.map((option) => ({
            ...option,
            label: optionLabel(option.label),
          }))}
          usersLabel={t("recordUi.timeline.users")}
          usersAllLabel={t("recordUi.timeline.allUsers")}
          userOptions={timelineUserOptions}
          timeLabel={t("records.reminder.time")}
          sourcesLabel={t("recordUi.timeline.sources")}
          sourcesAllLabel={t("recordUi.timeline.allSources")}
          sourceOptions={[
            ...rules.timeline.sources.map((option) => ({
              ...option,
              label: optionLabel(option.label),
            })),
            { id: "blueprint", label: t("blueprints.blueprint") },
            { id: "macro", label: t("macros.timeline") },
          ]}
          applyLabel={t("records.filter.apply")}
          onApply={() => {}}
        />
      )}
    </TimelineSurface>
  );

  const railChrome = rules.relatedListRail;
  const relatedRailFooter = hasRelatedLists ? (
    <div className="pt-2 mt-2 flex flex-col gap-1">
      <button
        type="button"
        onClick={() => setOrganizeOpen(true)}
        className="flex items-center h-(--size-menu-item-height) px-(--size-record-rail-text-inset) text-md font-normal text-primary hover:underline text-start"
      >
        {t("records.detail.addRelatedList")}
      </button>
      {detailSlots?.relatedRailAfterFooter}
      <RecordLinks
        orgSlug={orgSlug}
        module={moduleApiName}
        recordId={recordId}
        place="rail"
        offerAdd={Boolean(railChrome?.linksGroup)}
      />
    </div>
  ) : undefined;

  return (
    <>
      {conflict.dialog}
      {headerConfirm ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => {
            if (!open && !headerConfirmBusy) setHeaderConfirm(null);
          }}
          title={headerConfirm.title}
          message={headerConfirm.message}
          confirmLabel={headerConfirm.confirmLabel}
          details={
            headerConfirm.links?.length ? (
              <ul className="mb-(--size-confirm-dialog-message-actions-gap) text-md">
                {headerConfirm.links.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href}>{link.label}</Link>
                  </li>
                ))}
              </ul>
            ) : undefined
          }
          cancelLabel={t("common.actions.close")}
          busy={headerConfirmBusy}
          errorMessage={headerConfirmError}
          onConfirm={async () => {
            setHeaderConfirmBusy(true);
            setHeaderConfirmError(null);
            try {
              await headerConfirm.onConfirm();
              setHeaderConfirm(null);
            } catch (error) {
              setHeaderConfirmError(
                error instanceof Error ? error.message : t("common.errorShort"),
              );
            } finally {
              setHeaderConfirmBusy(false);
            }
          }}
        />
      ) : null}
      {deleteOpen && series ? (
        <SeriesScopeDialog
          action="delete"
          busy={seriesBusy}
          errorMessage={deleteError}
          onCancel={() => setDeleteOpen(false)}
          onChoose={(scope) => {
            setSeriesBusy(true);
            // `confirmDelete` shows the error in the dialog.
            void confirmDelete(scope)
              .catch(() => {})
              .finally(() => setSeriesBusy(false));
          }}
        />
      ) : null}
      {deleteOpen && !series ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => {
            if (!open && !deleteRecords.isPending) setDeleteOpen(false);
          }}
          appearance="record-delete"
          cancelVariant="recordSelector"
          title={t("records.detail.deleteMessage", { name: title })}
          details={
            deletedWith(moduleApiName).includes("Activities") ? (
              <p className="mb-(--size-confirm-dialog-title-gap) rounded-md bg-amber-100 px-3 py-2 text-md text-text">
                {t("records.detail.deleteActivityNote")}
              </p>
            ) : null
          }
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          busy={deleteRecords.isPending}
          errorMessage={deleteError}
          onConfirm={() => confirmDelete()}
        />
      ) : null}
      {hasRelatedLists ? (
        <OrganizeRelatedListsDialog
          isOpen={organizeOpen}
          lists={relatedLists.map((item) => ({ id: item.id, label: item.title }))}
          layout={listLayout}
          onSave={setListLayout}
          onEditLayout={
            setup.customize.layouts
              ? () => setup.openSettings(setup.customize.layouts ?? "", thisPage)
              : undefined
          }
          onClose={() => setOrganizeOpen(false)}
        />
      ) : null}
      {enrollCadenceOpen && ["Leads", "Contacts", "Accounts", "Deals"].includes(moduleApiName) ? (
        <EnrollCadenceDialog
          isOpen
          onOpenChange={setEnrollCadenceOpen}
          orgSlug={orgSlug}
          module={moduleApiName as "Leads" | "Contacts" | "Accounts" | "Deals"}
          recordIds={[recordId]}
        />
      ) : null}
      {setup.dialog(
        rules
          .businessCard(adaptedModule ?? module, displayRecord)
          .map((entry) => entry.field.apiName),
        singularLabel,
      )}
      {lockOpen ? <LockRecordDialog {...lockTarget} onClose={() => setLockOpen(false)} /> : null}
      {headerDialog?.(() => {
        setHeaderDialog(null);
        void recordQuery.refetch();
      })}
      {compose ? (
        <RecordCompose
          {...compose}
          record={{ module: moduleApiName, id: recordId }}
          recipient={
            compose.recipient === undefined
              ? recordRecipient(displayRecord.fields)
              : compose.recipient
          }
          onClose={() => setCompose(null)}
          onSent={() => toast({ variant: "success", title: t("modules.emails.sendSuccess") })}
        />
      ) : null}
      {macroId ? (
        <MacroDialog
          orgSlug={orgSlug}
          module={moduleApiName}
          recordIds={[recordId]}
          show={{ macro: macroId }}
          onDone={() => void recordQuery.refetch()}
          onClose={() => setMacroId(null)}
        />
      ) : null}
      {mergeOpen ? (
        <MergeDialog
          orgSlug={orgSlug}
          module={moduleApiName}
          recordIds={[recordId]}
          recipient={recordRecipient(displayRecord.fields)}
          onClose={() => setMergeOpen(false)}
        />
      ) : null}
      <WidgetMail
        recordId={recordId}
        refused={
          canSendEmail ? null : lock.forbids("send_email") ? "record_locked" : "permission_denied"
        }
        isOpen={compose !== null}
        onOpen={setCompose}
      >
        <RelatedCountsProvider key={recordId}>
          <DesignedRecordFrame
            canvas={canvas}
            header={
              <RecordHeader
                title={title}
                subtitle={subtitle}
                subtitleLaterModule={subtitleLaterModule}
                subtitleHref={subtitleHref}
                portraitIcon={portraitIcon ?? rules.portraitIcon}
                renderPortrait={(icon) => (
                  <RecordPortrait
                    module={moduleApiName}
                    recordId={recordId}
                    value={shownRecord.fields.Record_Image}
                    fallback={icon}
                  />
                )}
                showPortrait={hasPortrait ?? rules.hasPortrait ?? true}
                portraitAppearance={rules.portraitAppearance}
                showRecordNavigation={recordNavigation ?? rules.recordNavigation ?? true}
                tagsContent={
                  module.fields.some((field) => field.apiName === "Tag") ? (
                    <RecordTags
                      key={`${orgSlug}:${definition.apiName}:${recordId}`}
                      orgSlug={orgSlug}
                      module={definition.apiName}
                      recordId={recordId}
                      label={t("records.actions.addTags")}
                      readOnly={lock.forbids("tags")}
                    />
                  ) : undefined
                }
                back={{ label: t("common.actions.back"), href: backHref }}
                titleGlyph={rules.titleGlyph}
                lockedLabel={lock.locked ? t("recordUi.lock.icon") : undefined}
                shared={sharing?.type}
                titleSuffix={titleSuffix}
                commands={(rules.buildHeaderCommands
                  ? rules.buildHeaderCommands(displayRecord, {
                      editHref: paths.edit(orgSlug, definition.tab, recordId),
                      orgSlug,
                      text: translator(language),
                      save: saveFromAction,
                      navigate: (href) => router.push(href),
                      confirm: (request) => {
                        setHeaderConfirmError(null);
                        setHeaderConfirm(request);
                      },
                      dialog: (content) => setHeaderDialog(() => content),
                      convertTo: (target) => convertDocument.mutateAsync(target),
                      convertTargets,
                      findRecords: recordService
                        ? async (module, query) => (await recordService.list(module, query)).records
                        : undefined,
                    })
                  : [
                      ...(rules.headerCommands ?? []),
                      {
                        id: "edit",
                        label: t("common.actions.edit"),
                        variant: "secondary" as const,
                        href: paths.edit(orgSlug, definition.tab, recordId),
                      },
                      ...(moduleQuery.data
                        ? (rules.recordCommands?.(displayRecord, moduleQuery.data, (content) =>
                            setHeaderDialog(() => content),
                          ) ?? [])
                        : []),
                    ]
                )
                  .filter((command) => !hiddenActionIds.has(command.id))
                  .map((command): RecordCommand => {
                    const label = recordLabel(command.label);
                    if (command.id === "send-email") {
                      const { id, variant } = command;
                      return { id, label, variant, onPress: () => setCompose({}) };
                    }
                    if (command.menu) {
                      return {
                        ...command,
                        label,
                        menu: command.menu.map((item) => ({
                          ...item,
                          label: recordLabel(item.label),
                        })),
                      };
                    }
                    return {
                      ...command,
                      label,
                    };
                  })}
                customButtons={{
                  buttons: customButtons.at("details").map((button) => ({
                    id: button.id,
                    label: button.name,
                    onPress: () => customButtons.press(button, { recordIds: [recordId] }),
                  })),
                  menuLabel: t("customActions.buttons.more"),
                  links: (
                    [
                      ["newButton", t("records.chrome.createButton")],
                      ["buttons", t("customActions.buttons.manage")],
                    ] as const
                  ).flatMap(([id, label]) => {
                    const path = setup.customize[id];
                    return path
                      ? { id, label, onPress: () => setup.openSettings(path, thisPage) }
                      : [];
                  }),
                }}
                onMenuOpen={() => setMenuOpened(true)}
                menuGroups={[
                  ...moreMenuGroups,
                  ...madeMacroGroup,
                  ...lockGroup,
                  ...(followGroup ? [followGroup] : []),
                ]
                  .map((group) => ({
                    ...group,
                    items: group.items.filter((item) => !hiddenActionIds.has(item.id)),
                  }))
                  .filter((group) => group.items.length > 0)
                  .map((group) => ({
                    ...group,
                    items: group.items.map((item) => ({
                      ...item,
                      label: recordLabel(item.label),
                      ...(item.id === "send-email" ? { onAction: () => setCompose({}) } : {}),
                      ...(item.id === "mail-merge" && isMergeModule(moduleApiName)
                        ? { laterModule: undefined, onAction: () => setMergeOpen(true) }
                        : {}),
                      ...(item.id === "export-meeting"
                        ? { onAction: () => downloadIcs([record], "meeting.ics") }
                        : {}),
                      ...(item.id === "run-macro"
                        ? { laterModule: undefined, submenu: macroRows(title) }
                        : {}),
                    })),
                  }))}
                moreLabel={t("records.actions.moreOptions")}
                previousLabel={t("records.detail.previousRecord")}
                nextLabel={t("records.detail.nextRecord")}
                previousHref={
                  previousId ? paths.record(orgSlug, definition.tab, previousId) : undefined
                }
                nextHref={nextId ? paths.record(orgSlug, definition.tab, nextId) : undefined}
              />
            }
            relatedListLabel={t("records.detail.relatedList")}
            relatedEntries={relatedEntries}
            relatedRailHeaderAction={
              hasRelatedLists ? (
                <Button
                  variant="icon"
                  size="compact"
                  aria-label={t("records.detail.organizeTitle")}
                  onPress={() => setOrganizeOpen(true)}
                >
                  <Icons.sort aria-hidden className="size-4" />
                </Button>
              ) : undefined
            }
            relatedRailFooter={relatedRailFooter}
            tabRowEnd={
              lastUpdateInTabRow && lastUpdate ? (
                <LastUpdateLabel text={lastUpdate} inTabRow />
              ) : undefined
            }
            tabsLabel={t("records.detail.recordDetail")}
            selectedTabId={selectedTabId}
            onTabChange={setSelectedTabId}
            tabs={[
              { id: "overview", label: t("records.detail.overview"), content: overview },
              ...(showTimeline
                ? [{ id: "timeline", label: t("records.detail.timeline"), content: timeline }]
                : []),
              ...(feedsAccess.view && hasRecordFeed(definition.apiName)
                ? [
                    {
                      id: "feeds",
                      label: t("feeds.tab"),
                      content: (
                        <RecordFeedTab
                          orgSlug={orgSlug}
                          module={definition.apiName}
                          recordId={recordId}
                        />
                      ),
                    },
                  ]
                : []),
            ]}
            relatedRailVisible={railVisible}
            onRailVisibleChange={setRailVisible}
            sidePanel={
              rules.SidePanel ? (
                <rules.SidePanel record={displayRecord} orgSlug={orgSlug} />
              ) : undefined
            }
            scrollTopLabel={t("records.detail.scrollToTop")}
          />
        </RelatedCountsProvider>
      </WidgetMail>
    </>
  );
}
