"use client";

import { type ReactNode, useId, useMemo, useState } from "react";
import { Button } from "react-aria-components";
import { Checkbox } from "@/components/ui/checkbox";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Popover } from "@/components/ui/popover";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import type { TimelineFilterOption, TimelineHistoryFilterValue, TimelineTimePreset } from "./types";

const TIME_OPTIONS: { id: TimelineTimePreset; labelKey: MessageKey }[] = [
  { id: "any", labelKey: "recordUi.periods.any" },
  { id: "today", labelKey: "recordUi.periods.today" },
  { id: "yesterday", labelKey: "recordUi.periods.yesterday" },
  { id: "last7", labelKey: "recordUi.periods.last7" },
  { id: "last30", labelKey: "recordUi.periods.last30" },
];

type SelectorTone = "checkbox-placeholder" | "user-placeholder" | "value";

function isDirty(value: TimelineHistoryFilterValue): boolean {
  return (
    value.moduleIds.length > 0 ||
    value.userId !== null ||
    value.time !== "any" ||
    value.sourceIds.length > 0
  );
}

interface FilterFieldProps {
  label: string;
  tone: SelectorTone;
  triggerLabel: string;
  menu: ReactNode;
}

function FilterField({ label, tone, triggerLabel, menu }: FilterFieldProps) {
  const labelId = useId();
  const valueId = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="timeline-history-filter-field">
      <p id={labelId} className="timeline-history-filter-field-label">
        {label}
      </p>
      <MenuTrigger isOpen={open} onOpenChange={setOpen}>
        <div className="timeline-filter-selector-wrap" data-tone={tone}>
          {/* The visible value is part of the name: "Modules" alone says which field, not what it holds. */}
          <Button className="timeline-filter-selector" aria-labelledby={`${labelId} ${valueId}`}>
            <span id={valueId} className="timeline-filter-selector-label">
              {triggerLabel}
            </span>
          </Button>
          <span className="timeline-filter-caret" aria-hidden="true" />
        </div>
        {menu}
      </MenuTrigger>
    </div>
  );
}

interface CheckboxSelectProps {
  label: string;
  allLabel: string;
  options: readonly TimelineFilterOption[];
  selectedIds: readonly string[];
  onChange: (selectedIds: string[]) => void;
}

function CheckboxSelect({ label, allLabel, options, selectedIds, onChange }: CheckboxSelectProps) {
  const triggerLabel =
    selectedIds.length === 0
      ? allLabel
      : options
          .filter((option) => selectedIds.includes(option.id))
          .map((option) => option.label)
          .join(", ");
  const tone: SelectorTone = selectedIds.length === 0 ? "checkbox-placeholder" : "value";
  return (
    <FilterField
      label={label}
      tone={tone}
      triggerLabel={triggerLabel}
      menu={
        <Popover
          title={label}
          hideTitle
          placement="bottom start"
          className="timeline-filter-menu"
          contentClassName="p-2"
        >
          <ul className="m-0 list-none p-0">
            {options.map((option) => (
              <li key={option.id} className="timeline-filter-menu-item">
                <Checkbox
                  label={option.label}
                  isSelected={selectedIds.includes(option.id)}
                  onChange={(selected) => {
                    onChange(
                      selected
                        ? [...selectedIds, option.id]
                        : selectedIds.filter((id) => id !== option.id),
                    );
                  }}
                />
              </li>
            ))}
          </ul>
        </Popover>
      }
    />
  );
}

interface UserSelectProps {
  label: string;
  allLabel: string;
  options: readonly TimelineFilterOption[];
  userId: string | null;
  onChange: (userId: string | null) => void;
}

