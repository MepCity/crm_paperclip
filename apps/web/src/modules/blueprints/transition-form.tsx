"use client";

import { ValidationError } from "@crm/core/errors";
import { formatDate } from "@crm/core/format";
import type { FieldDefinition, FieldValue, ModuleApiName } from "@crm/core/records";
import { useId, useRef, useState } from "react";
import { FieldInput } from "@/components/records/form/field-input";
import { normalizeFormValue } from "@/components/records/form/form-model";
import { validateRecordForm } from "@/components/records/form/form-validation";
import { useValidationTexts } from "@/components/records/form/use-validation-texts";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModule, useRecord, useUserNames, useUsers } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { useDependentFields } from "@/lib/records/dependent-fields";
import { activeCurrencies } from "@/lib/records/record-format";
import { errorText } from "@/modules/approvals/error-text";
import { controlClass } from "@/modules/automation-rules/controls";
import { acceptedValue } from "@/modules/client-code/values";
import { WidgetFrame } from "@/modules/client-code/widget-frame";
import { startKiosk } from "@/modules/kiosks/run-api";
import { useKiosk } from "@/modules/kiosks/run-dialog";
import {
  type BlueprintStatus,
  type FormItem,
  type OfferedTransition,
  sendTransition,
  type TransitionBody,
  uploadTransitionFile,
} from "./run-api";
import { useStateName } from "./state-name";

type FieldItem = Extract<FormItem, { kind: "field" }>;

/** What every request about a transition names, so that a moved record is noticed. */
export const transitionHead = (status: BlueprintStatus, transition: OfferedTransition) => ({
  blueprintId: status.blueprintId,
  version: status.version,
  from: status.state.value,
  transitionId: transition.id,
});

