"use client";

import { ValidationError } from "@crm/core/errors";
import type {
  FieldDefinition,
  FieldValue,
  ModuleMetadata,
  RecordData,
  RecordInput,
} from "@crm/core/records";
import { type ReactNode, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUsers } from "@/lib/api/client/hooks";
import {
  type ClientRecordService,
  ClientRecordServiceProvider,
  useClientRecordService,
} from "@/lib/api/client/provider";
import { useFormat } from "@/lib/format-context";
import { useDependentFields } from "@/lib/records/dependent-fields";
import { activeCurrencies } from "@/lib/records/record-format";
import { askedFields } from "@/lib/records/record-rules";
import { RecordFilesProvider } from "../files/record-files-context";
import { FieldInput } from "./field-input";
import { formPayload } from "./form-model";
import { formSaveBannerMessage, formSaveFieldErrors } from "./form-save-error";
import { validateRecordForm } from "./form-validation";
import { useValidationTexts } from "./use-validation-texts";

interface Question {
  metadata: ModuleMetadata;
  fields: readonly FieldDefinition[];
  /** The record as the write would leave it: what the options of the questions depend on. */
  known: Readonly<Record<string, FieldValue>>;
  retry: (more: RecordInput) => Promise<RecordData>;
  done: (record: RecordData) => void;
  /** Ends the write with the refusal it met. */
  cancel: () => void;
}

const isMandatory = (error: unknown): error is ValidationError =>
  error instanceof ValidationError && error.reason === "mandatory";

/**
 * Asks for the fields a layout rule requires wherever a single value of a record is changed: on
 * the record page, a board or the calendar. The write then goes out again with the answers.
 */
export function MandatoryFieldsGate({ children }: { children: ReactNode }) {
  const service = useClientRecordService();
  const [question, setQuestion] = useState<Question | null>(null);
  const asking = useMemo<ClientRecordService>(
    () => ({
      ...service,
      async update(module, id, input, ...rest) {
        try {
          return await service.update(module, id, input, ...rest);
        } catch (error) {
          if (!isMandatory(error)) throw error;
          const metadata = await service.getModule(module);
          const fields = askedFields(metadata, Object.keys(error.fieldErrors));
          if (!fields) throw error;
          const stored = metadata.fieldDependencies?.length
            ? (await service.get(module, id)).fields
            : {};
          return new Promise<RecordData>((resolve, reject) => {
            const close = () => setQuestion(null);
            setQuestion({
              metadata,
              fields,
              known: { ...stored, ...input } as Record<string, FieldValue>,
              retry: (more) => service.update(module, id, { ...input, ...more }, ...rest),
              done: (record) => {
                close();
                resolve(record);
              },
              cancel: () => {
                close();
                reject(error);
              },
            });
          });
        }
      },
    }),
    [service],
  );
  return (
    <ClientRecordServiceProvider service={asking}>
      {children}
      {question ? (
        <RecordFilesProvider module={question.metadata.apiName}>
          <MandatoryFieldsDialog question={question} />
        </RecordFilesProvider>
      ) : null}
    </ClientRecordServiceProvider>
  );
}

function MandatoryFieldsDialog({ question }: { question: Question }) {
  const t = useUiTranslations();
  const validationTexts = useValidationTexts();
  const adapter = useMetadataDisplayAdapter();
  const format = useFormat();
  const users = useUsers();
  const titleId = useId();
  const saving = useRef(false);
  const [names, setNames] = useState(() => question.fields.map((field) => field.apiName));
  const [values, setValues] = useState<Record<string, FieldValue>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const metadata = adapter.adaptModule(question.metadata);
  const dependent = useDependentFields(metadata);
  const fields = metadata.fields
    .filter((field) => names.includes(field.apiName))
    .map((field) => ({ ...field, required: true }));

  const save = async () => {
    if (saving.current) return;
    const invalid = validateRecordForm(fields, values, (field) => field.label, validationTexts);
    setErrors(invalid);
    setBanner(null);
    if (Object.keys(invalid).length) return;
    saving.current = true;
    setBusy(true);
    try {
      question.done(await question.retry(formPayload(fields, values)));
    } catch (error) {
      const byField = formSaveFieldErrors(error) ?? {};
      // An answer can meet the condition of another rule, which asks for more.
      const more = isMandatory(error) ? askedFields(question.metadata, Object.keys(byField)) : null;
      const shown = new Set([...names, ...(more ?? []).map((field) => field.apiName)]);
      setNames([...shown]);
      setErrors(byField);
      const elsewhere = Object.entries(byField).flatMap(([name, message]) =>
        shown.has(name) ? [] : [message],
      );
      setBanner(
        formSaveBannerMessage(error, t("records.form.sessionExpired")) ??
          (elsewhere.join(" ") || null),
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  return (
    <TopAlignedModal
      isOpen
      isDismissable={false}
      aria-labelledby={titleId}
      onOpenChange={(open) => {
        if (!open) question.cancel();
      }}
    >
      <form
        noValidate
        className="record-form-dialog flex max-h-dvh flex-col gap-4 overflow-y-auto px-8 py-6"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void save();
        }}
      >
        <h2 id={titleId} className="text-xl font-bold text-text-strong">
          {t("records.form.mandatoryTitle")}
        </h2>
        <p className="text-md text-text-muted">{t("records.form.mandatoryHelp")}</p>
        {banner ? (
          <p role="alert" className="text-md text-danger">
            {banner}
          </p>
        ) : null}
        <div className="flex max-w-[480px] flex-col gap-4">
          {fields.map((field) => (
            <FieldInput
              key={field.apiName}
              field={dependent.offered(activeCurrencies(field, format), {
                ...question.known,
                ...values,
              })}
              value={values[field.apiName] ?? null}
              users={users.data?.map((user) => ({
                id: user.userId,
                name: user.name,
                email: user.email,
              }))}
              errorMessage={errors[field.apiName]}
              onChange={(value) => {
                const cleared = dependent.cleared(values, { [field.apiName]: value });
                setValues((current) => ({
                  ...current,
                  [field.apiName]: value,
                  ...cleared.writes,
                }));
                setErrors(({ [field.apiName]: _cleared, ...rest }) => ({
                  ...rest,
                  ...cleared.notes,
                }));
              }}
            />
          ))}
        </div>
        <div className="flex justify-end gap-3 max-md:flex-wrap">
          <Button variant="secondary" size="record" isDisabled={busy} onPress={question.cancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" size="record" isPending={busy}>
            {t("common.actions.save")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
