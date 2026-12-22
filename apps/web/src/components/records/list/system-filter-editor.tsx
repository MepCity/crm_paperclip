"use client";

import type { RecordActionKind, RelatedActionKind, SystemFiltersValue } from "@crm/core/records";
import { MultiSelect, type MultiSelectOption } from "@/components/ui/multi-select";
import { Select, SelectItem } from "@/components/ui/select";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { type TimelineTimePreset, timelinePeriod } from "@/lib/api/wire/timelines";

export type SystemEditorKind =
  | "locked"
  | "record_action"
  | "related_records_action"
  | "touched"
  | "untouched";
export interface SystemEditorOptions {
  relatedModules?: readonly MultiSelectOption[];
  recordActions?: readonly RecordActionKind[];
}
export interface SystemFilterDraft {
  locked: boolean;
  action: string;
  module: string;
  actorIds: string[];
  time: Exclude<TimelineTimePreset, "any">;
}
export function initialSystemFilterDraft(kind: SystemEditorKind): SystemFilterDraft {
  return {
    locked: true,
    action: kind === "record_action" ? "created" : "added",
    module: "",
    actorIds: [],
    time: "last7",
  };
}
const periods: readonly { id: string; labelKey: MessageKey }[] = [
  { id: "today", labelKey: "recordUi.periods.today" },
  { id: "yesterday", labelKey: "recordUi.periods.yesterday" },
  { id: "last7", labelKey: "recordUi.periods.last7" },
  { id: "last30", labelKey: "recordUi.periods.last30" },
];
const actionLabels: Record<string, MessageKey> = {
  created: "recordUi.systemFilter.created",
  updated: "recordUi.systemFilter.modified",
  converted: "recordUi.systemFilter.converted",
  merged: "recordUi.systemFilter.merged",
  added: "recordUi.systemFilter.added",
  deleted: "recordUi.systemFilter.deleted",
};
export function isSystemFilterComplete(
  kind: SystemEditorKind,
  draft: SystemFilterDraft,
  options: SystemEditorOptions = {},
  users: readonly MultiSelectOption[] = [],
): boolean {
  if (kind === "locked") return typeof draft.locked === "boolean";
  if (
    !periods.some(({ id }) => id === draft.time) ||
    draft.actorIds.length > 25 ||
    draft.actorIds.some((id) => !users.some((user) => user.id === id))
  )
    return false;
  if (kind === "record_action")
    return (options.recordActions ?? ["created", "updated"]).includes(
      draft.action as RecordActionKind,
    );
  if (kind === "related_records_action")
    return (
      ["added", "updated", "deleted"].includes(draft.action) &&
      Boolean(options.relatedModules?.some(({ id }) => id === draft.module))
    );
  return true;
}
export function systemFilterValue(
  kind: SystemEditorKind,
  draft: SystemFilterDraft,
  now: Date,
  timeZone: string,
): SystemFiltersValue {
  if (kind === "locked") return { locked: { locked: draft.locked } };
  const common = {
    ...(draft.actorIds.length ? { actorIds: draft.actorIds } : {}),
    period: timelinePeriod(draft.time, now, timeZone),
  };
  if (kind === "record_action")
    return { recordAction: { ...common, action: draft.action as RecordActionKind } };
  if (kind === "related_records_action")
    return {
      relatedRecordsAction: {
        ...common,
        action: draft.action as RelatedActionKind,
        module: draft.module,
      },
    };
  return { [kind]: common };
}
export function SystemFilterEditor({
  kind,
  label,
  value,
  onChange,
  users = [],
  relatedModules = [],
  recordActions = ["created", "updated"],
}: {
  kind: SystemEditorKind;
  label: string;
  value: SystemFilterDraft;
  onChange: (value: SystemFilterDraft) => void;
  users?: readonly MultiSelectOption[];
} & SystemEditorOptions) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const relatedModuleItems = relatedModules.map((option) => ({
    ...option,
    label: adapter.getModulePlural(option.id, adapter.getRelatedListTitle(option.id, option.label)),
  }));
  const select = (
    name: MessageKey,
    selected: string,
    items: readonly MultiSelectOption[],
    change: (value: string) => void,
  ) => (
    <Select
      label={t("recordUi.systemFilter.control", { label, name: t(name) })}
      hideLabel
      variant="filter"
      items={items}
      value={selected}
      onChange={(key) => change(String(key))}
    >
      {(item) => (
        <SelectItem variant="filter" id={item.id}>
          {item.label}
        </SelectItem>
      )}
    </Select>
  );
  return (
    <div className="filter-editor flex flex-col gap-2 min-w-0">
      {kind === "locked" ? (
        select(
          "recordUi.systemFilter.state",
          String(value.locked),
          [
            { id: "true", label: t("recordUi.systemFilter.locked") },
            { id: "false", label: t("recordUi.systemFilter.notLocked") },
          ],
          (locked) => onChange({ ...value, locked: locked === "true" }),
        )
      ) : (
        <>
          {kind === "related_records_action" &&
            select("recordUi.systemFilter.module", value.module, relatedModuleItems, (module) =>
              onChange({ ...value, module }),
            )}
          {(kind === "record_action" || kind === "related_records_action") &&
            select(
              "recordUi.systemFilter.action",
              value.action,
              (kind === "record_action"
                ? recordActions
                : (["added", "updated", "deleted"] as const)
              ).map((id) => ({
                id,
                label: t(actionLabels[id] ?? "recordUi.systemFilter.created"),
              })),
              (action) => onChange({ ...value, action }),
            )}
          <MultiSelect
            variant="users"
            label={t("recordUi.systemFilter.by", { label })}
            placeholder={t("recordUi.systemFilter.anyUser")}
            options={users}
            value={value.actorIds}
            onChange={(actorIds) => onChange({ ...value, actorIds })}
          />
          {select(
            "recordUi.systemFilter.period",
            value.time,
            periods.map((period) => ({ id: period.id, label: t(period.labelKey) })),
            (time) => onChange({ ...value, time: time as SystemFilterDraft["time"] }),
          )}
        </>
      )}
    </div>
  );
}
