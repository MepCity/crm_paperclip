"use client";

import type { FieldDefinition } from "@crm/core/records";
import type { CpqModule } from "@crm/core/records/cpq";
import { type ReactNode, useState } from "react";
import { SelectRecordDialog } from "@/components/records/form/select-record-dialog";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUserNames } from "@/lib/api/client/hooks";
import { CriteriaRows, withRow } from "@/modules/automation-rules/condition-editor";
import type { ConditionDraft } from "@/modules/automation-rules/draft";
import type { Named } from "@/modules/automation-rules/types";

export const NO_ROWS: ConditionDraft = { all: false, rows: [], pattern: "" };
export type ProductNames = Readonly<Record<string, string>>;

/** One step of a rule. */
export function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-4 rounded-lg border border-border p-5">
      <h3 className="font-semibold text-lg text-text">{title}</h3>
      {children}
    </section>
  );
}

export function Radio({
  name,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  name: string;
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <label className="flex items-start gap-2 text-md text-text">
      <input
        type="radio"
        name={name}
        className="mt-1"
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
      <span>
        {label}
        {hint && <span className="block text-sm text-text-muted">{hint}</span>}
      </span>
    </label>
  );
}

/** Opens the product window and hands back the chosen ones with their names. */
export function ChooseProducts({
  label,
  value,
  names,
  most,
  disabled,
  onChange,
}: {
  label: string;
  value: readonly string[];
  names: ProductNames;
  most: number;
  disabled?: boolean;
  onChange: (ids: string[], names: ProductNames) => void;
}) {
  const t = useUiTranslations();
  const [open, setOpen] = useState(false);
  const [tooMany, setTooMany] = useState(false);
  const ownerNames = useUserNames();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="secondary" isDisabled={disabled} onPress={() => setOpen(true)}>
        {label}
      </Button>
      <span className="text-sm text-text-muted">
        {t("cpq.chosen", { count: value.length, most })}
      </span>
      {tooMany && (
        <span role="alert" className="text-danger text-sm">
          {t("cpq.tooMany", { most })}
        </span>
      )}
      {open && (
        <SelectRecordDialog
          selection="multiple"
          module="Products"
          nameField="Product_Name"
          allowCreate={false}
          title={label}
          ownerNames={ownerNames}
          selectedIds={value}
          onCancel={() => setOpen(false)}
          onDone={(chosen) => {
            setOpen(false);
            setTooMany(chosen.length > most);
            if (chosen.length > most) return;
            onChange(
              chosen.map(({ id }) => id),
              Object.fromEntries(chosen.map(({ id, name }) => [id, names[id] ?? name ?? id])),
            );
          }}
        />
      )}
    </div>
  );
}

/** Conditions that are only there when somebody asked for them. */
export function OptionalCriteria({
  label,
  addLabel,
  removeLabel,
  module,
  fields,
  users,
  value,
  onChange,
}: {
  label: string;
  addLabel: string;
  removeLabel: string;
  module: string;
  fields: readonly FieldDefinition[];
  users: readonly Named[];
  value: ConditionDraft | null;
  onChange: (value: ConditionDraft | null) => void;
}) {
  if (!value)
    return (
      <Button variant="ghost" aria-label={label} onPress={() => onChange(withRow(NO_ROWS))}>
        {addLabel}
      </Button>
    );
  return (
    <fieldset className="space-y-3">
      <legend className="sr-only">{label}</legend>
      <CriteriaRows
        choices={{ module, fields, users }}
        draft={value}
        onChange={(next) => onChange(next)}
      />
      <Button variant="ghost" onPress={() => onChange(null)}>
        {removeLabel}
      </Button>
    </fieldset>
  );
}

export function DocumentCriteria({
  module,
  fields,
  users,
  value,
  onChange,
}: {
  module: CpqModule;
  fields: readonly FieldDefinition[];
  users: readonly Named[];
  value: ConditionDraft | null;
  onChange: (value: ConditionDraft | null) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  return (
    <Step title={t("cpq.criteria")}>
      <p className="text-md text-text">
        {value
          ? t("cpq.criteriaSome")
          : t("cpq.criteriaAll", { module: display.getModulePlural(module) })}
      </p>
      <OptionalCriteria
        label={t("cpq.setCriteria")}
        addLabel={t("cpq.setCriteria")}
        removeLabel={t("cpq.removeCriteria")}
        module={module}
        fields={fields}
        users={users}
        value={value}
        onChange={onChange}
      />
    </Step>
  );
}
