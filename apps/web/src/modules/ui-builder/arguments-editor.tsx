"use client";

import type { ComponentArguments, ComponentVariable } from "@crm/core/ui-components/model";
import { controlClass } from "@/components/records/criteria/control-class";
import { useUiTranslations } from "@/i18n/client-provider";

/** What the variables of a component get where it opens: a text, or a field of the record. */
export function ArgumentsEditor({
  variables,
  fields,
  value,
  error,
  onChange,
}: {
  variables: readonly ComponentVariable[];
  /** None where the component opens without a record. */
  fields: readonly { apiName: string; label: string }[];
  value: ComponentArguments;
  error?: string;
  onChange: (value: ComponentArguments) => void;
}) {
  const t = useUiTranslations();
  if (!variables.length) return null;
  const set = (name: string, next: ComponentArguments[string]) =>
    onChange({ ...value, [name]: next });
  return (
    <fieldset className="space-y-3">
      <legend className="mb-1 text-md font-semibold text-text">
        {t("uiBuilder.arguments.title")}
      </legend>
      {variables.map(({ name, label, required, type }) => {
        const current = value[name] ?? { kind: "text", text: "" };
        return (
          <div key={name} className="space-y-1">
            <span className="text-sm text-text-muted">
              {label}
              {required ? " *" : ""} · {t(`uiBuilder.types.${type}`)}
            </span>
            <div className="flex flex-wrap gap-2">
              {fields.length ? (
                <select
                  aria-label={t("uiBuilder.arguments.source", { name: label })}
                  className={controlClass}
                  value={current.kind}
                  onChange={(event) =>
                    set(
                      name,
                      event.target.value === "field"
                        ? { kind: "field", field: fields[0]?.apiName ?? "id" }
                        : { kind: "text", text: "" },
                    )
                  }
                >
                  <option value="text">{t("uiBuilder.arguments.text")}</option>
                  <option value="field">{t("uiBuilder.arguments.field")}</option>
                </select>
              ) : null}
              {current.kind === "field" ? (
                <select
                  aria-label={t("uiBuilder.arguments.fieldOf", { name: label })}
                  className={controlClass}
                  value={current.field}
                  onChange={(event) => set(name, { kind: "field", field: event.target.value })}
                >
                  {fields.some(({ apiName }) => apiName === current.field) ? null : (
                    <option value={current.field}>{current.field}</option>
                  )}
                  {fields.map(({ apiName, label: text }) => (
                    <option key={apiName} value={apiName}>
                      {text}
                    </option>
                  ))}
                </select>
              ) : type === "boolean" ? (
                <select
                  aria-label={t("uiBuilder.arguments.valueOf", { name: label })}
                  className={controlClass}
                  value={current.text}
                  onChange={(event) => set(name, { kind: "text", text: event.target.value })}
                >
                  <option value="">{t("uiBuilder.run.choose")}</option>
                  <option value="true">{t("uiBuilder.arguments.yes")}</option>
                  <option value="false">{t("uiBuilder.arguments.no")}</option>
                </select>
              ) : (
                <input
                  aria-label={t("uiBuilder.arguments.valueOf", { name: label })}
                  className={`${controlClass} grow`}
                  type={type}
                  step={type === "number" ? "any" : undefined}
                  maxLength={500}
                  value={current.text}
                  onChange={(event) => set(name, { kind: "text", text: event.target.value })}
                />
              )}
            </div>
          </div>
        );
      })}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
