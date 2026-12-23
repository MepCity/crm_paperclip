"use client";

import { isReportDate, isReportNumber } from "@crm/core/definitions/report-fields";
import type { KpiModule, MotivatorSetup } from "@crm/core/motivator";
import { isRecipientField, type Kpi, type KpiInput } from "@crm/core/motivator/model";
import type { FieldDefinition } from "@crm/core/records";
import { useState } from "react";
import {
  criteriaFromDraft,
  draftFromCriteria,
  EMPTY_CRITERIA,
  isDraftComplete,
} from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { Choice } from "@/modules/automation-rules/controls";
import { saveKpi } from "./actions";
import { FormDialog } from "./form-dialog";
import { Amount } from "./number-input";

export function KpiDialog({
  orgSlug,
  kpi,
  modules,
  people,
  onClose,
  onSaved,
}: {
  orgSlug: string;
  kpi: Kpi | null;
  modules: readonly KpiModule[];
  people: readonly { id: string; name: string }[];
  onClose: () => void;
  onSaved: (setup: MotivatorSetup) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { timeZone } = useFormat();
  const start = (module: string) => {
    const fields = modules.find((one) => one.module === module)?.fields ?? [];
    const has = (name: string) => fields.some((field) => field.apiName === name);
    return {
      module,
      timeField: has("Created_Time") ? "Created_Time" : (fields.find(isReportDate)?.apiName ?? ""),
      recipient: "Owner",
      pointField: "",
      some: false,
      criteria: EMPTY_CRITERIA as ReturnType<typeof draftFromCriteria>,
    };
  };
  const [draft, setDraft] = useState(() =>
    kpi
      ? {
          name: kpi.name,
          module: kpi.module,
          timeField: kpi.timeField,
          recipient: kpi.recipient,
          kind: kpi.points.kind,
          value: kpi.points.kind === "fixed" ? kpi.points.value : (1 as number | null),
          pointField: kpi.points.kind === "field" ? kpi.points.field : "",
          some: kpi.criteria !== null,
          criteria: kpi.criteria ? draftFromCriteria(kpi.criteria, timeZone) : EMPTY_CRITERIA,
        }
      : {
          name: "",
          kind: "fixed" as "fixed" | "field",
          value: 1 as number | null,
          ...start(
            modules.find((one) => one.module === "Deals")?.module ?? modules[0]?.module ?? "",
          ),
        },
  );
  const update = (changes: Partial<typeof draft>) => setDraft({ ...draft, ...changes });
  const fields = modules.find((one) => one.module === draft.module)?.fields ?? [];
  const options = (test: (field: FieldDefinition) => boolean, chosen: string) => {
    const found = fields
      .filter(test)
      .map((field) => ({
        id: field.apiName,
        label: display.adaptField(draft.module, field).label,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, "tr"));
    return found.some((one) => one.id === chosen)
      ? found
      : [{ id: chosen, label: t("motivator.form.choose") }, ...found];
  };
  const criteria = !draft.some
    ? null
    : draft.criteria
      ? criteriaFromDraft(draft.criteria)
      : (kpi?.criteria ?? null);
  const ready =
    !draft.some ||
    !draft.criteria ||
    (draft.criteria.rows.length > 0 && isDraftComplete(draft.criteria, fields));
  return (
    <FormDialog
      title={t(kpi ? "motivator.kpi.edit" : "motivator.kpi.new")}
      places={{
        name: t("motivator.form.name"),
        module: t("motivator.kpi.module"),
        timeField: t("motivator.kpi.timeField"),
        recipient: t("motivator.kpi.recipient"),
        points: t("motivator.kpi.points"),
        criteria: t("motivator.kpi.records"),
      }}
      ready={ready}
      onClose={onClose}
      onSaved={onSaved}
      onSave={() =>
        saveKpi(orgSlug, kpi?.id ?? null, {
          name: draft.name,
          module: draft.module,
          timeField: draft.timeField,
          recipient: draft.recipient,
          criteria,
          points:
            draft.kind === "fixed"
              ? { kind: "fixed", value: draft.value ?? 0 }
              : { kind: "field", field: draft.pointField },
        } satisfies KpiInput)
      }
    >
      <TextField
        label={t("motivator.form.name")}
        isRequired
        maxLength={100}
        value={draft.name}
        onChange={(name) => update({ name })}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <Choice
          label={t("motivator.kpi.module")}
          value={draft.module}
          options={modules.map(({ module }) => ({
            id: module,
            label: display.getModulePlural(module),
          }))}
          onChange={(module) => update(start(module))}
        />
        <Choice
          label={t("motivator.kpi.timeField")}
          value={draft.timeField}
          options={options(isReportDate, draft.timeField)}
          onChange={(timeField) => update({ timeField })}
        />
        <Choice
          label={t("motivator.kpi.recipient")}
          value={draft.recipient}
          options={options(isRecipientField, draft.recipient)}
          onChange={(recipient) => update({ recipient })}
        />
      </div>
      <RadioGroup
        label={t("motivator.kpi.points")}
        value={draft.kind}
        onChange={(kind) => update({ kind: kind as "fixed" | "field" })}
        options={[
          { value: "fixed", label: t("motivator.kpi.fixed") },
          { value: "field", label: t("motivator.kpi.field") },
        ]}
      />
      {draft.kind === "fixed" ? (
        <Amount
          label={t("motivator.kpi.value")}
          value={draft.value}
          onChange={(value) => update({ value })}
        />
      ) : (
        <div className="w-fit">
          <Choice
            label={t("motivator.kpi.pointField")}
            value={draft.pointField}
            options={options(isReportNumber, draft.pointField)}
            onChange={(pointField) => update({ pointField })}
          />
        </div>
      )}
      <RadioGroup
        label={t("motivator.kpi.records")}
        value={draft.some ? "some" : "all"}
        onChange={(value) => update({ some: value === "some" })}
        options={[
          { value: "all", label: t("motivator.kpi.all") },
          { value: "some", label: t("motivator.kpi.some") },
        ]}
      />
      {draft.some &&
        (draft.criteria ? (
          <CriteriaEditor
            key={draft.module}
            module={draft.module}
            fields={fields}
            users={people}
            draft={draft.criteria}
            onChange={(next) => update({ criteria: next })}
          />
        ) : (
          <div className="space-y-3">
            <p>{t("modules.definitionWrites.complexFilter")}</p>
            <Button
              variant="secondary"
              size="compact"
              onPress={() => update({ criteria: EMPTY_CRITERIA })}
            >
              {t("reports.builder.replaceFilters")}
            </Button>
          </div>
        ))}
    </FormDialog>
  );
}
