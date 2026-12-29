"use client";

import "./import-wizard.css";
import { documentItemsField } from "@crm/core/transfer/dependents";
import { normalizeKey } from "@crm/core/transfer/mapping";
import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { translator } from "@/i18n/catalogs";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import type { UnmappedColumn } from "./create-fields-dialog";
import { type DependentFile, DependentMappingStep, emptyDependent } from "./dependent-mapping-step";
import { ImportSummary } from "./import-summary";
import { ImportMappingStep } from "./mapping-step";
import { RecordHandlingStep } from "./record-handling-step";
import {
  type Charset,
  type CsvDelimiter,
  type DependentMapping,
  errorMessage,
  type FieldMapping,
  type ImportJob,
  type ImportMode,
  type ImportPreview,
  type ImportWizardProps,
  reasonMessage,
} from "./types";
import { UploadStep } from "./upload-step";

const STEP_KEYS = [
  "records.transfer.stepUpload",
  "records.transfer.stepHandling",
  "records.transfer.stepMapping",
] as const;

export function ImportWizard({
  module,
  moduleLabel,
  dependentLists = [],
  client,
  onCancel,
  onDone,
  historyHref,
}: ImportWizardProps) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const title =
    module === "Leads" && moduleLabel === translator(language)("metadata.modules.Leads.plural")
      ? t("records.transfer.leadsWizardTitle")
      : t("records.transfer.wizardTitle", { module: moduleLabel });
  const [step, setStep] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [charset, setCharset] = useState<Charset>("UTF-8");
  // "auto" until a preview reports what it found; the user may then pick another separator.
  const [delimiter, setDelimiter] = useState<CsvDelimiter | "auto">("auto");
  const [sheet, setSheet] = useState<string>();
  const [sheetAsked, setSheetAsked] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [dependentFiles, setDependentFiles] = useState<Record<string, DependentFile>>({});
  const patchDependent = (field: string, change: Partial<DependentFile>) =>
    setDependentFiles((current) => {
      const file = current[field] ?? emptyDependent;
      if (
        Object.entries(change).every(([key, value]) => file[key as keyof DependentFile] === value)
      )
        return current;
      return { ...current, [field]: { ...file, ...change } };
    });
  const [mode, setMode] = useState<ImportMode>("add");
  const [assignmentRuleId, setAssignmentRuleId] = useState<string>();
  const [matchField, setMatchField] = useState("");
  const [skipField, setSkipField] = useState<string | null>(null);
  const [automation, setAutomation] = useState(true);
  const [ignoreEmpty, setIgnoreEmpty] = useState(true);
  const [mapping, setMapping] = useState<FieldMapping[]>([]);
  const [defaults, setDefaults] = useState<{ field: string; value: string }[]>([]);
  const [mappingValid, setMappingValid] = useState(true);
  const [busy, setBusy] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [job, setJob] = useState<ImportJob | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [createdFields, setCreatedFields] = useState<
    { apiName: string; label: string; required: boolean; type: string }[]
  >([]);
  const createFields = client.createFields;
  const onCreateFields = createFields
    ? async (columns: UnmappedColumn[]) => {
        const made = (
          await createFields(columns.map(({ header, type }) => ({ label: header.trim(), type })))
        ).map((field, index) => ({
          ...field,
          column: columns[index]?.column ?? -1,
          type: columns[index]?.type ?? "text",
        }));
        setCreatedFields((current) => [
          ...current,
          ...made.map(({ apiName, label, type }) => ({ apiName, label, type, required: false })),
        ]);
        return made;
      }
    : undefined;
  const onValidity = useCallback((valid: boolean) => setMappingValid(valid), []);

  async function next() {
    if (step === 0 && file) {
      setBusy(true);
      setFileError(null);
      try {
        // Read all selected files before asking about sheets so they can be chosen together.
        const separator = delimiter === "auto" ? undefined : delimiter;
        const mainUnchanged =
          sheetAsked &&
          preview &&
          preview.sheet === sheet &&
          preview.charset === charset &&
          (preview.delimiter ?? "auto") === delimiter;
        const result = mainUnchanged
          ? preview
          : sheet !== undefined
            ? await client.preview(file, charset, separator, sheet)
            : separator
              ? await client.preview(file, charset, separator)
              : await client.preview(file, charset);
        if (!result) return;
        setPreview(result);
        setDelimiter(result.delimiter ?? "auto");
        setSheet(result.sheet);
        setSkipField(result.defaultMatchField);
        setMapping(result.suggestedMapping);
        setMatchField(
          (result.matchFields.find((m) => m.field !== "id") ?? result.matchFields[0])?.field ?? "",
        );
        let ask = sheet === undefined && (result.sheets?.length ?? 0) > 1;
        let failed = false;
        const mainColumnsChanged =
          !preview ||
          preview.headers.length !== result.headers.length ||
          preview.headers.some((name, index) => name !== result.headers[index]);
        const suggestedParent = (lines: ImportPreview) => {
          const header = lines.parentColumn == null ? undefined : lines.headers[lines.parentColumn];
          const matches = header
            ? result.headers.flatMap((name, index) =>
                normalizeKey(name) === normalizeKey(header) ? [index] : [],
              )
            : [];
          return matches.length === 1 ? matches[0] : undefined;
        };
        for (const { apiName } of dependentLists) {
          const entry = dependentFiles[apiName];
          if (!entry?.file) continue;
          if (entry.preview && !entry.dirty) {
            if (mainColumnsChanged)
              patchDependent(apiName, { mainColumn: suggestedParent(entry.preview) });
            continue;
          }
          try {
            const lines = await client.preview(
              entry.file,
              entry.charset,
              entry.delimiter === "auto" ? undefined : entry.delimiter,
              entry.sheet,
              apiName,
            );
            patchDependent(apiName, {
              preview: lines,
              dirty: false,
              error: undefined,
              delimiter: lines.delimiter ?? "auto",
              sheet: lines.sheet,
              parentColumn: lines.parentColumn ?? undefined,
              mainColumn: suggestedParent(lines),
              mapping: lines.suggestedMapping,
              valid: true,
            });
            ask ||= entry.sheet === undefined && (lines.sheets?.length ?? 0) > 1;
          } catch (error) {
            failed = true;
            const message =
              error &&
              typeof error === "object" &&
              "code" in error &&
              error.code === "too_many_rows"
                ? reasonMessage("too_many_rows", t)
                : errorMessage(error, t);
            patchDependent(apiName, { error: message });
          }
        }
        setSheetAsked(ask);
        if (!ask && !failed) setStep(1);
      } catch (error) {
        setFileError(errorMessage(error, t));
      } finally {
        setBusy(false);
      }
    } else if (step === 1) {
      setStep(2);
    }
  }

  const selected = dependentLists.flatMap(({ apiName, label }) => {
    const entry = dependentFiles[apiName];
    return entry?.file ? [{ apiName, entry, label }] : [];
  });
  const dependents = selected.flatMap(({ entry }): DependentMapping[] =>
    entry.preview &&
    entry.parentColumn !== undefined &&
    entry.mainColumn !== undefined &&
    (entry.mainColumn !== null || mode === "update") &&
    entry.valid
      ? [
          {
            uploadId: entry.preview.uploadId,
            parentColumn: entry.parentColumn,
            mainColumn: entry.mainColumn,
            mapping: entry.mapping,
          },
        ]
      : [],
  );
  const items = documentItemsField(module);
  const withoutLines =
    items && mode !== "update" && !selected.some(({ apiName }) => apiName === items);

  async function run() {
    if (!preview || dependents.length !== selected.length) return;
    setBusy(true);
    setRunError(null);
    try {
      const result = await client.run(preview.uploadId, {
        mode,
        matchField: mode === "add" ? skipField : matchField,
        ignoreEmptyOnUpdate: mode === "add" ? false : ignoreEmpty,
        mapping,
        ...(dependents.length ? { dependents } : {}),
        defaults: defaults.filter((entry) => entry.field && entry.value.trim()),
        ...(automation ? {} : { triggerAutomation: false }),
        ...(assignmentRuleId && mode !== "update" ? { assignmentRuleId } : {}),
      });
      setJob(result);
    } catch (error) {
      setRunError(errorMessage(error, t));
    } finally {
      setBusy(false);
    }
  }

  function cancel() {
    if (file || selected.length) setConfirmOpen(true);
    else onCancel();
  }

  if (job) {
    return (
      <div className="flex flex-col gap-6 p-6">
        <h1 className="text-(length:--size-task-title) font-semibold text-text">{title}</h1>
        <ImportSummary
          job={job}
          historyHref={historyHref}
          onDone={onDone}
          loadRefused={client.refusedRows}
        />
      </div>
    );
  }

  const recordIdLabel = preview?.matchFields.find((item) => item.field === "id")?.label;
  const recordIdLabels = recordIdLabel ? [recordIdLabel] : undefined;
  const mappingFields = preview
    ? [
        ...preview.fields,
        ...createdFields,
        ...(recordIdLabel
          ? [{ apiName: "id", label: recordIdLabel, required: false, type: "text" }]
          : []),
      ]
    : [];
  const last = step === 2;
  const nextDisabled = busy || (step === 0 && !file);
  return (
    <div className="flex min-h-full flex-col gap-4 bg-bg p-4 md:p-5" data-module={module}>
      <header className="grid items-center gap-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <h1 className="text-(length:--size-task-title) font-semibold text-text">{title}</h1>
        <ol
          className="flex overflow-x-auto text-sm text-text-muted"
          aria-label={t("records.transfer.stepsAria")}
        >
          {STEP_KEYS.map((key, i) => (
            <li
              key={key}
              aria-current={i === step ? "step" : undefined}
              className="import-wizard-step"
            >
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-(--step-dot)" />
              <span className="sr-only">{i + 1}. </span>
              {t(key)}
            </li>
          ))}
        </ol>
      </header>
      <div className="flex min-w-0 flex-1 flex-col rounded-lg border border-border bg-surface">
        <div className="flex flex-1 flex-col gap-6 p-4 md:p-6">
          {step === 0 ? (
            <UploadStep
              module={module}
              sampleXlsxUrl={client.sampleXlsxUrl}
              sheets={preview?.sheets}
              sheet={sheet}
              onSheetChange={setSheet}
              file={file}
              charset={charset}
              delimiter={delimiter}
              onDelimiterChange={setDelimiter}
              error={fileError}
              sampleCsvUrl={client.sampleCsvUrl}
              disabled={busy}
              onFileChange={(next) => {
                setFile(next);
                setPreview(null);
                setSheetAsked(false);
                setSheet(undefined);
                setDelimiter("auto");
              }}
              onCharsetChange={setCharset}
              onError={setFileError}
            />
          ) : null}
          {step === 0 &&
            dependentLists.map(({ apiName, label }) => {
              const entry = dependentFiles[apiName] ?? emptyDependent;
              const title = t("records.transfer.addDependentFile", { list: label });
              return (
                <section
                  key={apiName}
                  className="mx-auto w-full max-w-(--size-import-upload-width) space-y-2"
                >
                  <h2 className="font-semibold text-text">{title}</h2>
                  <UploadStep
                    module={module}
                    dependentField={apiName}
                    groupLabel={title}
                    file={entry.file}
                    charset={entry.charset}
                    delimiter={entry.delimiter}
                    sheets={entry.preview?.sheets}
                    sheet={entry.sheet}
                    error={entry.error ?? null}
                    disabled={busy}
                    onFileChange={(file) =>
                      patchDependent(apiName, {
                        ...emptyDependent,
                        file,
                        charset: entry.charset,
                        dirty: true,
                      })
                    }
                    onCharsetChange={(charset) => patchDependent(apiName, { charset, dirty: true })}
                    onDelimiterChange={(delimiter) =>
                      patchDependent(apiName, { delimiter, dirty: true })
                    }
                    onSheetChange={(sheet) => patchDependent(apiName, { sheet, dirty: true })}
                    onError={(error) => patchDependent(apiName, { error: error ?? undefined })}
                  />
                </section>
              );
            })}
          {step === 1 && preview ? (
            <RecordHandlingStep
              moduleLabel={moduleLabel}
              preview={preview}
              mode={mode}
              matchField={matchField}
              skipField={skipField}
              onSkipFieldChange={setSkipField}
              automation={automation}
              onAutomationChange={setAutomation}
              ignoreEmptyOnUpdate={ignoreEmpty}
              onModeChange={setMode}
              onMatchFieldChange={setMatchField}
              onIgnoreEmptyChange={setIgnoreEmpty}
              assignmentRuleId={assignmentRuleId}
              onAssignmentRuleChange={setAssignmentRuleId}
            />
          ) : null}
          {step === 2 && preview ? (
            <ImportMappingStep
              headers={preview.headers}
              sampleRows={preview.sampleRows}
              sampleTexts={preview.sampleTexts}
              columns={preview.columns}
              matchField={mode === "add" ? undefined : matchField}
              fields={mappingFields}
              recordIdLabels={recordIdLabels}
              mapping={mapping}
              onMappingChange={setMapping}
              defaults={defaults}
              onDefaultsChange={setDefaults}
              requireAllRequired={mode !== "update"}
              onValidityChange={onValidity}
              onCreateFields={onCreateFields}
            />
          ) : null}
          {last && preview
            ? selected.map(({ apiName, entry, label }) =>
                entry.preview ? (
                  <DependentMappingStep
                    key={apiName}
                    label={label}
                    main={preview}
                    preview={entry.preview}
                    entry={entry}
                    updateOnly={mode === "update"}
                    onChange={(change) => patchDependent(apiName, change)}
                    onValidityChange={(valid) => patchDependent(apiName, { valid })}
                  />
                ) : null,
              )
            : null}
          {runError ? (
            <p role="alert" className="text-sm text-danger">
              {runError}
            </p>
          ) : null}
        </div>
        <footer className="sticky bottom-0 rounded-b-lg border-t border-border bg-surface px-4 py-3 md:px-6">
          {last && withoutLines ? (
            <p role="status" className="mb-3 text-sm text-text">
              {t("records.transfer.withoutLinesWarning")}
            </p>
          ) : null}
          <div className="flex items-center justify-between">
            <Button variant="secondary" isDisabled={busy} onPress={cancel}>
              {t("records.transfer.cancel")}
            </Button>
            <div className="flex items-center gap-3">
              {busy && last ? (
                <span className="text-sm text-text-muted">{t("records.transfer.importing")}</span>
              ) : null}
              {step > 0 ? (
                <Button variant="secondary" isDisabled={busy} onPress={() => setStep(step - 1)}>
                  {t("records.transfer.back")}
                </Button>
              ) : null}
              {last ? (
                <Button
                  isDisabled={busy || !mappingValid || selected.length !== dependents.length}
                  onPress={run}
                >
                  {t("records.transfer.import")}
                </Button>
              ) : (
                <Button isDisabled={nextDisabled} isPending={busy} onPress={next}>
                  {t("records.transfer.next")}
                </Button>
              )}
            </div>
          </div>
        </footer>
      </div>
      <ConfirmDialog
        isOpen={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("records.transfer.discardTitle")}
        message={t("records.transfer.discardMessage")}
        confirmLabel={t("records.transfer.discard")}
        cancelLabel={t("records.transfer.keepEditing")}
        tone="danger"
        onConfirm={() => {
          setConfirmOpen(false);
          onCancel();
        }}
      />
    </div>
  );
}
