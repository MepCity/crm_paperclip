"use client";

import { fits, isKioskWritable, type KioskValue, TEXTS } from "@crm/core/kiosks/model";
import { type CriteriaValue, type FieldDefinition, isFileField } from "@crm/core/records";
import { X } from "lucide-react";
import { useState } from "react";
import { isCriteriaToken } from "@/components/records/criteria/criteria-draft";
import { ValueInput } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { CriteriaRows } from "@/modules/automation-rules/condition-editor";
import { Choice, controlClass, Labeled, WholeNumber } from "@/modules/automation-rules/controls";
import { conditionCriteria, conditionDraft } from "@/modules/automation-rules/draft";
import type { BuilderKit } from "./types";

type Criteria = Parameters<typeof conditionDraft>[0];

/** One of the values the kiosk knows by then. */
export function ReferenceChoice({
  label,
  value,
  kit,
  to,
  hideLabel,
  onChange,
}: {
  label: string;
  value: string;
  kit: BuilderKit;
  /** Offers only values that fit this field. */
  to?: FieldDefinition;
  hideLabel?: boolean;
  onChange: (ref: string) => void;
}) {
  const t = useUiTranslations();
  const options = kit.references.filter((field) => !to || fits(field, to));
  return (
    <Choice
      label={label}
      hideLabel={hideLabel}
      value={value}
      options={[
        { id: "", label: t("criteria.selectValue") },
        ...options.map((field) => ({ id: field.apiName, label: field.label })),
        ...(value && !options.some(({ apiName }) => apiName === value)
          ? [{ id: value, label: t("kiosks.unknownValue", { name: value }) }]
          : []),
      ]}
      onChange={onChange}
    />
  );
}