/** The form a transition asks for, in the order of its items. */
export function TransitionForm({
  orgSlug,
  module,
  recordId,
  status,
  transition,
  onClose,
  onDone,
}: {
  orgSlug: string;
  module: string;
  recordId: string;
  status: BlueprintStatus;
  transition: OfferedTransition;
  onClose: () => void;
  onDone: (next: BlueprintStatus | null, draft: boolean) => void;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const stateName = useStateName();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const texts = useValidationTexts();
  const titleId = useId();
  const metadata = useModule(module as ModuleApiName).data;
  const users = useUsers().data ?? [];
  const ownerNames = useUserNames();
  const record = useRecord(module as ModuleApiName, recordId).data;
  const items = transition.form.filter((item): item is FieldItem => item.kind === "field");
  const [values, setValues] = useState<Record<string, FieldValue>>(() =>
    Object.fromEntries(items.flatMap(({ field, value }) => (field ? [[field, value]] : []))),
  );
  const [note, setNote] = useState(transition.draft?.note ?? "");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set(transition.draft?.ticked));
  const [files, setFiles] = useState<readonly File[]>([]);
  /** Files already on the record: a second try must not put them there again. */
  const uploaded = useRef(new Map<File, string>());
  /** Kiosks finished while this form was open; the server looks again. */
  const [finished, setFinished] = useState<ReadonlySet<string>>(new Set());
  const goingThrough = useRef("");
  const kiosk = useKiosk({
    orgSlug,
    onClosed: (done) => {
      if (!done) return;
      setFinished(new Set(finished).add(goingThrough.current));
      setErrors({});
    },
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<"take" | "draft" | null>(null);

  const dependent = useDependentFields(metadata && display.adaptModule(metadata));
  /** The form does not have to show the parent of a field. */
  const known = { ...record?.fields, ...values };
  const byName = new Map(
    (metadata ? display.adaptModule(metadata).fields : []).map((field) => [field.apiName, field]),
  );
  const definitionOf = (item: FieldItem): FieldDefinition | undefined => {
    const field = item.field ? byName.get(item.field) : undefined;
    return field && { ...field, required: item.required, readOnly: false };
  };
  const clear = (place: string) => setErrors(({ [place]: _gone, ...rest }) => rest);

  const fillFields = (writes: Record<string, FieldValue>) => {
    const cleared = dependent.cleared(values, writes);
    setValues((current) => ({ ...current, ...writes, ...cleared.writes }));
    setErrors((current) => ({
      ...Object.fromEntries(
        Object.entries(current).filter(([name]) => !Object.hasOwn(writes, name)),
      ),
      ...cleared.notes,
    }));
  };

  /** Only what differs from the record, so an untouched value is not written again. */
  function changedValues(): Record<string, FieldValue> {
    return Object.fromEntries(
      items.flatMap((item) => {
        const field = definitionOf(item);
        if (!field || item.readOnly) return [];
        const next = normalizeFormValue(field, values[field.apiName]);
        const same = JSON.stringify(next) === JSON.stringify(normalizeFormValue(field, item.value));
        return same && !item.drafted ? [] : [[field.apiName, next]];
      }),
    );
  }

  function invalid(): boolean {
    const found: Record<string, string> = validateRecordForm(
      items.flatMap((item) => (item.readOnly ? [] : (definitionOf(item) ?? []))),
      values,
      (field) => field.label,
      texts,
    );
    for (const item of transition.form) {
      const at = `during.${item.id}`;
      const missing =
        (item.kind === "note" && item.required && !note.trim()) ||
        (item.kind === "attachment" && item.required && !files.length);
      if (item.kind === "kiosk" && item.required && !item.finished && !finished.has(item.kiosk))
        found[at] = t("serverErrors.messages.blueprintKiosk");
      if (missing) found[at] = t("serverErrors.messages.requiredField");
      if (
        item.kind === "checklist" &&
        item.required &&
        !item.options.every(({ id }) => ticked.has(id))
      )
        found[at] = t("serverErrors.messages.blueprintChecklist");
    }
    setErrors(found);
    return Object.keys(found).length > 0;
  }

  async function upload(): Promise<string[]> {
    const ids: string[] = [];
    for (const file of files) {
      const id =
        uploaded.current.get(file) ??
        (await uploadTransitionFile(orgSlug, module, recordId, file).catch(() => null));
      if (!id) throw new Error(t("blueprints.run.uploadFailed", { name: file.name }));
      uploaded.current.set(file, id);
      ids.push(id);
    }
    return ids;
  }

  async function send(draft: boolean) {
    if (busy || !metadata) return;
    setProblem(null);
    if (!draft && invalid()) return;
    setBusy(draft ? "draft" : "take");
    const body: TransitionBody = {
      ...transitionHead(status, transition),
      values: changedValues(),
      note,
      ticked: [...ticked],
    };
    let attachments: string[] = [];
    if (!draft)
      try {
        attachments = await upload();
      } catch (error) {
        setProblem(error instanceof Error ? error.message : t("blueprints.run.failed"));
        setBusy(null);
        return;
      }
    try {
      const next = await sendTransition(
        orgSlug,
        module,
        recordId,
        draft ? body : { ...body, attachments },
        { draft },
      );
      onDone(next, draft);
    } catch (error) {
      setBusy(null);
      const found =
        error instanceof ValidationError
          ? Object.fromEntries(
              Object.entries(error.fieldErrors).map(([place, reasons]) => [
                place,
                reasons.join(" "),
              ]),
            )
          : {};
      setErrors(found);
      // Places the form does not show are named above it, or nobody would learn of them.
      const shown = new Set(
        transition.form.map((item) =>
          item.kind === "field" ? (item.field ?? "") : `during.${item.id}`,
        ),
      );
      const elsewhere = Object.entries(found).filter(([place]) => !shown.has(place));
      if (!Object.keys(found).length) setProblem(errorText(error, t("blueprints.run.failed")));
      else if (elsewhere.length)
        setProblem(
          elsewhere
            .map(([place, reason]) => {
              const label = byName.get(place)?.label;
              return label ? `${label}: ${reason}` : reason;
            })
            .join(" "),
        );
    }
  }

  const error = (place: string) =>
    errors[place] ? (
      <p role="alert" className="mt-1 text-sm text-danger">
        {errors[place]}
      </p>
    ) : null;

  const widgetFields = items.flatMap((entry) => {
    const field = definitionOf(entry);
    return field && !field.masked && !entry.readOnly ? [field.apiName] : [];
  });
  const row = (item: FormItem) => {
    if (item.kind === "message")
      return (
        <p
          key={item.id}
          className="whitespace-pre-wrap rounded-md bg-surface-secondary p-3 text-text"
        >
          {item.text}
        </p>
      );
    if (item.kind === "widget")
      return metadata ? (
        <WidgetFrame
          key={item.id}
          orgSlug={orgSlug}
          widgetId={item.widget}
          place={{ kind: "blueprint", module, recordId, fields: widgetFields }}
          language={language}
          onClose={() => {
            if (!busy) onClose();
          }}
          onFormValues={(provided) => {
            if (busy) return;
            const allowed = Object.fromEntries(
              items.flatMap((entry) => {
                const field = definitionOf(entry);
                if (
                  !field ||
                  field.masked ||
                  entry.readOnly ||
                  !Object.hasOwn(provided, field.apiName)
                )
                  return [];
                const value = acceptedValue(field, provided[field.apiName]);
                return value === undefined ? [] : [[field.apiName, value]];
              }),
            );
            fillFields(allowed);
          }}
        />
      ) : null;
    if (item.kind === "field") {
      const field = definitionOf(item);
      if (!field)
        return (
          <div key={item.id} className="text-sm text-text">
            <p className="font-semibold">{t("blueprints.run.hiddenField")}</p>
            <p className="text-text-muted">{t("blueprints.run.hiddenHint")}</p>
          </div>
        );
      const name = field.apiName;
      return (
        <div key={item.id} data-form-field={name}>
          <FieldInput
            field={dependent.offered(activeCurrencies(field, format, values[name] ?? null), known)}
            value={values[name] ?? null}
            onChange={(next) => fillFields({ [name]: next })}
            users={users.map((user) => ({ id: user.userId, name: user.name, email: user.email }))}
            errorMessage={errors[name]}
            disabled={item.readOnly || busy !== null}
            lookupOwnerNames={ownerNames}
          />
          {item.readOnly && (
            <p className="mt-1 text-sm text-text-muted">{t("blueprints.run.readOnlyHint")}</p>
          )}
        </div>
      );
    }
    const place = `during.${item.id}`;
    const star = item.required ? " *" : "";
    if (item.kind === "note")
      return (
        <div key={item.id}>
          <label className="block text-sm font-semibold text-text">
            {t("blueprints.run.note")}
            {star}
            <textarea
              className={`${controlClass} mt-1 h-24 w-full py-2 font-normal`}
              maxLength={20_000}
              value={note}
              aria-invalid={Boolean(errors[place])}
              onChange={(event) => {
                setNote(event.target.value);
                clear(place);
              }}
            />
          </label>
          {error(place)}
        </div>
      );
    if (item.kind === "attachment")
      return (
        <div key={item.id} className="text-sm text-text">
          <p className="font-semibold">
            {t("blueprints.run.attachment")}
            {star}
          </p>
          {/* The browser's own control would speak the language of the browser. */}
          <label className="mt-1 inline-block cursor-pointer rounded-md border border-control-border px-3 py-2 focus-within:ring-2 focus-within:ring-focus-ring">
            {t("blueprints.run.chooseFiles")}
            <input
              type="file"
              multiple
              className="sr-only"
              aria-label={`${t("blueprints.run.attachment")}: ${t("blueprints.run.chooseFiles")}`}
              aria-invalid={Boolean(errors[place])}
              onChange={(event) => {
                setFiles([...(event.target.files ?? [])]);
                clear(place);
              }}
            />
          </label>
          {files.length > 0 && (
            <span className="ml-3">{files.map((file) => file.name).join(", ")}</span>
          )}
          {error(place)}
        </div>
      );
    if (item.kind === "kiosk")
      return (
        <div key={item.id} className="text-sm text-text">
          <p className="font-semibold">
            {item.name}
            {star}
          </p>
          <div className="mt-1 flex items-center gap-3">
            <Button
              variant="secondary"
              size="sm"
              isDisabled={busy !== null || kiosk.busy}
              aria-label={t("kiosks.openNamed", { name: item.name })}
              onPress={() => {
                goingThrough.current = item.kiosk;
                kiosk.open(item.name, (fresh) =>
                  startKiosk(orgSlug, {
                    from: { kind: "blueprint", kiosk: item.kiosk },
                    record: { module, recordId },
                    fresh,
                  }),
                );
              }}
            >
              {t("kiosks.open")}
            </Button>
            {(item.finished || finished.has(item.kiosk)) && <span>{t("kiosks.doneOnce")}</span>}
          </div>
          {error(place)}
        </div>
      );
    return (
      <fieldset key={item.id}>
        <legend className="text-sm font-semibold text-text">
          {item.title}
          {star}
        </legend>
        {item.options.map((option) => (
          <label key={option.id} className="mt-1 flex items-center gap-2 text-text">
            <input
              type="checkbox"
              checked={ticked.has(option.id)}
              onChange={(event) => {
                const next = new Set(ticked);
                if (event.target.checked) next.add(option.id);
                else next.delete(option.id);
                setTicked(next);
                clear(place);
              }}
            />
            {option.label}
          </label>
        ))}
        {error(place)}
      </fieldset>
    );
  };

  return (
    <>
      {/* Beside the form: what is sent in the kiosk must not send the transition too. */}
      {kiosk.dialog}
      <TopAlignedModal
        isOpen
        aria-labelledby={titleId}
        onOpenChange={(open) => {
          if (!open && !busy) onClose();
        }}
        panelStyle={{ width: "min(640px, 95vw)" }}
      >
        <form
          noValidate
          className="space-y-5 p-8"
          aria-busy={busy !== null}
          onSubmit={(event) => {
            event.preventDefault();
            void send(false);
          }}
        >
          <div>
            <h2 id={titleId} className="text-xl font-semibold text-text">
              {transition.name}
            </h2>
            <p className="text-sm text-text-muted">
              {t("blueprints.run.moves", {
                from: stateName({ module, field: status.field }, status.state),
                to: stateName({ module, field: status.field }, transition.to),
              })}
            </p>
            {transition.description && <p className="mt-2 text-text">{transition.description}</p>}
          </div>
          {transition.draft && (
            <p className="text-sm text-text-muted">
              {t("blueprints.run.draftFrom", {
                date: formatDate(transition.draft.savedAt, format),
              })}
            </p>
          )}
          {problem && <Alert variant="danger">{problem}</Alert>}
          {metadata ? transition.form.map(row) : <p role="status">{t("common.formLoading")}</p>}
          <div className="flex justify-end gap-3">
            <Button variant="secondary" isDisabled={busy !== null} onPress={onClose}>
              {t("common.actions.cancel")}
            </Button>
            {transition.draftsAllowed && (
              <Button
                variant="secondary"
                isDisabled={busy !== null || !metadata}
                onPress={() => void send(true)}
              >
                {t("blueprints.run.saveDraft")}
              </Button>
            )}
            <Button type="submit" isDisabled={busy !== null || !metadata}>
              {t(busy ? "blueprints.run.saving" : "blueprints.run.save")}
            </Button>
          </div>
        </form>
      </TopAlignedModal>
    </>
  );
}
