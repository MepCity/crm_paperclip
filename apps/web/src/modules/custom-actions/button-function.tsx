"use client";

import type { ButtonArgument, ButtonPlace } from "@crm/core/custom-actions";
import { argumentSources } from "@crm/core/custom-actions/limits";
import type { FunctionArgument } from "@crm/core/functions/model";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { Choice } from "@/modules/automation-rules/controls";
import { ArgumentValue } from "@/modules/functions/value-input";
import type { ButtonSettingsData } from "./port";

export interface FunctionCall {
  functionId: string | null;
  functionArguments: readonly ButtonArgument[];
}

/** Without what the place does not have, such as a record in the utility menu. */
export function fittingArguments(
  { functionId, functionArguments }: FunctionCall,
  place: ButtonPlace,
  functions: ButtonSettingsData["functions"],
): readonly ButtonArgument[] {
  const chosen = functions?.find(({ id }) => id === functionId);
  if (!chosen) return functionArguments;
  return functionArguments.filter(({ name, from }) => {
    const argument = chosen.arguments.find((each) => each.name === name);
    if (!argument) return false;
    const sources = argumentSources(place, argument.type);
    return from.kind === "value" || (from.kind === "record" ? sources.record : sources.fields);
  });
}

/** Which function a button runs, and where each of its arguments comes from. */
export function ButtonFunction({
  module,
  place,
  data,
  call,
  error,
  onChange,
}: {
  module: string;
  place: ButtonPlace;
  data: Pick<ButtonSettingsData, "fields" | "functions">;
  call: FunctionCall;
  error?: string;
  onChange: (call: FunctionCall) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { functions } = data;
  const problem = error ? (
    <p role="alert" className="text-sm text-danger">
      {error}
    </p>
  ) : null;
  // Only administrators get the list; for others the function stays as it is.
  if (!functions)
    return (
      <div className="space-y-2">
        {problem}
        <p className="text-sm text-text-muted">{t("customActions.buttons.functionAdmin")}</p>
      </div>
    );
  const chosen = functions.find(({ id }) => id === call.functionId);
  const used = fittingArguments(call, place, functions);
  const fields = [
    ...(place === "create" ? [] : [{ id: "field:id", label: t("customActions.recordId") }]),
    ...data.fields.map((field) => ({
      id: `field:${field.apiName}`,
      label: field.custom ? field.label : display.getFieldLabel(module, field),
    })),
  ];
  const setFrom = (name: string, from: ButtonArgument["from"] | null) =>
    onChange({
      ...call,
      functionArguments: [
        ...used.filter((argument) => argument.name !== name),
        ...(from ? [{ name, from }] : []),
      ],
    });
  const argument = ({ name, type }: FunctionArgument) => {
    const from = used.find((each) => each.name === name)?.from;
    const label = t("functions.action.value", { name });
    const sources = argumentSources(place, type);
    return (
      <div key={name} className="flex flex-wrap items-end gap-3">
        <Choice
          label={`${label} (${t(`functions.types.${type}`)})`}
          value={from ? (from.kind === "field" ? `field:${from.field}` : from.kind) : ""}
          options={[
            { id: "", label: t("functions.action.default") },
            { id: "value", label: t("functions.action.fixed") },
            ...(sources.record ? [{ id: "record", label: t("functions.action.record") }] : []),
            ...(sources.fields ? fields : []),
          ]}
          onChange={(next) =>
            setFrom(
              name,
              next === ""
                ? null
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
            onChange={(value) => setFrom(name, { kind: "value", value })}
          />
        )}
      </div>
    );
  };
  return (
    <div className="space-y-3">
      <Choice
        label={`${t("customActions.buttons.function")} *`}
        value={chosen?.id ?? ""}
        options={[
          { id: "", label: t("functions.chooseFunction") },
          ...functions.map(({ id, name }) => ({ id, label: name })),
        ]}
        onChange={(functionId) =>
          onChange({ functionId: functionId || null, functionArguments: [] })
        }
      />
      {problem}
      {functions.length === 0 ? (
        <p className="text-sm text-text-muted">
          {t("functions.noFunctions", { category: t("functions.categories.button") })}
        </p>
      ) : null}
      {chosen?.arguments.map(argument)}
      <p className="text-sm text-text-muted">
        {t("customActions.buttons.functionNote")}
        {place === "mass" ? ` ${t("customActions.buttons.functionMass")}` : null}
      </p>
    </div>
  );
}
