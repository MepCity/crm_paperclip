"use client";

import { foldCase } from "@crm/core/text";
import "@/components/parts.css";

import type {
  ActivityFilterValue,
  CampaignFilterValue,
  RelatedModuleFilter,
  SystemFiltersValue,
} from "@crm/core/records";
import { MAX_RELATED_MODULE_FILTERS } from "@crm/core/records/related-module-filters";
import { type CSSProperties, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Disclosure } from "@/components/ui/disclosure";
import type { ModuleKey } from "@/components/ui/later-module";
import type { MultiSelectOption } from "@/components/ui/multi-select";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { usePermissions } from "@/lib/access";
import { isShutModule } from "@/lib/access/module-allows";
import { DEFAULT_TIME_ZONE } from "@/lib/locale";
import { activityFilterToCriteria } from "@/lib/records/filter-criteria";
import type { AppliedFilter } from "@/lib/records/filter-operators";
import { useModuleTags } from "@/lib/records/tags";
import { ActivityFilterEditor } from "./activity-filter-editor";
import { CampaignFilterEditor } from "./campaign-filter-editor";
import {
  draftOperator,
  type FilterDraft,
  FilterEditor,
  type FilterEditorDefinition,
  initialFilterDraft,
  isFilterComplete,
} from "./filter-editor";
import {
  initialRelatedModuleDraft,
  type RelatedModuleDraft,
  type RelatedModuleFilterConfig,
  RelatedModuleFilterEditor,
  relatedModuleIsComplete,
  relatedModuleValue,
} from "./related-module-filter-editor";
import {
  initialSystemFilterDraft,
  isSystemFilterComplete,
  type SystemEditorKind,
  type SystemEditorOptions,
  type SystemFilterDraft,
  SystemFilterEditor,
  systemFilterValue,
} from "./system-filter-editor";

export interface FilterItem {
  id: string;
  label: string;
  /** The organization named this field; its label is never translated. */
  custom?: boolean;
  disabled?: boolean;
  editor?: FilterEditorDefinition;
  systemEditor?: "activities" | "campaigns" | SystemEditorKind;
  systemOptions?: SystemEditorOptions;
  /** Related-module row (Filter By Related Modules): editor config supplied by the module. */
  relatedModule?: RelatedModuleFilterConfig;
  laterModule?: ModuleKey;
}

export interface FilterGroup {
  id: string;
  label: string;
  items: FilterItem[];
}

export const MIN_FILTER_PANEL_WIDTH = 202;
export const MAX_FILTER_PANEL_WIDTH = 302;
export const DEFAULT_FILTER_PANEL_WIDTH = MIN_FILTER_PANEL_WIDTH;

export const clampFilterPanelWidth = (width: number): number =>
  Math.min(MAX_FILTER_PANEL_WIDTH, Math.max(MIN_FILTER_PANEL_WIDTH, Math.round(width)));

const FILTER_RESIZE_KEY_STEP = 20;

export interface FilterPanelProps {
  title: string;
  searchLabel: string;
  searchPlaceholder: string;
  groups: readonly FilterGroup[];
  selectedIds: readonly string[];
  onSelectionChange: (selectedIds: string[]) => void;
  /** Applied values used to seed editors when the panel mounts. */
  initialFilters?: readonly AppliedFilter[];
  initialActivityFilter?: ActivityFilterValue | null;
  initialCampaignFilter?: CampaignFilterValue | null;
  initialSystemDrafts?: Readonly<Record<string, SystemFilterDraft>>;
  initialRelatedDrafts?: Readonly<Record<string, RelatedModuleDraft>>;
  userOptions?: readonly MultiSelectOption[];
  timeZone?: string;
  campaignOptions?: readonly MultiSelectOption[];
  onApply?: (
    filters: AppliedFilter[],
    activityFilter?: ActivityFilterValue | null,
    campaignFilter?: CampaignFilterValue | null,
    systemFilters?: SystemFiltersValue | null,
    systemDrafts?: Record<string, SystemFilterDraft>,
    relatedModules?: RelatedModuleFilter[] | null,
    relatedDrafts?: Record<string, RelatedModuleDraft>,
  ) => void;
  onClear?: () => void;
  /** Shown above the footer actions when a server-side filter validation fails. */
  applyErrorMessage?: string | null;
  /** The person's saved filters, above the title. */
  savedFilters?: ReactNode;
  /** Width in px (202–302); defaults to 202. */
  width?: number;
  /** Live width while the right edge is being dragged; null once dragging ends. */
  onWidthDraft?: (width: number | null) => void;
  /** Commits a resized width, or null to restore the default 202px width. */
  onWidthResize?: (width: number | null) => void;
}

