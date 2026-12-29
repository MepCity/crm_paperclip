"use client";

import { Select, SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";
import { ImportMappingStep } from "./mapping-step";
import type { FieldMapping, ImportPreview } from "./types";

export interface DependentFile {
  file: File | null;
  charset: ImportPreview["charset"];
  delimiter: NonNullable<ImportPreview["delimiter"]> | "auto";
  sheet?: string | undefined;
  preview?: ImportPreview | undefined;
  dirty: boolean;
  error?: string | undefined;
  parentColumn?: number | undefined;
  mainColumn?: number | null | undefined;
  mapping: FieldMapping[];
  valid: boolean;
}

export const emptyDependent: DependentFile = {
  file: null,
  charset: "UTF-8",
  delimiter: "auto",
  dirty: false,
  mapping: [],
  valid: true,
};

export function DependentMappingStep({
  label,
  main,
  preview,
  entry,
  updateOnly,
  onChange,
  onValidityChange,
}: {
  label: string;
  main: ImportPreview;
  preview: ImportPreview;
  entry: DependentFile;
  updateOnly: boolean;
  onChange(change: Partial<DependentFile>): void;
  onValidityChange(valid: boolean): void;
}) {
  const t = useUiTranslations();
  const mainColumns = main.headers.map((name, column) => ({ id: String(column), name }));
  if (updateOnly) mainColumns.push({ id: "record", name: t("records.transfer.existingParentId") });

  return (
    <section className="space-y-4">
      <h2 className="font-semibold text-text">
        {label} ({preview.fileName})
      </h2>
      <fieldset className="flex flex-wrap gap-3">
        <legend className="font-semibold text-text">{t("records.transfer.parentId")}</legend>
        <Select
          label={t("records.transfer.dependentParentColumn")}
          items={preview.headers.map((name, id) => ({ id, name }))}
          selectedKey={entry.parentColumn ?? null}
          isRequired
          onSelectionChange={(key) =>
            onChange({ parentColumn: key === null ? undefined : Number(key) })
          }
        >
          {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
        </Select>
        <Select
          label={t("records.transfer.mainParentColumn")}
          items={mainColumns}
          selectedKey={
            entry.mainColumn === null
              ? updateOnly
                ? "record"
                : null
              : String(entry.mainColumn ?? "")
          }
          isRequired
          onSelectionChange={(key) =>
            onChange({
              mainColumn: key === "record" ? null : key === null ? undefined : Number(key),
            })
          }
        >
          {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
        </Select>
      </fieldset>
      <ImportMappingStep
        headers={preview.headers}
        sampleRows={preview.sampleRows}
        sampleTexts={preview.sampleTexts}
        columns={preview.columns}
        fields={preview.fields}
        recordIdLabels={[
          t("records.transfer.lineId"),
          "Line ID",
          ...(preview.fields.find(({ apiName }) => apiName === "id")?.aliases ?? []),
        ]}
        mapping={entry.mapping}
        onMappingChange={(mapping) => onChange({ mapping })}
        defaults={[]}
        requireAllRequired={!updateOnly}
        onValidityChange={onValidityChange}
      />
    </section>
  );
}