function UserSelect({ label, allLabel, options, userId, onChange }: UserSelectProps) {
  const triggerLabel =
    userId === null
      ? allLabel
      : (options.find((option) => option.id === userId)?.label ?? allLabel);
  const tone: SelectorTone = userId === null ? "user-placeholder" : "value";
  const items = useMemo(
    () => [{ id: "__all__", label: allLabel }, ...options],
    [allLabel, options],
  );
  return (
    <FilterField
      label={label}
      tone={tone}
      triggerLabel={triggerLabel}
      menu={
        <Menu
          items={items}
          onAction={(key) => {
            onChange(key === "__all__" ? null : String(key));
          }}
        >
          {(item) => <MenuItem id={item.id}>{item.label}</MenuItem>}
        </Menu>
      }
    />
  );
}

interface TimeSelectProps {
  label: string;
  value: TimelineTimePreset;
  onChange: (value: TimelineTimePreset) => void;
}

function TimeSelect({ label, value, onChange }: TimeSelectProps) {
  const t = useUiTranslations();
  const triggerLabel = t(
    TIME_OPTIONS.find((option) => option.id === value)?.labelKey ?? "recordUi.periods.any",
  );
  return (
    <FilterField
      label={label}
      tone="value"
      triggerLabel={triggerLabel}
      menu={
        <Menu
          items={TIME_OPTIONS}
          onAction={(key) => {
            onChange(key as TimelineTimePreset);
          }}
        >
          {(item) => <MenuItem id={item.id}>{t(item.labelKey)}</MenuItem>}
        </Menu>
      }
    />
  );
}

export interface TimelineHistoryFilterProps {
  modulesLabel: string;
  modulesAllLabel: string;
  moduleOptions: readonly TimelineFilterOption[];
  usersLabel: string;
  usersAllLabel: string;
  userOptions: readonly TimelineFilterOption[];
  timeLabel: string;
  sourcesLabel: string;
  sourcesAllLabel: string;
  sourceOptions: readonly TimelineFilterOption[];
  applyLabel: string;
  initialValue?: TimelineHistoryFilterValue;
  onApply: (value: TimelineHistoryFilterValue) => void;
}

export function TimelineHistoryFilterPanel({
  modulesLabel,
  modulesAllLabel,
  moduleOptions,
  usersLabel,
  usersAllLabel,
  userOptions,
  timeLabel,
  sourcesLabel,
  sourcesAllLabel,
  sourceOptions,
  applyLabel,
  onApply,
  initialValue,
}: TimelineHistoryFilterProps) {
  const [value, setValue] = useState<TimelineHistoryFilterValue>(
    initialValue ?? {
      moduleIds: [],
      userId: null,
      time: "any",
      sourceIds: [],
    },
  );
  const [hasApplied, setHasApplied] = useState(initialValue ? isDirty(initialValue) : false);
  const canApply = isDirty(value) || hasApplied;
  return (
    <div className="timeline-history-filter-panel" data-timeline-filter-panel>
      <div className="timeline-history-filter-row">
        <CheckboxSelect
          label={modulesLabel}
          allLabel={modulesAllLabel}
          options={moduleOptions}
          selectedIds={value.moduleIds}
          onChange={(moduleIds) => setValue((current) => ({ ...current, moduleIds }))}
        />
        <UserSelect
          label={usersLabel}
          allLabel={usersAllLabel}
          options={userOptions}
          userId={value.userId}
          onChange={(userId) => setValue((current) => ({ ...current, userId }))}
        />
        <TimeSelect
          label={timeLabel}
          value={value.time}
          onChange={(time) => setValue((current) => ({ ...current, time }))}
        />
      </div>
      <div className="timeline-history-filter-row">
        <CheckboxSelect
          label={sourcesLabel}
          allLabel={sourcesAllLabel}
          options={sourceOptions}
          selectedIds={value.sourceIds}
          onChange={(sourceIds) => setValue((current) => ({ ...current, sourceIds }))}
        />
        <button
          type="button"
          className="timeline-history-apply"
          disabled={!canApply}
          onClick={() => {
            setHasApplied(true);
            onApply(value);
          }}
        >
          {applyLabel}
        </button>
      </div>
    </div>
  );
}