/** A text that can hold values of the kiosk; the list writes their mark at the end. */
export function MergeText({
  label,
  value,
  kit,
  rows = 1,
  maxLength,
  onChange,
}: {
  label: string;
  value: string;
  kit: BuilderKit;
  rows?: number;
  maxLength: number;
  onChange: (text: string) => void;
}) {
  const t = useUiTranslations();
  return (
    <div className="space-y-1">
      <Labeled label={label}>
        {rows > 1 ? (
          <textarea
            className={`${controlClass} h-auto py-2`}
            rows={rows}
            maxLength={maxLength}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        ) : (
          <input
            className={controlClass}
            maxLength={maxLength}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      </Labeled>
      <select
        aria-label={t("kiosks.insertInto", { name: label })}
        className={`${controlClass} max-w-full text-sm`}
        value=""
        onChange={(event) => {
          const ref = event.target.value;
          if (ref) onChange(`${value}\${${ref}}`.slice(0, maxLength));
        }}
      >
        <option value="">{t("kiosks.insert")}</option>
        {kit.references
          .filter((field) => !isFileField(field))
          .map((field) => (
            <option key={field.apiName} value={field.apiName}>
              {field.label}
            </option>
          ))}
      </select>
    </div>
  );
}

/** A fixed value, one the kiosk knows, or a day counted from the run. */
export function ValueEditor({
  label,
  module,
  field,
  value,
  kit,
  onChange,
}: {
  label: string;
  module: string;
  field: FieldDefinition;
  value: KioskValue;
  kit: BuilderKit;
  onChange: (value: KioskValue) => void;
}) {
  const t = useUiTranslations();
  if (isFileField(field))
    return (
      <ReferenceChoice
        label={label}
        value={value.kind === "ref" ? value.ref : ""}
        kit={kit}
        to={field}
        onChange={(ref) => onChange({ kind: "ref", ref })}
      />
    );
  const day = field.dataType === "date" || field.dataType === "datetime";
  return (
    <div className="space-y-2">
      <Choice
        label={t("kiosks.valueOf", { name: label })}
        value={value.kind}
        options={[
          { id: "fixed", label: t("kiosks.source.fixed") },
          { id: "ref", label: t("kiosks.source.ref") },
          ...(day ? [{ id: "days" as const, label: t("kiosks.source.days") }] : []),
        ]}
        onChange={(kind) =>
          onChange(
            kind === "ref"
              ? { kind, ref: "" }
              : kind === "days"
                ? { kind, days: 0 }
                : { kind: "fixed", value: null },
          )
        }
      />
      {value.kind === "ref" && (
        <ReferenceChoice
          hideLabel
          label={label}
          value={value.ref}
          kit={kit}
          to={field}
          onChange={(ref) => onChange({ kind: "ref", ref })}
        />
      )}
      {value.kind === "days" && (
        <WholeNumber
          label={t("kiosks.daysFromRun")}
          value={value.days}
          onChange={(days) => onChange({ kind: "days", days: days ?? 0 })}
        />
      )}
      {value.kind === "fixed" &&
        (TEXTS.has(field.dataType) ? (
          <MergeText
            label={label}
            value={typeof value.value === "string" ? value.value : ""}
            kit={kit}
            rows={field.dataType === "textarea" ? 3 : 1}
            maxLength={4000}
            onChange={(text) => onChange({ kind: "fixed", value: text })}
          />
        ) : (
          <ValueInput
            module={module}
            field={field}
            label={label}
            value={value.value as CriteriaValue}
            users={kit.users}
            onChange={(next) =>
              onChange(
                isCriteriaToken(next)
                  ? { kind: "ref", ref: "user.id" }
                  : ({ kind: "fixed", value: next } as KioskValue),
              )
            }
          />
        ))}
    </div>
  );
}

/** Fields of a record with the values they get. */
export function FieldRows({
  module,
  rows,
  kit,
  onChange,
}: {
  module: string;
  rows: readonly { field: string; value: KioskValue }[];
  kit: BuilderKit;
  onChange: (rows: { field: string; value: KioskValue }[]) => void;
}) {
  const t = useUiTranslations();
  const writable = kit.fieldsOf(module).filter(isKioskWritable);
  const free = writable.filter(({ apiName }) => !rows.some(({ field }) => field === apiName));
  return (
    <div className="space-y-3">
      {rows.map((row) => {
        const field = writable.find(({ apiName }) => apiName === row.field);
        const label = field ? `${field.label}${field.required ? " *" : ""}` : row.field;
        return (
          <div key={row.field} className="flex gap-2 rounded-md border border-border p-3">
            <div className="min-w-0 grow">
              {field ? (
                <ValueEditor
                  label={label}
                  module={module}
                  field={field}
                  value={row.value}
                  kit={kit}
                  onChange={(value) =>
                    onChange(
                      rows.map((other) => (other.field === row.field ? { ...row, value } : other)),
                    )
                  }
                />
              ) : (
                <p className="text-sm text-danger">{t("kiosks.fieldGone", { name: row.field })}</p>
              )}
            </div>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("kiosks.removeNamed", { name: label })}
              onPress={() => onChange(rows.filter(({ field: name }) => name !== row.field))}
            >
              <X className="size-3" aria-hidden="true" />
            </Button>
          </div>
        );
      })}
      <select
        aria-label={t("kiosks.addField")}
        className={controlClass}
        value=""
        onChange={(event) => {
          const name = event.target.value;
          if (!name) return;
          const chosen = free.find((field) => field.apiName === name);
          onChange([
            ...rows,
            {
              field: name,
              value:
                chosen && isFileField(chosen)
                  ? { kind: "ref", ref: "" }
                  : { kind: "fixed", value: null },
            },
          ]);
        }}
      >
        <option value="">{t("kiosks.addField")}</option>
        {free.map((field) => (
          <option key={field.apiName} value={field.apiName}>
            {field.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Names of fields to show, in the order they were chosen. */
export function FieldNames({
  module,
  names,
  max,
  kit,
  onChange,
}: {
  module: string;
  names: readonly string[];
  max: number;
  kit: BuilderKit;
  onChange: (names: string[]) => void;
}) {
  const t = useUiTranslations();
  const fields = kit.fieldsOf(module);
  const labelOf = (name: string) => fields.find(({ apiName }) => apiName === name)?.label ?? name;
  return (
    <div className="space-y-2">
      <ul className="flex flex-wrap gap-2">
        {names.map((name) => (
          <li
            key={name}
            className="flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-sm text-text"
          >
            {labelOf(name)}
            <button
              type="button"
              className="cursor-pointer"
              aria-label={t("kiosks.removeNamed", { name: labelOf(name) })}
              onClick={() => onChange(names.filter((other) => other !== name))}
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <select
        aria-label={t("kiosks.addField")}
        className={controlClass}
        value=""
        disabled={names.length >= max}
        onChange={(event) => {
          if (event.target.value) onChange([...names, event.target.value]);
        }}
      >
        <option value="">{t("kiosks.addField")}</option>
        {fields
          .filter(({ apiName }) => !names.includes(apiName))
          .map((field) => (
            <option key={field.apiName} value={field.apiName}>
              {field.label}
            </option>
          ))}
      </select>
    </div>
  );
}

/** Condition rows; the rows being typed stay here, the kiosk gets what they say. */
export function Conditions({
  module,
  fields,
  criteria,
  kit,
  optional = false,
  onChange,
}: {
  module: string;
  fields: readonly FieldDefinition[];
  criteria: Criteria;
  kit: BuilderKit;
  optional?: boolean;
  onChange: (criteria: Criteria) => void;
}) {
  const [draft, setDraft] = useState(() => conditionDraft(criteria));
  return (
    <CriteriaRows
      choices={{ module, fields, users: kit.users }}
      draft={draft}
      optional={optional}
      onChange={(next) => {
        const settled = { ...next, all: next.rows.length === 0 };
        setDraft(settled);
        onChange(conditionCriteria(settled));
      }}
    />
  );
}
