"use client";

import {
  DASHBOARD_PERIODS,
  type DashboardPeriod,
  type DashboardPeriodName,
} from "@crm/core/dashboards/types";
import type { FieldDefinition } from "@crm/core/records";
import { useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { ValueInput } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Popover } from "@/components/ui/popover";
import { useUiTranslations } from "@/i18n/client-provider";

const DAY_FIELD: FieldDefinition = {
  apiName: "period",
  label: "",
  dataType: "date",
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: false,
  views: { view: true, create: true, edit: true, quickCreate: false },
};

/** Named periods plus custom days, which apply once both are chosen in order. */
export function PeriodSelect({
  label,
  emptyLabel,
  value,
  onChange,
  compact = false,
}: {
  label: string;
  emptyLabel: string;
  value: DashboardPeriod | null;
  onChange(period: DashboardPeriod | null): void;
  /** Edit custom dates in a popover when the period control shares a toolbar. */
  compact?: boolean;
}) {
  const t = useUiTranslations();
  const savedCustom = typeof value === "object" && value !== null;
  const [custom, setCustom] = useState(savedCustom);
  const [open, setOpen] = useState(false);
  const select = useRef<HTMLSelectElement>(null);
  const [days, setDays] = useState<{ from: string | null; to: string | null }>(
    typeof value === "object" && value ? value : { from: null, to: null },
  );
  const { from, to } = days;
  const customFields = (custom || open) && (
    <>
      {(["from", "to"] as const).map((end) => (
        <ValueInput
          key={end}
          module=""
          field={DAY_FIELD}
          label={t(`dashboards.${end}`)}
          users={[]}
          value={days[end]}
          onChange={(day) => setDays({ ...days, [end]: typeof day === "string" ? day : null })}
        />
      ))}
      <Button
        variant="secondary"
        isDisabled={!from || !to || from > to}
        onPress={() => {
          if (!from || !to || from > to) return;
          onChange({ from, to });
          setOpen(false);
        }}
      >
        {t("dashboards.apply")}
      </Button>
    </>
  );
  const showingCustom = compact ? savedCustom || open : custom;
  return (
    <span
      className={compact ? "inline-flex items-center" : "inline-flex flex-wrap items-center gap-2"}
    >
      <select
        ref={select}
        className={controlClass}
        aria-label={label}
        value={showingCustom ? "custom" : typeof value === "string" ? value : ""}
        onChange={(event) => {
          const next = event.target.value;
          setCustom(next === "custom");
          if (next === "custom") {
            if (compact) setOpen(true);
          } else onChange(next === "" ? null : (next as DashboardPeriodName));
        }}
      >
        <option value="">{emptyLabel}</option>
        {DASHBOARD_PERIODS.map((name) => (
          <option key={name} value={name}>
            {t(`dashboards.periods.${name}`)}
          </option>
        ))}
        <option value="custom">{t("dashboards.customPeriod")}</option>
      </select>
      {compact ? (
        <>
          {savedCustom ? (
            <Button
              variant="ghost"
              size="compact"
              data-part="edit-period"
              aria-label={t("dashboards.customPeriod")}
              onPress={() => setOpen(true)}
            >
              <Icons.fieldEdit aria-hidden className="size-4" />
            </Button>
          ) : null}
          <Popover
            triggerRef={select}
            title={t("dashboards.customPeriod")}
            placement="bottom end"
            isOpen={open}
            onOpenChange={setOpen}
          >
            <div className="flex flex-col gap-2">{customFields}</div>
          </Popover>
        </>
      ) : (
        customFields
      )}
    </span>
  );
}
