"use client";

import {
  type DashboardWideFilter,
  isWideFilterField,
  MAX_COMPONENT_CRITERIA,
  MAX_WIDE_FILTER_FIELDS,
  SHARED_FILTER_FIELDS,
} from "@crm/core/dashboards/types";
import type { Criteria, FieldDefinition } from "@crm/core/records";
import { compareText } from "@crm/core/text";
import { useEffect, useId, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  type CriteriaDraft,
  criteriaFromDraft,
  draftFromCriteria,
  EMPTY_CRITERIA,
  isDraftComplete,
  newRow,
} from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import { Button } from "@/components/ui/button";
import { MultiSelect } from "@/components/ui/multi-select";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { FormRow } from "./chart-fields";
import type { DashboardActions, WideFilterOffer } from "./port";

const startRow = (): CriteriaDraft => ({ ...EMPTY_CRITERIA, rows: [newRow(EMPTY_CRITERIA)] });

/** Narrows every component of a dashboard by the fields its author chose. */
export function WideFilterBar({
  value,
  offerOf,
  onApply,
  onKeep,
}: {
  value: Criteria | null;
  offerOf(): ReturnType<DashboardActions["wideFilterFields"]>;
  /** For now; null: the whole dashboard, now and later. */
  onApply(criteria: Criteria | null): void;
  /** Now and whenever this person opens the dashboard. */
  onKeep(criteria: Criteria): void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [draft, setDraft] = useState<CriteriaDraft>(
    () => (value && draftFromCriteria(value, format.timeZone)) ?? startRow(),
  );
  const [offer, setOffer] = useState<WideFilterOffer | "failed" | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when the bar opens.
  useEffect(() => {
    let active = true;
    offerOf()
      .then((result) => active && setOffer(result.ok ? result.value : "failed"))
      .catch(() => active && setOffer("failed"));
    return () => {
      active = false;
    };
  }, []);
  const criteria = criteriaFromDraft(draft);
  const ready =
    offer !== null &&
    offer !== "failed" &&
    criteria !== null &&
    isDraftComplete(draft, offer.fields);
  return (
    <section
      aria-label={t("dashboards.wide.title")}
      className="mb-4 space-y-3 rounded-xl border border-border bg-surface p-4 print:hidden"
    >
      {offer === "failed" ? (
        <p role="alert" className="text-danger">
          {t("dashboards.errors.unavailable")}
        </p>
      ) : !offer ? (
        <p role="status">{t("dashboards.card.loading")}</p>
      ) : offer.fields.length ? (
        <CriteriaEditor
          module={offer.module}
          fields={offer.fields}
          users={offer.users}
          draft={draft}
          onChange={setDraft}
          maxRows={MAX_COMPONENT_CRITERIA}
        />
      ) : (
        <p>{t("dashboards.wide.none")}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="toolbar" isDisabled={!ready} onPress={() => criteria && onApply(criteria)}>
          {t("dashboards.wide.apply")}
        </Button>
        <Button
          variant="secondary"
          size="toolbar"
          isDisabled={!ready}
          onPress={() => criteria && onKeep(criteria)}
        >
          {t("dashboards.wide.keep")}
        </Button>
        {value && (
          <Button
            variant="secondary"
            size="toolbar"
            onPress={() => {
              setDraft(startRow());
              onApply(null);
            }}
          >
            {t("dashboards.wide.clear")}
          </Button>
        )}
      </div>
    </section>
  );
}

/** Which module and fields people can narrow the dashboard by. */
export function WideFilterDialog({
  initial,
  modules,
  fieldsOf,
  onSave,
  onCancel,
}: {
  initial: DashboardWideFilter | undefined;
  modules: readonly string[];
  fieldsOf: DashboardActions["fields"];
  onSave(filter: DashboardWideFilter): void;
  onCancel(): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const titleId = useId();
  const [module, setModule] = useState(initial?.module ?? null);
  const [fields, setFields] = useState<readonly string[]>(initial?.fields ?? []);
  const [known, setKnown] = useState<readonly FieldDefinition[] | "failed" | null>(null);
  useEffect(() => {
    if (module === null) return;
    let active = true;
    setKnown(null);
    fieldsOf(module)
      .then((result) => active && setKnown(result.ok ? result.value.fields : "failed"))
      .catch(() => active && setKnown("failed"));
    return () => {
      active = false;
    };
  }, [module, fieldsOf]);
  const options =
    module === null
      ? SHARED_FILTER_FIELDS.map((id) => ({
          id,
          label: display.getFieldLabel("Leads", { apiName: id, label: id.replace("_", " ") }),
        }))
      : (known === "failed" ? [] : (known ?? []))
          .filter(isWideFilterField)
          .map((field) => ({
            id: field.apiName,
            label: display.getFieldLabel(module, field),
          }))
          .sort((a, b) => compareText(a.label, b.label));
  const chosen = fields.filter((name) => options.some(({ id }) => id === name));
  const loading = module !== null && known === null;
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => !open && onCancel()}
      panelStyle={{ width: "min(560px, 95vw)", maxHeight: "95dvh", overflow: "auto" }}
    >
      <div className="space-y-5 p-8">
        <h2 id={titleId} className="text-xl font-semibold">
          {t("dashboards.wide.title")}
        </h2>
        <p className="text-text-muted">{t("dashboards.wide.hint")}</p>
        <FormRow label={t("dashboards.wide.module")}>
          <select
            className={controlClass}
            aria-label={t("dashboards.wide.module")}
            value={module ?? ""}
            onChange={(event) => {
              setModule(event.target.value || null);
              setFields([]);
            }}
          >
            <option value="">{t("dashboards.wide.allModules")}</option>
            {modules.map((name) => (
              <option key={name} value={name}>
                {display.getModulePlural(name)}
              </option>
            ))}
          </select>
        </FormRow>
        <FormRow label={t("dashboards.wide.fields")}>
          <MultiSelect
            label={t("dashboards.wide.fields")}
            placeholder={
              loading
                ? t("dashboards.card.loading")
                : t("dashboards.wide.chooseFields", { count: MAX_WIDE_FILTER_FIELDS })
            }
            options={options}
            value={chosen}
            onChange={(next) => setFields(next.slice(0, MAX_WIDE_FILTER_FIELDS))}
            disabled={module !== null && !Array.isArray(known)}
          />
        </FormRow>
        {module !== null && known === "failed" && (
          <p role="alert" className="text-danger">
            {t("dashboards.errors.unavailable")}
          </p>
        )}
        <footer className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onCancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button isDisabled={!chosen.length} onPress={() => onSave({ module, fields: chosen })}>
            {t("common.actions.save")}
          </Button>
        </footer>
      </div>
    </TopAlignedModal>
  );
}
