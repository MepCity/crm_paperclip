"use client";

import {
  type FieldValueRow,
  fitsField,
  isConnectable,
  pointsTo,
} from "@crm/core/automation/connected";
import { isRuleWritable } from "@crm/core/automation/model";
import type { CriteriaValue } from "@crm/core/records";
import { ValueInput } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { Choice } from "@/modules/automation-rules/controls";
import type { EditorChoices } from "@/modules/automation-rules/types";

/** Fields of `target` with what they get: a fixed value or something of the starting record. */
export function FieldValues({
  target,
  source,
  rows,
  onChange,
}: {
  target: EditorChoices;
  source: EditorChoices;
  rows: readonly FieldValueRow[];
  onChange: (rows: FieldValueRow[]) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const fields = target.fields.filter(isConnectable);
  const change = (at: number, row: FieldValueRow) =>
    onChange(rows.map((other, index) => (index === at ? row : other)));
  return (
    <div className="space-y-3">
      {rows.map((row, index) => {
        const count = index + 1;
        const field = fields.find(({ apiName }) => apiName === row.field);
        const sources = field
          ? [
              ...(isRuleWritable(field) ? [{ id: "value", label: t("connected.from.value") }] : []),
              ...(pointsTo(field, source.module)
                ? [
                    {
                      id: "record",
                      label: t("connected.from.record", {
                        module: display.getModuleSingular(source.module),
                      }),
                    },
                  ]
                : []),
              ...source.fields
                .filter((other) => fitsField(field, other))
                .map((other) => ({
                  id: `field:${other.apiName}`,
                  label: `${display.getModuleSingular(source.module)}: ${display.getFieldLabel(source.module, other)}`,
                })),
            ]
          : [];
        const { from } = row;
        const chosen = from.kind === "field" ? `field:${from.field}` : from.kind;
        return (
          <fieldset
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id and hold no state
            key={index}
            aria-label={t("connected.valueNumber", { count })}
            className="space-y-2 rounded-md border border-border p-3"
          >
            <div className="flex flex-wrap items-end gap-2">
              <Choice
                label={t("connected.fieldNumber", { count })}
                value={row.field}
                options={[
                  { id: "", label: t("criteria.selectField") },
                  ...fields
                    .filter(
                      ({ apiName }) =>
                        apiName === row.field || !rows.some((other) => other.field === apiName),
                    )
                    .map((option) => ({
                      id: option.apiName,
                      label: display.getFieldLabel(target.module, option),
                    })),
                ]}
                onChange={(name) => {
                  const next = fields.find(({ apiName }) => apiName === name);
                  change(index, {
                    field: name,
                    from:
                      next && pointsTo(next, source.module)
                        ? { kind: "record" }
                        : { kind: "value", value: null },
                  });
                }}
              />
              <Button
                variant="ghost"
                aria-label={t("connected.removeValue", { count })}
                onPress={() => onChange(rows.filter((_, at) => at !== index))}
              >
                {t("criteria.remove")}
              </Button>
            </div>
            {field && (
              <Choice
                label={t("connected.fromNumber", { count })}
                value={sources.some(({ id }) => id === chosen) ? chosen : ""}
                options={[{ id: "", label: t("criteria.selectValue") }, ...sources]}
                onChange={(id) =>
                  change(index, {
                    ...row,
                    from: id.startsWith("field:")
                      ? { kind: "field", field: id.slice("field:".length) }
                      : id === "record"
                        ? { kind: "record" }
                        : { kind: "value", value: null },
                  })
                }
              />
            )}
            {field && from.kind === "value" && isRuleWritable(field) && (
              <ValueInput
                module={target.module}
                field={field}
                label={t("connected.valueNumber", { count })}
                value={from.value as CriteriaValue}
                users={target.users}
                onChange={(value) =>
                  change(index, { ...row, from: { kind: "value", value: value as never } })
                }
              />
            )}
          </fieldset>
        );
      })}
      <Button
        variant="ghost"
        isDisabled={rows.length >= 50}
        onPress={() => onChange([...rows, { field: "", from: { kind: "value", value: null } }])}
      >
        {t("connected.addValue")}
      </Button>
    </div>
  );
}
