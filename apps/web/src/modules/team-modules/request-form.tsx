"use client";

import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FieldInput } from "@/components/records/form/field-input";
import { defaultFormValues, normalizeFormValue } from "@/components/records/form/form-model";
import { validateRecordForm } from "@/components/records/form/form-validation";
import { useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { useValidationTexts } from "@/components/records/form/use-validation-texts";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUserNames, useUsers } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { activeCurrencies } from "@/lib/records/record-format";
import type { RequestModule } from "@/server/team-modules/requests";
import { submitRequest } from "./actions";

/** A new record of a team module, made by somebody who does not see the module. */
export function RequestForm({
  orgSlug,
  module,
  fields: stored,
  missing,
}: {
  orgSlug: string;
  module: RequestModule;
  fields: readonly FieldDefinition[];
  missing: readonly FieldDefinition[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const texts = useValidationTexts();
  const display = useMetadataDisplayAdapter();
  const users = useUsers().data ?? [];
  const ownerNames = useUserNames();
  const adapt = (field: FieldDefinition) => display.adaptField(module.module, field);
  const fields = stored.map(adapt);
  const [values, setValues] = useState<Record<string, FieldValue>>(() =>
    defaultFormValues(stored, format.timeZone),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const unsaved = useUnsavedChanges(touched);

  async function send() {
    setProblem(null);
    const found = validateRecordForm(fields, values, (field) => field.label, texts);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    const result = await submitRequest(
      orgSlug,
      module.module,
      Object.fromEntries(
        fields.map((field) => [
          field.apiName,
          normalizeFormValue(field, values[field.apiName] ?? null),
        ]),
      ),
    ).catch(() => null);
    if (result?.ok) {
      await unsaved.settle();
      router.push(`/crm/${orgSlug}/my-requests/${module.module}/${result.value}`);
      router.refresh();
      return;
    }
    setBusy(false);
    const error = result?.error.status === "error" ? result.error : null;
    const reasons = Object.entries(error?.fieldErrors ?? {});
    const shown = new Set(fields.map(({ apiName }) => apiName));
    setErrors(
      Object.fromEntries(
        reasons.filter(([name]) => shown.has(name)).map(([name, list]) => [name, list.join(" ")]),
      ),
    );
    const elsewhere = reasons.filter(([name]) => !shown.has(name)).flatMap(([, list]) => list);
    if (elsewhere.length) setProblem(elsewhere.join(" "));
    else if (!reasons.length) setProblem(error?.message || t("teamModules.requests.failed"));
  }

  return (
    <form
      noValidate
      className="m-6 space-y-5 rounded-lg border border-border bg-surface p-6 shadow-xs"
      data-request-form
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void send();
      }}
    >
      <h2 className="text-lg font-semibold text-text">
        {t("teamModules.requests.new", { module: module.singular })}
      </h2>
      {missing.length > 0 && (
        <Alert variant="warning">
          {t("teamModules.requests.unsupported", {
            fields: missing.map((field) => adapt(field).label).join(", "),
          })}
        </Alert>
      )}
      {problem && <Alert variant="danger">{problem}</Alert>}
      <div className="grid max-w-4xl gap-x-10 gap-y-4 sm:grid-cols-2">
        {fields.map((field) => {
          const name = field.apiName;
          return (
            <div key={name} data-form-field={name}>
              <FieldInput
                field={activeCurrencies(field, format, values[name] ?? null)}
                value={values[name] ?? null}
                onChange={(next) => {
                  setTouched(true);
                  setValues((all) => ({ ...all, [name]: next }));
                  setErrors(({ [name]: _gone, ...rest }) => rest);
                }}
                users={users.map((user) => ({
                  ...{ id: user.userId, name: user.name, email: user.email },
                }))}
                errorMessage={errors[name]}
                disabled={busy}
                lookupOwnerNames={ownerNames}
              />
            </div>
          );
        })}
      </div>
      <div className="flex gap-3">
        <Button type="submit" isDisabled={busy}>
          {t(busy ? "teamModules.requests.sending" : "teamModules.requests.send")}
        </Button>
        <Button
          variant="secondary"
          isDisabled={busy}
          onPress={() => router.push(`/crm/${orgSlug}/my-requests`)}
        >
          {t("common.actions.cancel")}
        </Button>
      </div>
      {unsaved.dialog}
    </form>
  );
}
