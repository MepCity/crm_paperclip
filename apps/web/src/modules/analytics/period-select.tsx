"use client";

import {
  DASHBOARD_PERIODS,
  type DashboardPeriod,
  type DashboardPeriodName,
} from "@crm/core/dashboards/types";
import type { FieldDefinition } from "@crm/core/records";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { ValueInput } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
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
}: {
  label: string;
  emptyLabel: string;
  value: DashboardPeriod | null;
  onChange(period: DashboardPeriod | null): void;
}) {
  const t = useUiTranslations();
  const [custom, setCustom] = useState(typeof value === "object" && value !== null);
  const [days, setDays] = useState<{ from: string | null; to: string | null }>(
    typeof value === "object" && value ? value : { from: null, to: null },
  );
  const { from, to } = days;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <select
        className={controlClass}
        aria-label={label}
        value={custom ? "custom" : typeof value === "string" ? value : ""}
        onChange={(event) => {
          const next = event.target.value;
          setCustom(next === "custom");
          if (next !== "custom") onChange(next === "" ? null : (next as DashboardPeriodName));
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
      {custom && (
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
            onPress={() => from && to && onChange({ from, to })}
          >
            {t("dashboards.apply")}
          </Button>
        </>
      )}
    </span>
  );
}
