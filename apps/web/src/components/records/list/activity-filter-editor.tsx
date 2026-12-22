"use client";

import "./activity-filter-editor.css";

import type { ActivityDueRange, ActivityFilterValue } from "@crm/core/records";
import { Radio, RadioGroup } from "react-aria-components";
import { Icons } from "@/components/ui/icon";
import { Select, SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";

export interface ActivityFilterEditorProps {
  value: ActivityFilterValue;
  onChange: (value: ActivityFilterValue) => void;
  className?: string;
  "aria-label"?: string;
}

export const ACTIVITY_CHOICES = [
  {
    value: "without_open_activity",
    labelKey: "recordUi.activityFilter.withoutOpen",
    inventoryId: "AX-40.1",
  },
  { value: "overdue", labelKey: "recordUi.activityFilter.overdue", inventoryId: "AX-40.2" },
  { value: "activity_due", labelKey: "recordUi.activityFilter.due", inventoryId: "AX-40.3" },
  {
    value: "without_any_activity",
    labelKey: "recordUi.activityFilter.withoutAny",
    inventoryId: "AX-40.4",
  },
  { value: "activity_done", labelKey: "recordUi.activityFilter.done", inventoryId: "AX-40.5" },
] as const;

export const ACTIVITY_DUE_RANGES = [
  { id: "today", labelKey: "recordUi.activityFilter.today", inventoryId: "AX-41.1" },
  { id: "tomorrow", labelKey: "recordUi.activityFilter.tomorrow", inventoryId: "AX-41.2" },
  { id: "next_7_days", labelKey: "recordUi.activityFilter.next7Days", inventoryId: "AX-41.3" },
  { id: "today_overdue", labelKey: "recordUi.activityFilter.todayOverdue", inventoryId: "AX-41.4" },
] as const;

export function ActivityFilterEditor({
  value,
  onChange,
  className = "",
  "aria-label": ariaLabelProp,
}: ActivityFilterEditorProps) {
  const t = useUiTranslations();
  const ariaLabel = ariaLabelProp ?? t("metadata.modules.Activities.plural");
  const currentRange: ActivityDueRange =
    value.choice === "activity_due" ? (value.range ?? "today_overdue") : "today_overdue";

  const handleChoiceChange = (choice: string) => {
    if (choice === "activity_due") {
      const range = value.choice === "activity_due" ? currentRange : "today_overdue";
      onChange({ choice: "activity_due", range });
    } else if (
      choice === "without_open_activity" ||
      choice === "overdue" ||
      choice === "without_any_activity" ||
      choice === "activity_done"
    ) {
      onChange({ choice });
    }
  };

  const handleRangeChange = (rangeKey: unknown) => {
    if (!rangeKey) return;
    const range = String(rangeKey) as ActivityDueRange;
    onChange({ choice: "activity_due", range });
  };

  return (
    <div className={`activity-filter-editor ${className}`}>
      <RadioGroup
        aria-label={ariaLabel}
        value={value.choice}
        onChange={handleChoiceChange}
        className="activity-filter-radiogroup"
      >
        <Radio
          value="without_open_activity"
          className="activity-filter-option"
          data-inventory="AX-40.1"
        >
          {({ isSelected }) => (
            <>
              <span aria-hidden="true" className="activity-filter-radio-circle">
                {isSelected && <span className="activity-filter-radio-dot" />}
              </span>
              <span>{t("recordUi.activityFilter.withoutOpen")}</span>
            </>
          )}
        </Radio>

        <Radio value="overdue" className="activity-filter-option" data-inventory="AX-40.2">
          {({ isSelected }) => (
            <>
              <span aria-hidden="true" className="activity-filter-radio-circle">
                {isSelected && <span className="activity-filter-radio-dot" />}
              </span>
              <span>{t("recordUi.activityFilter.overdue")}</span>
            </>
          )}
        </Radio>

        <Radio value="activity_due" className="activity-filter-option" data-inventory="AX-40.3">
          {({ isSelected }) => (
            <>
              <span aria-hidden="true" className="activity-filter-radio-circle">
                {isSelected && <span className="activity-filter-radio-dot" />}
              </span>
              <span>{t("recordUi.activityFilter.due")}</span>
            </>
          )}
        </Radio>

        {value.choice === "activity_due" && (
          <div className="activity-filter-range-control" data-inventory="AX-41">
            <Select
              label={t("recordUi.activityFilter.dueRange")}
              hideLabel
              variant="filter"
              items={ACTIVITY_DUE_RANGES}
              selectedKey={currentRange}
              value={currentRange}
              onSelectionChange={handleRangeChange}
              onChange={handleRangeChange}
            >
              {(item) => (
                <SelectItem
                  variant="filter"
                  id={item.id}
                  textValue={t(item.labelKey)}
                  data-inventory={item.inventoryId}
                >
                  {({ isSelected }) => (
                    <div className="flex w-full items-center justify-between">
                      <span>{t(item.labelKey)}</span>
                      {isSelected && (
                        <span data-testid="selected-check" className="flex items-center">
                          <Icons.recordPanelCheck
                            className="h-3 w-3 shrink-0 text-primary"
                            aria-hidden="true"
                          />
                        </span>
                      )}
                    </div>
                  )}
                </SelectItem>
              )}
            </Select>
          </div>
        )}

        <Radio
          value="without_any_activity"
          className="activity-filter-option"
          data-inventory="AX-40.4"
        >
          {({ isSelected }) => (
            <>
              <span aria-hidden="true" className="activity-filter-radio-circle">
                {isSelected && <span className="activity-filter-radio-dot" />}
              </span>
              <span>{t("recordUi.activityFilter.withoutAny")}</span>
            </>
          )}
        </Radio>

        <Radio value="activity_done" className="activity-filter-option" data-inventory="AX-40.5">
          {({ isSelected }) => (
            <>
              <span aria-hidden="true" className="activity-filter-radio-circle">
                {isSelected && <span className="activity-filter-radio-dot" />}
              </span>
              <span>{t("recordUi.activityFilter.done")}</span>
            </>
          )}
        </Radio>
      </RadioGroup>
    </div>
  );
}

export default ActivityFilterEditor;
