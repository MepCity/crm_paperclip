"use client";

import { isReportDate, isReportNumber } from "@crm/core/definitions/report-fields";
import type { RequirementModule } from "@crm/core/partners";
import { REQUIREMENT_KINDS, type Requirement } from "@crm/core/partners/model";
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
import { DialogFrame } from "@/modules/functions/shared";
import { Amount } from "@/modules/motivator/number-input";

/** The day a record of a module most often counts on. */
const USUAL_DATE: Readonly<Record<string, string>> = { Deals: "Closing_Date" };

/** One requirement of a tier; the program is saved as a whole afterwards. */
export function RequirementDialog({
  requirement,
  modules,
  people,
  onClose,
  onDone,
}: {
  requirement: Requirement | null;
  modules: readonly RequirementModule[];
  people: readonly { id: string; name: string }[];
  onClose: () => void;
  onDone: (requirement: Requirement) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { timeZone } = useFormat();
  const fieldsOf = (module: string) => modules.find((one) => one.module === module)?.fields ?? [];
  const start = (module: string) => {
    const fields = fieldsOf(module);
    const wanted = USUAL_DATE[module] ?? "Created_Time";
    return {
      module,
      field: "",
      dateField:
        (fields.find((field) => field.apiName === wanted) ?? fields.find(isReportDate))?.apiName ??
        "",
      some: false,
      criteria: EMPTY_CRITERIA as ReturnType<typeof draftFromCriteria>,
    };
  };
  const [draft, setDraft] = useState(() =>
    requirement
      ? {
          ...requirement,
          field: requirement.field ?? "",
          some: requirement.criteria !== null,
          criteria: requirement.criteria
            ? draftFromCriteria(requirement.criteria, timeZone)
            : EMPTY_CRITERIA,
        }
      : {
          id: crypto.randomUUID() as string,
          name: "",
          description: "",
          count: "count" as Requirement["count"],
          min: null as number | null,
          max: null as number | null,
          ...start(
            modules.find((one) => one.module === "Deals")?.module ?? modules[0]?.module ?? "",
          ),
        },
  );
  const update = (changes: Partial<typeof draft>) => setDraft({ ...draft, ...changes });
  const fields = fieldsOf(draft.module);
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
      : [{ id: chosen, label: t("partners.program.choose") }, ...found];
  };
  const known = modules.some((one) => one.module === draft.module);
  const counted = draft.count === "count";
  const ready =
    draft.name.trim() !== "" &&
    known &&
    draft.dateField !== "" &&
    (counted || draft.field !== "") &&
    (draft.min !== null || draft.max !== null) &&
    (draft.min === null || draft.max === null || draft.min <= draft.max) &&
    (!draft.some ||
      !draft.criteria ||
      (draft.criteria.rows.length > 0 && isDraftComplete(draft.criteria, fields)));
  return (
    <DialogFrame
      title={t(
        requirement ? "partners.program.requirement.edit" : "partners.program.requirement.new",
      )}
      onClose={onClose}
    >
      <TextField
        label={t("partners.program.name")}
        isRequired
        maxLength={100}
        value={draft.name}
        onChange={(name) => update({ name })}
      />
      <TextField
        label={t("partners.program.description")}
        maxLength={1000}
        value={draft.description}
        onChange={(description) => update({ description })}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Choice
          label={t("partners.program.requirement.module")}
          value={draft.module}
          options={[
            ...(known ? [] : [{ id: draft.module, label: t("partners.program.choose") }]),
            ...modules.map(({ module }) => ({
              id: module,
              label: display.getModulePlural(module),
            })),
          ]}
          onChange={(module) => update(start(module))}
        />
        <Choice
          label={t("partners.program.requirement.dateField")}
          value={draft.dateField}
          options={options(isReportDate, draft.dateField)}
          onChange={(dateField) => update({ dateField })}
        />
        <Choice
          label={t("partners.program.requirement.count")}
          value={draft.count}
          options={REQUIREMENT_KINDS.map((id) => ({
            id,
            label: t(`partners.program.requirement.counts.${id}`),
          }))}
          onChange={(count) => update({ count, ...(count === "count" ? { field: "" } : {}) })}
        />
        {!counted && (
          <Choice
            label={t("partners.program.requirement.field")}
            value={draft.field}
            options={options(isReportNumber, draft.field)}
            onChange={(field) => update({ field })}
          />
        )}
      </div>
      <div className="flex flex-wrap gap-4">
        <Amount
          label={t("partners.program.requirement.min")}
          value={draft.min}
          onChange={(min) => update({ min })}
        />
        <Amount
          label={t("partners.program.requirement.max")}
          value={draft.max}
          onChange={(max) => update({ max })}
        />
      </div>
      <RadioGroup
        label={t("partners.program.requirement.records")}
        value={draft.some ? "some" : "all"}
        onChange={(value) => update({ some: value === "some" })}
        options={[
          { value: "all", label: t("partners.program.requirement.every") },
          { value: "some", label: t("partners.program.requirement.some") },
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
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
        <Button
          isDisabled={!ready}
          onPress={() =>
            onDone({
              id: draft.id,
              name: draft.name.trim(),
              description: draft.description,
              module: draft.module,
              criteria: !draft.some
                ? null
                : draft.criteria
                  ? criteriaFromDraft(draft.criteria)
                  : (requirement?.criteria ?? null),
              count: draft.count,
              field: counted ? null : draft.field,
              dateField: draft.dateField,
              min: draft.min,
              max: draft.max,
            })
          }
        >
          {t("common.actions.confirm")}
        </Button>
      </div>
    </DialogFrame>
  );
}
