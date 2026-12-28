"use client";

import { formatDateTime } from "@crm/core/format";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { serializeCsv } from "@crm/core/transfer/csv";
import { formatFieldValue } from "@/components/records/field-format";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { saveBlob } from "@/lib/save-blob";
import type { Result } from "@/modules/functions/result";
import { type PersonFile, readPerson } from "./actions";

/** Writes what the records say about a person to a file, in the words of the screen. */
export function useHandover(orgSlug: string, users: Readonly<Record<string, string>>) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const text = (module: string, field: FieldDefinition, value: FieldValue): string => {
    if (typeof value === "string" && field.dataType === "ownerlookup") return users[value] ?? value;
    const shown = formatFieldValue(display.adaptField(module, field), value, users, format, {
      groupFormulaDecimals: false,
    });
    if (shown.kind === "empty") return "";
    if (shown.kind === "link") return shown.link.text;
    return shown.kind === "audit" ? shown.name : shown.text;
  };
  return async (
    module: string,
    recordId: string,
    type: "access" | "export",
  ): Promise<Result<PersonFile[]>> => {
    const answer = await readPerson(orgSlug, module, recordId, type);
    if (!answer.ok) return answer;
    const rows = answer.value.flatMap((file, index) =>
      file.fields.flatMap((field) => {
        const value = file.values[field.apiName];
        const written = value === undefined ? "" : text(file.module, field, value);
        return written
          ? [
              [
                String(index + 1),
                display.getModuleSingular(file.module),
                display.adaptField(file.module, field).label,
                written,
              ],
            ]
          : [];
      }),
    );
    const head = (["number", "module", "field", "value"] as const).map((part) =>
      t(`compliance.handover.${part}`),
    );
    // The mark lets spreadsheet programs read Turkish letters in a plain CSV file.
    saveBlob(
      new Blob(["\ufeff", serializeCsv(head, rows)], { type: "text/csv;charset=utf-8" }),
      `${t("compliance.handover.file")} ${formatDateTime(new Date().toISOString(), format).replace(/[\\/:*?"<>|]/g, "-")}.csv`,
    );
    return answer;
  };
}
