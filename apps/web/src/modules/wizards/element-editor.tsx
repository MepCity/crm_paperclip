"use client";

import type { WizardItem } from "@crm/core/wizards/model";
import { useUiTranslations } from "@/i18n/client-provider";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { WizardChoices } from "./types";

export function WizardElementEditor({
  item,
  choices,
  fields,
  onChange,
}: {
  item: Extract<WizardItem, { kind: "widget" | "query" }>;
  choices: WizardChoices;
  fields: readonly { id: string; label: string }[];
  onChange: (item: WizardItem) => void;
}) {
  const t = useUiTranslations();
  if (item.kind === "query" && !choices.queries)
    return <p className="text-sm text-text-muted">{t("wizards.problem.query_admin")}</p>;

  const entries = item.kind === "widget" ? (choices.widgets ?? []) : (choices.queries ?? []);
  const selected = item.kind === "widget" ? item.widgetId : item.queryId;
  return (
    <div className="space-y-2">
      <Choice
        label={t(`wizards.${item.kind}`)}
        value={selected}
        options={[
          { id: "", label: t("wizards.chooseElement") },
          ...entries.map(({ id, name }) => ({ id, label: name })),
          ...(selected && !entries.some(({ id }) => id === selected)
            ? [{ id: selected, label: t("wizards.elementUnavailable") }]
            : []),
        ]}
        onChange={(id) => {
          if (item.kind === "widget") onChange({ ...item, widgetId: id });
          else {
            const query = choices.queries?.find((one) => one.id === id);
            onChange({
              ...item,
              queryId: id,
              parameters: Object.fromEntries(
                (query?.params ?? []).map((name) => [name, { kind: "text", text: "" }]),
              ),
            });
          }
        }}
      />
      {item.kind === "query" &&
        Object.entries(item.parameters).map(([name, binding]) => (
          <div key={name} className="space-y-1">
            <Choice
              label={t("wizards.parameter", { name })}
              value={binding.kind === "text" ? "" : binding.field}
              options={[{ id: "", label: t("functions.action.fixed") }, ...fields]}
              onChange={(field) =>
                onChange({
                  ...item,
                  parameters: {
                    ...item.parameters,
                    [name]: field ? { kind: "field", field } : { kind: "text", text: "" },
                  },
                })
              }
            />
            {binding.kind === "text" && (
              <Labeled label={t("uiBuilder.arguments.valueOf", { name })}>
                <input
                  className={controlClass}
                  value={binding.text}
                  maxLength={10_000}
                  onChange={(event) =>
                    onChange({
                      ...item,
                      parameters: {
                        ...item.parameters,
                        [name]: { kind: "text", text: event.target.value },
                      },
                    })
                  }
                />
              </Labeled>
            )}
          </div>
        ))}
    </div>
  );
}
