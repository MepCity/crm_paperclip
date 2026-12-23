"use client";

import {
  type DashboardComponent,
  type DashboardPeriod,
  MAX_COMPONENT_CRITERIA,
} from "@crm/core/dashboards/types";
import type { FieldDefinition } from "@crm/core/records";
import { useEffect, useId, useState } from "react";
import {
  type CriteriaDraft,
  criteriaFromDraft,
  draftFromCriteria,
  EMPTY_CRITERIA,
  isDraftComplete,
} from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { DurationChoice } from "./anomaly-fields";
import { FormRow } from "./chart-fields";
import type { ComponentFilters, ComponentFilterValue, DashboardActions } from "./port";

export interface ComponentFiltering {
  /** What this person chose, by component. */
  values: ComponentFilters;
  fields(id: string): ReturnType<DashboardActions["filterFields"]>;
  /** Null: back to what is stored. */
  onApply(id: string, value: ComponentFilterValue | null): void;
  /** Only for people who may change the dashboard. */
  onSave?(id: string, value: ComponentFilterValue): void;
}

/** Narrows one component by the fields its author chose, for the person who looks. */
export function ComponentFilterButton({
  component,
  title,
  filtering,
}: {
  component: DashboardComponent;
  title: string;
  filtering: ComponentFiltering;
}) {
  const t = useUiTranslations();
  const [open, setOpen] = useState(false);
  const active = filtering.values[component.id] !== undefined;
  return (
    <>
      <Button
        variant="icon"
        size="compact"
        aria-label={t(active ? "dashboards.filter.active" : "dashboards.filter.open", {
          name: title,
        })}
        onPress={() => setOpen(true)}
      >
        <Icons.filter className={`size-3.5 ${active ? "text-primary" : ""}`} aria-hidden />
      </Button>
      {open && (
        <FilterDialog
          component={component}
          title={title}
          filtering={filtering}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function FilterDialog({
  component,
  title,
  filtering,
  onClose,
}: {
  component: DashboardComponent;
  title: string;
  filtering: ComponentFiltering;
  onClose(): void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const titleId = useId();
  const { id, type, module, filter } = component;
  const own = filtering.values[id];
  const [draft, setDraft] = useState<CriteriaDraft>(
    () =>
      draftFromCriteria((own ? own.criteria : filter?.criteria) ?? null, format.timeZone) ??
      EMPTY_CRITERIA,
  );
  const [period, setPeriod] = useState<DashboardPeriod | null>(own?.period ?? component.period);
  const [offer, setOffer] = useState<{
    fields: readonly FieldDefinition[];
    users: readonly ValueUser[];
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const { fields } = filtering;
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when the dialog opens.
  useEffect(() => {
    let active = true;
    fields(id)
      .then((result) => {
        if (!active) return;
        if (result.ok) setOffer(result.value);
        else setFailed(true);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);
  const moved = JSON.stringify(period) !== JSON.stringify(component.period);
  const value = (): ComponentFilterValue => ({
    criteria: criteriaFromDraft(draft),
    ...(type === "anomaly" && period && moved ? { period } : {}),
  });
  const ready = offer !== null && isDraftComplete(draft, offer.fields);
  const close = (work: () => void) => () => {
    work();
    onClose();
  };
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(next) => !next && onClose()}
      panelStyle={{ width: "min(720px, 95vw)", maxHeight: "95dvh", overflow: "auto" }}
    >
      <div className="space-y-5 p-8">
        <h2 id={titleId} className="text-xl font-semibold">
          {t("dashboards.filter.title")}: {title}
        </h2>
        {type === "anomaly" && (
          <FormRow label={t("dashboards.form.duration")}>
            <DurationChoice
              label={t("dashboards.form.duration")}
              value={period}
              daily={component.grouping?.unit === "day"}
              onChange={setPeriod}
            />
          </FormRow>
        )}
        {failed ? (
          <p role="alert" className="text-danger">
            {t("dashboards.errors.unavailable")}
          </p>
        ) : !offer ? (
          <p role="status">{t("dashboards.card.loading")}</p>
        ) : offer.fields.length ? (
          <CriteriaEditor
            module={module}
            fields={offer.fields}
            users={offer.users}
            draft={draft}
            onChange={setDraft}
            maxRows={MAX_COMPONENT_CRITERIA}
          />
        ) : (
          <p>{t("dashboards.filter.none")}</p>
        )}
        <footer className="flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("modules.observedFlows.cancel")}
          </Button>
          {own && (
            <Button variant="secondary" onPress={close(() => filtering.onApply(id, null))}>
              {t("dashboards.filter.clear")}
            </Button>
          )}
          {filtering.onSave && (
            <Button
              variant="secondary"
              isDisabled={!ready}
              onPress={close(() => filtering.onSave?.(id, value()))}
            >
              {t("dashboards.filter.save")}
            </Button>
          )}
          <Button isDisabled={!ready} onPress={close(() => filtering.onApply(id, value()))}>
            {t("dashboards.filter.apply")}
          </Button>
        </footer>
      </div>
    </TopAlignedModal>
  );
}
