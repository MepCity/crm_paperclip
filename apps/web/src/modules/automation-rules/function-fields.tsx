"use client";

import type { RuleAction } from "@crm/core/automation/model";
import type { FunctionArgument } from "@crm/core/functions/model";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { ArgumentValue } from "@/modules/functions/value-input";
import { Choice } from "./controls";
import type { EditorChoices } from "./types";

type FunctionAction = Extract<RuleAction, { kind: "function" }>;
type Source = FunctionAction["arguments"][number]["from"];

/** Which function a rule runs, and where each of its arguments comes from. */
export function FunctionFields({
  action,
  choices,
  onChange,
}: {
  action: FunctionAction;
  choices: EditorChoices;
  onChange: (action: FunctionAction) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { functions, fields, module } = choices;
  // Only administrators get the list; for others the action stays as it is.
  if (!functions)
    return (
      <p className="text-sm text-text-muted">
        {t("automation.kind.function")}: {t("automation.problem.function_admin")}
      </p>
    );
  const chosen = functions.find(({ id }) => id === action.functionId);
  const sourceOf = (name: string) => action.arguments.find((item) => item.name === name)?.from;
  const setSource = (name: string, from: Source | undefined) =>
    onChange({
      ...action,
      arguments: [
        ...action.arguments.filter((item) => item.name !== name),
        ...(from ? [{ name, from }] : []),
      ],
    });
  const argument = ({ name, type }: FunctionArgument) => {
    const from = sourceOf(name);
    const label = t("functions.action.value", { name });
    return (
      <div key={name} className="flex flex-wrap items-end gap-3">
        <Choice
          label={`${label} (${t(`functions.types.${type}`)})`}
          value={from ? (from.kind === "field" ? `field:${from.field}` : from.kind) : ""}
          options={[
            { id: "", label: t("functions.action.default") },
            { id: "value", label: t("functions.action.fixed") },
            ...(type === "record"
              ? [{ id: "record", label: t("functions.action.record") }]
              : fields.map((field) => ({
                  id: `field:${field.apiName}`,
                  label: display.getFieldLabel(module, field),
                }))),
          ]}
          onChange={(next) =>
            setSource(
              name,
              next === ""
                ? undefined
                : next === "value"
                  ? { kind: "value", value: null }
                  : next === "record"
                    ? { kind: "record" }
                    : { kind: "field", field: next.slice("field:".length) },
            )
          }
        />
        {from?.kind === "value" && (
          <ArgumentValue
            label={`${label}: ${t("functions.action.fixed")}`}
            type={type}
            value={from.value}
            modules={[module]}
            onChange={(value) =>
              setSource(name, { kind: "value", value: value as typeof from.value })
            }
          />
        )}
      </div>
    );
  };
  return (
    <div className="basis-full space-y-3">
      <Choice
        label={t("functions.function")}
        value={action.functionId}
        options={[
          { id: "", label: t("functions.chooseFunction") },
          ...functions.map(({ id, name }) => ({ id, label: name })),
          ...(action.functionId && !chosen
            ? [{ id: action.functionId, label: t("functions.action.gone") }]
            : []),
        ]}
        onChange={(functionId) => onChange({ ...action, functionId, arguments: [] })}
      />
      {functions.length === 0 && (
        <p className="text-sm text-text-muted">
          {t("functions.noFunctions", { category: t("functions.categories.automation") })}
        </p>
      )}
      {chosen?.arguments.map(argument)}
      <p className="text-sm text-text-muted">{t("functions.action.hint")}</p>
    </div>
  );
}