function isSystemItem(item: FilterItem): boolean {
  return Boolean(item.systemEditor && !["activities", "campaigns"].includes(item.systemEditor));
}

const DEFAULT_ACTIVITY_FILTER: ActivityFilterValue = {
  choice: "activity_due",
  range: "today_overdue",
};

const DEFAULT_CAMPAIGN_FILTER: CampaignFilterValue = {
  campaignIds: [],
  memberStatuses: undefined,
};

export function FilterPanel({
  title,
  searchLabel,
  searchPlaceholder,
  groups,
  selectedIds,
  onSelectionChange,
  initialFilters = [],
  initialActivityFilter = null,
  initialCampaignFilter = null,
  initialSystemDrafts = {},
  initialRelatedDrafts = {},
  userOptions = [],
  timeZone = DEFAULT_TIME_ZONE,
  campaignOptions,
  onApply,
  onClear,
  applyErrorMessage,
  savedFilters,
  width,
  onWidthDraft,
  onWidthResize,
}: FilterPanelProps) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const permissions = usePermissions();
  const [systemDrafts, setSystemDrafts] = useState<Record<string, SystemFilterDraft>>(() => ({
    ...initialSystemDrafts,
  }));
  const [relatedDrafts, setRelatedDrafts] = useState<Record<string, RelatedModuleDraft>>(() => ({
    ...initialRelatedDrafts,
  }));
  const tagModule = groups
    .flatMap((group) => group.items)
    .find((item) => selectedIds.includes(item.id) && item.editor?.tagModule)?.editor?.tagModule;
  const tags = useModuleTags(tagModule);
  const nameOf = (item: FilterItem) => adapter.getNamedLabel(item.label, item.custom);
  const byShownName = (a: FilterItem, b: FilterItem) =>
    nameOf(a).localeCompare(nameOf(b), adapter.language);
  // The reference compares letter codes here and keeps cadences at the end.
  const bySystemOrder = (a: FilterItem, b: FilterItem) =>
    Number(a.label === "Cadences") - Number(b.label === "Cadences") ||
    (nameOf(a) < nameOf(b) ? -1 : 1);
  const resolvedGroups = groups.map((group) => ({
    ...group,
    items: [...group.items].sort(group.id === "system" ? bySystemOrder : byShownName).map((item) =>
      item.editor?.tagModule
        ? {
            ...item,
            editor: {
              ...item.editor,
              tagStatus: tags.status,
              options: tags.tags.map((tag) => ({
                id: tag.id,
                label: tag.name,
                color: tag.color,
              })),
            },
          }
        : item,
    ),
  }));
  const titleId = useId();
  const [drafts, setDrafts] = useState<Record<string, FilterDraft>>(() =>
    Object.fromEntries(initialFilters.map(({ itemId, ...draft }) => [itemId, draft])),
  );
  const [activityDraft, setActivityDraft] = useState<ActivityFilterValue>(
    () => initialActivityFilter ?? DEFAULT_ACTIVITY_FILTER,
  );
  const [campaignDraft, setCampaignDraft] = useState<CampaignFilterValue>(
    () => initialCampaignFilter ?? DEFAULT_CAMPAIGN_FILTER,
  );

  useEffect(() => {
    setActivityDraft(initialActivityFilter ?? DEFAULT_ACTIVITY_FILTER);
  }, [initialActivityFilter]);

  useEffect(() => {
    setCampaignDraft(initialCampaignFilter ?? DEFAULT_CAMPAIGN_FILTER);
  }, [initialCampaignFilter]);

  // External deselection (including page-level reset) must discard drafts too.
  useEffect(() => {
    setSystemDrafts((current) => {
      const entries = Object.entries(current).filter(([id]) => selectedIds.includes(id));
      return entries.length === Object.keys(current).length ? current : Object.fromEntries(entries);
    });
    setRelatedDrafts((current) => {
      const entries = Object.entries(current).filter(([id]) => selectedIds.includes(id));
      return entries.length === Object.keys(current).length ? current : Object.fromEntries(entries);
    });
    setDrafts((current) => {
      const entries = Object.entries(current).filter(([id]) => selectedIds.includes(id));
      return entries.length === Object.keys(current).length ? current : Object.fromEntries(entries);
    });
  }, [selectedIds]);

  const isActivityItem = (item: FilterItem) =>
    item.systemEditor === "activities" ||
    item.id === "Activities" ||
    item.id === "activities" ||
    (item.label === "Activities" && !item.laterModule && !item.disabled);

  const isCampaignItem = (item: FilterItem) =>
    item.systemEditor === "campaigns" ||
    item.id === "Campaigns" ||
    item.id === "campaigns" ||
    (item.label === "Campaigns" && !item.laterModule && !item.disabled);

  const selectedFieldItems = resolvedGroups
    .flatMap((group) => group.items)
    .filter((item) => selectedIds.includes(item.id) && item.editor);
  const selectedActivityItem = groups
    .flatMap((group) => group.items)
    .find((item) => selectedIds.includes(item.id) && isActivityItem(item));
  const selectedCampaignItem = groups
    .flatMap((group) => group.items)
    .find((item) => selectedIds.includes(item.id) && isCampaignItem(item));
  const selectedSystemItems = groups
    .flatMap((group) => group.items)
    .filter((item) => selectedIds.includes(item.id) && isSystemItem(item));
  const selectedRelatedItems = groups
    .flatMap((group) => group.items)
    .filter((item) => selectedIds.includes(item.id) && item.relatedModule);
  const hasSelectedItems =
    selectedSystemItems.length > 0 ||
    selectedRelatedItems.length > 0 ||
    selectedFieldItems.length > 0 ||
    Boolean(selectedActivityItem) ||
    Boolean(selectedCampaignItem);
  const completed =
    selectedRelatedItems.every((item) =>
      relatedModuleIsComplete(relatedDrafts[item.id] ?? initialRelatedModuleDraft()),
    ) &&
    selectedSystemItems.every((item) =>
      isSystemFilterComplete(
        item.systemEditor as SystemEditorKind,
        systemDrafts[item.id] ?? initialSystemFilterDraft(item.systemEditor as SystemEditorKind),
        item.systemOptions,
        userOptions,
      ),
    ) &&
    selectedFieldItems.every(
      (item) =>
        item.editor &&
        isFilterComplete(item.editor, drafts[item.id] ?? initialFilterDraft(item.editor)),
    ) &&
    (!selectedCampaignItem ||
      (campaignDraft.campaignIds.length >= 1 && campaignDraft.campaignIds.length <= 5));
  const emptyTagOnly =
    selectedIds.length === 1 &&
    selectedFieldItems.length === 1 &&
    selectedFieldItems[0]?.editor?.fieldType === "tag" &&
    tags.status === "ready";
  const [query, setQuery] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(new Set());
  // The modules of an app that is not installed are not offered (ADR 0059).
  const isOffered = ({ id, relatedModule }: FilterItem) =>
    !relatedModule ||
    selectedIds.includes(id) ||
    !isShutModule(permissions, relatedModule.fieldModule);
  const visibleGroups = resolvedGroups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          isOffered(item) &&
          foldCase(adapter.getNamedLabel(item.label, item.custom)).includes(foldCase(query)),
      ),
    }))
    .filter((group) => group.items.length > 0);

  const effectiveWidth = width === undefined ? undefined : clampFilterPanelWidth(width);
  const panelStyle =
    effectiveWidth === undefined
      ? undefined
      : ({ "--filter-panel-width": `${effectiveWidth}px` } as CSSProperties);

  return (
    <section
      aria-labelledby={titleId}
      style={panelStyle}
      className="filter-panel box-border shrink-0 rounded-md border border-panel-border bg-surface pl-(--size-list-filter-padding) pr-(--size-list-filter-search-end-inset)"
    >
      {savedFilters}
      <h2
        id={titleId}
        title={title}
        className="m-0 pt-(--size-list-filter-title-inset-top) mb-(--size-list-filter-heading-to-search) text-md font-bold text-text"
      >
        <span className="block truncate leading-(--size-list-filter-title-line) py-1 -my-1">
          {title}
        </span>
      </h2>
      <TextField
        label={searchLabel}
        placeholder={searchPlaceholder}
        variant="filter-search"
        size="fill"
        value={query}
        onChange={setQuery}
      />
      <div
        className="filter-panel-content mt-(--size-list-filter-search-to-group)"
        onScroll={(event) => {
          // Focus scrolling must never shift the panel sideways (CX-18).
          if (event.currentTarget.scrollLeft !== 0) event.currentTarget.scrollLeft = 0;
        }}
      >
        {visibleGroups.map((group, index) => {
          const groupLabel =
            group.id === "system"
              ? t("records.filter.systemDefined")
              : group.id === "fields"
                ? t("records.filter.byFields")
                : group.id === "related"
                  ? t("records.filter.byRelated")
                  : group.label;
          return (
            <div
              key={group.id}
              className={index === 0 ? undefined : "mt-(--size-list-filter-group-gap)"}
            >
              <Disclosure
                variant="filter"
                label={groupLabel}
                isExpanded={!collapsedIds.has(group.id)}
                onExpandedChange={(expanded) => {
                  setCollapsedIds((current) => {
                    const next = new Set(current);
                    if (expanded) next.delete(group.id);
                    else next.add(group.id);
                    return next;
                  });
                }}
              >
                <ul className="min-w-0 pt-(--size-list-filter-group-to-row)">
                  {group.items.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-col min-h-(--size-list-filter-row-height) w-full min-w-0 items-start py-(--size-list-filter-row-padding)"
                    >
                      <Checkbox
                        align="first-line"
                        variant="filter"
                        label={adapter.getNamedLabel(item.label, item.custom)}
                        labelClassName="filter-panel-row-label"
                        isDisabled={
                          item.disabled ||
                          Boolean(
                            item.relatedModule &&
                              !selectedIds.includes(item.id) &&
                              selectedRelatedItems.length >= MAX_RELATED_MODULE_FILTERS,
                          )
                        }
                        laterModule={item.laterModule}
                        isSelected={selectedIds.includes(item.id)}
                        onChange={(selected) => {
                          if (isSystemItem(item)) {
                            setSystemDrafts((current) => {
                              const next = { ...current };
                              if (selected)
                                next[item.id] = initialSystemFilterDraft(
                                  item.systemEditor as SystemEditorKind,
                                );
                              else delete next[item.id];
                              return next;
                            });
                          }
                          if (item.relatedModule) {
                            setRelatedDrafts((current) => {
                              const next = { ...current };
                              if (selected) next[item.id] = initialRelatedModuleDraft();
                              else delete next[item.id];
                              return next;
                            });
                          }
                          setDrafts((current) => {
                            const next = { ...current };
                            if (selected && item.editor)
                              next[item.id] = initialFilterDraft(item.editor);
                            else delete next[item.id];
                            return next;
                          });
                          if (!selected && isActivityItem(item)) {
                            setActivityDraft(initialActivityFilter ?? DEFAULT_ACTIVITY_FILTER);
                          }
                          if (!selected && isCampaignItem(item)) {
                            setCampaignDraft(initialCampaignFilter ?? DEFAULT_CAMPAIGN_FILTER);
                          }
                          onSelectionChange(
                            selected
                              ? [...selectedIds, item.id]
                              : selectedIds.filter((id) => id !== item.id),
                          );
                        }}
                      />
                      {selectedIds.includes(item.id) && isSystemItem(item) && (
                        <SystemFilterEditor
                          kind={item.systemEditor as SystemEditorKind}
                          label={adapter.getNamedLabel(item.label, item.custom)}
                          value={
                            systemDrafts[item.id] ??
                            initialSystemFilterDraft(item.systemEditor as SystemEditorKind)
                          }
                          onChange={(draft) =>
                            setSystemDrafts((current) => ({ ...current, [item.id]: draft }))
                          }
                          users={userOptions}
                          {...item.systemOptions}
                        />
                      )}
                      {selectedIds.includes(item.id) && item.relatedModule && (
                        <RelatedModuleFilterEditor
                          label={adapter.getNamedLabel(item.label, item.custom)}
                          config={item.relatedModule}
                          draft={relatedDrafts[item.id] ?? initialRelatedModuleDraft()}
                          onChange={(draft) =>
                            setRelatedDrafts((current) => ({ ...current, [item.id]: draft }))
                          }
                          users={userOptions}
                        />
                      )}
                      {selectedIds.includes(item.id) && item.editor && (
                        <FilterEditor
                          label={adapter.getNamedLabel(item.label, item.custom)}
                          editor={item.editor}
                          draft={drafts[item.id] ?? initialFilterDraft(item.editor)}
                          onChange={(draft) =>
                            setDrafts((current) => ({ ...current, [item.id]: draft }))
                          }
                        />
                      )}
                      {selectedIds.includes(item.id) && isActivityItem(item) && (
                        <ActivityFilterEditor
                          className="filter-editor"
                          value={activityDraft}
                          onChange={setActivityDraft}
                        />
                      )}
                      {selectedIds.includes(item.id) && isCampaignItem(item) && (
                        <CampaignFilterEditor
                          className="filter-editor"
                          value={campaignDraft}
                          onChange={setCampaignDraft}
                          campaignOptions={campaignOptions}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              </Disclosure>
            </div>
          );
        })}
      </div>
      {hasSelectedItems && (
        <div className="filter-panel-actions flex flex-col gap-2 py-3">
          {applyErrorMessage ? (
            <p className="m-0 text-sm text-danger" role="alert">
              {applyErrorMessage}
            </p>
          ) : null}
          <div
            className={tagModule ? "flex flex-col items-start gap-2" : "flex items-center gap-2"}
          >
            {onApply && (
              <Button
                size="sm"
                isDisabled={!completed && !emptyTagOnly}
                onPress={() => {
                  if (!completed) return;
                  const applied = selectedFieldItems.flatMap((item) => {
                    if (!item.editor) return [];
                    const draft = drafts[item.id] ?? initialFilterDraft(item.editor);
                    const control = draftOperator(item.editor, draft)?.control;
                    const appliedFilter: {
                      itemId: string;
                      operatorId: typeof draft.operatorId;
                      value: typeof draft.value;
                      daysUnit?: typeof draft.daysUnit;
                    } = {
                      itemId: item.id,
                      operatorId: draft.operatorId,
                      value:
                        control === "none"
                          ? null
                          : typeof draft.value === "string"
                            ? draft.value.trim()
                            : draft.value,
                    };
                    if (control === "days") appliedFilter.daysUnit = draft.daysUnit ?? "days";
                    return [appliedFilter];
                  });
                  const appliedCampaign: CampaignFilterValue | undefined = selectedCampaignItem
                    ? {
                        campaignIds: campaignDraft.campaignIds,
                        ...(campaignDraft.memberStatuses && campaignDraft.memberStatuses.length > 0
                          ? { memberStatuses: campaignDraft.memberStatuses }
                          : {}),
                      }
                    : undefined;

                  const appliedRelatedDrafts = Object.fromEntries(
                    selectedRelatedItems.map((item) => [
                      item.id,
                      relatedDrafts[item.id] ?? initialRelatedModuleDraft(),
                    ]),
                  );
                  const appliedRelated =
                    selectedRelatedItems.length > 0
                      ? selectedRelatedItems.flatMap((item) =>
                          item.relatedModule
                            ? [
                                relatedModuleValue(
                                  item.relatedModule,
                                  appliedRelatedDrafts[item.id] ?? initialRelatedModuleDraft(),
                                ),
                              ]
                            : [],
                        )
                      : null;
                  if (selectedRelatedItems.length > 0) {
                    const systemDraftEntries = Object.fromEntries(
                      selectedSystemItems.map((item) => [
                        item.id,
                        systemDrafts[item.id] ??
                          initialSystemFilterDraft(item.systemEditor as SystemEditorKind),
                      ]),
                    );
                    const now = new Date();
                    onApply(
                      applied,
                      selectedActivityItem ? activityFilterToCriteria(activityDraft) : undefined,
                      appliedCampaign,
                      selectedSystemItems.length > 0
                        ? Object.assign(
                            {},
                            ...selectedSystemItems.map((item) =>
                              systemFilterValue(
                                item.systemEditor as SystemEditorKind,
                                systemDraftEntries[item.id] ??
                                  initialSystemFilterDraft(item.systemEditor as SystemEditorKind),
                                now,
                                timeZone,
                              ),
                            ),
                          )
                        : undefined,
                      systemDraftEntries,
                      appliedRelated,
                      appliedRelatedDrafts,
                    );
                  } else if (selectedSystemItems.length > 0) {
                    const now = new Date();
                    const appliedDrafts = Object.fromEntries(
                      selectedSystemItems.map((item) => [
                        item.id,
                        systemDrafts[item.id] ??
                          initialSystemFilterDraft(item.systemEditor as SystemEditorKind),
                      ]),
                    );
                    const systemFilters = Object.assign(
                      {},
                      ...selectedSystemItems.map((item) =>
                        systemFilterValue(
                          item.systemEditor as SystemEditorKind,
                          appliedDrafts[item.id] ??
                            initialSystemFilterDraft(item.systemEditor as SystemEditorKind),
                          now,
                          timeZone,
                        ),
                      ),
                    );
                    onApply(
                      applied,
                      selectedActivityItem ? activityFilterToCriteria(activityDraft) : undefined,
                      appliedCampaign,
                      systemFilters,
                      appliedDrafts,
                    );
                  } else if (selectedCampaignItem) {
                    onApply(
                      applied,
                      selectedActivityItem ? activityFilterToCriteria(activityDraft) : undefined,
                      appliedCampaign,
                    );
                  } else if (selectedActivityItem) {
                    onApply(applied, activityFilterToCriteria(activityDraft));
                  } else {
                    onApply(applied);
                  }
                }}
              >
                {t("records.filter.apply")}
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              onPress={() => {
                setDrafts({});
                setSystemDrafts({});
                setRelatedDrafts({});
                setActivityDraft(initialActivityFilter ?? DEFAULT_ACTIVITY_FILTER);
                setCampaignDraft(initialCampaignFilter ?? DEFAULT_CAMPAIGN_FILTER);
                onSelectionChange([]);
                onClear?.();
              }}
            >
              {t("records.filter.clear")}
            </Button>
          </div>
        </div>
      )}
      {onWidthResize ? (
        <FilterPanelResizeHandle
          width={effectiveWidth ?? DEFAULT_FILTER_PANEL_WIDTH}
          onDraft={onWidthDraft}
          onResize={onWidthResize}
        />
      ) : null}
    </section>
  );
}

function FilterPanelResizeHandle({
  width,
  onDraft,
  onResize,
}: {
  width: number;
  onDraft?: (width: number | null) => void;
  onResize: (width: number | null) => void;
}) {
  const t = useUiTranslations();
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; width: number; next: number | null } | null>(null);
  const currentWidth = (handle: HTMLElement) =>
    width ??
    handle.closest(".filter-panel")?.getBoundingClientRect().width ??
    DEFAULT_FILTER_PANEL_WIDTH;
  const stop = (keep: boolean) => {
    const next = drag.current?.next ?? null;
    drag.current = null;
    setDragging(false);
    onDraft?.(null);
    if (keep && next !== null) onResize(next);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a rule cannot take focus or be dragged.
    <div
      role="separator"
      tabIndex={0}
      data-part="filter-resize"
      data-dragging={dragging ? "true" : undefined}
      aria-orientation="vertical"
      aria-label={t("recordTools.lists.resizeFilterPanel")}
      aria-valuemin={MIN_FILTER_PANEL_WIDTH}
      aria-valuemax={MAX_FILTER_PANEL_WIDTH}
      aria-valuenow={width}
      title={t("recordTools.lists.resizeHelp")}
      className="filter-panel-resize-handle"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        setDragging(true);
        drag.current = { x: event.clientX, width: currentWidth(event.currentTarget), next: null };
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        const moved = event.clientX - drag.current.x;
        if (moved === 0 && drag.current.next === null) return;
        drag.current.next = clampFilterPanelWidth(drag.current.width + moved);
        onDraft?.(drag.current.next);
      }}
      onPointerUp={() => stop(true)}
      onPointerCancel={() => stop(false)}
      onDoubleClick={() => onResize(null)}
      onKeyDown={(event) => {
        if (event.key === "Delete" || event.key === "Backspace") onResize(null);
        else if (event.key === "Home") onResize(MIN_FILTER_PANEL_WIDTH);
        else if (event.key === "End") onResize(MAX_FILTER_PANEL_WIDTH);
        else if (event.key === "ArrowLeft" || event.key === "ArrowRight")
          onResize(
            clampFilterPanelWidth(
              currentWidth(event.currentTarget) +
                (event.key === "ArrowRight" ? FILTER_RESIZE_KEY_STEP : -FILTER_RESIZE_KEY_STEP),
            ),
          );
        else return;
        event.preventDefault();
      }}
    />
  );
}
