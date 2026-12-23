"use client";
import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import type { UnmappedColumn } from "./create-fields-dialog";
import { ImportSummary } from "./import-summary";
import { ImportMappingStep } from "./mapping-step";
import { RecordHandlingStep } from "./record-handling-step";
import {
  type Charset,
  type CsvDelimiter,
  errorMessage,
  type FieldMapping,
  type ImportJob,
  type ImportMode,
  type ImportPreview,
  type ImportWizardProps,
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
  client,
  onCancel,
  onDone,
  historyHref,
}: ImportWizardProps) {
  const t = useUiTranslations();
  const [step, setStep] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [charset, setCharset] = useState<Charset>("UTF-8");
  // "auto" until a preview reports what it found; the user may then pick another separator.
  const [delimiter, setDelimiter] = useState<CsvDelimiter | "auto">("auto");
  const [sheet, setSheet] = useState<string>();
  const [sheetAsked, setSheetAsked] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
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
      // The sheet shown is the one that was read last: nothing has to be read again.
      if (sheetAsked && preview?.sheet === sheet) {
        setSheetAsked(false);
        setStep(1);
        return;
      }
      setBusy(true);
      setFileError(null);
      try {
        const separator = delimiter === "auto" ? undefined : delimiter;
        const result =
          sheet !== undefined
            ? await client.preview(file, charset, separator, sheet)
            : separator
              ? await client.preview(file, charset, separator)
              : await client.preview(file, charset);
        setPreview(result);
        setDelimiter(result.delimiter ?? "auto");
        setSheet(result.sheet);
        setSkipField(result.defaultMatchField);
        setMapping(result.suggestedMapping);
        setMatchField(
          (result.matchFields.find((m) => m.field !== "id") ?? result.matchFields[0])?.field ?? "",
        );
        // Which of several sheets is meant is for the person to say.
        const ask = sheet === undefined && (result.sheets?.length ?? 0) > 1;
        setSheetAsked(ask);
        if (!ask) setStep(1);
      } catch (error) {
        setFileError(errorMessage(error, t));
      } finally {
        setBusy(false);
      }
    } else if (step === 1) {
      setStep(2);
    }
  }

  async function run() {
    if (!preview) return;
    setBusy(true);
    setRunError(null);
    try {
      const result = await client.run(preview.uploadId, {
        mode,
        matchField: mode === "add" ? skipField : matchField,
        ignoreEmptyOnUpdate: mode === "add" ? false : ignoreEmpty,
        mapping,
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
    if (file) setConfirmOpen(true);
    else onCancel();
  }

  if (job) {
    return (
      <div className="flex flex-col gap-6 p-6">
        <h1 className="text-xl font-semibold text-text">
          {t("records.transfer.title", { module: moduleLabel })}
        </h1>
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
    <div className="flex min-h-full flex-col" data-module={module}>
      <div className="flex flex-1 flex-col gap-6 p-6">
        <h1 className="text-xl font-semibold text-text">
          {t("records.transfer.title", { module: moduleLabel })}
        </h1>
        <ol className="flex gap-6 text-sm" aria-label={t("records.transfer.stepsAria")}>
          {STEP_KEYS.map((key, i) => (
            <li
              key={key}
              aria-current={i === step ? "step" : undefined}
              className={i === step ? "font-semibold text-text" : "text-text-muted"}
            >
              {i + 1}. {t(key)}
            </li>
          ))}
        </ol>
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
              setSheet(undefined);
              setDelimiter("auto");
            }}
            onCharsetChange={setCharset}
            onError={setFileError}
          />
        ) : null}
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
        {runError ? (
          <p role="alert" className="text-sm text-danger">
            {runError}
          </p>
        ) : null}
      </div>
      <footer className="sticky bottom-0 flex items-center justify-between border-t border-border bg-surface px-6 py-3">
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
            <Button isDisabled={busy || !mappingValid} onPress={run}>
              {t("records.transfer.import")}
            </Button>
          ) : (
            <Button isDisabled={nextDisabled} isPending={busy} onPress={next}>
              {t("records.transfer.next")}
            </Button>
          )}
        </div>
      </footer>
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
