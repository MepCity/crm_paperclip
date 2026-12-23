"use client";

import type { Holiday } from "@crm/core";
import { formatDate } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DateField } from "@/components/records/form/field-input";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useSettingsLabel } from "@/i18n/settings-labels";
import type { ActionState } from "@/lib/action";
import { useFormat } from "@/lib/format-context";
import { CompanyTabs } from "./company-tabs";

type Draft = Omit<Holiday, "id"> & { id?: string };
export interface HolidayActions {
  save(holiday: Draft): Promise<ActionState>;
  remove(id: string): Promise<ActionState>;
}

export function HolidaysScreen({
  orgSlug,
  holidays,
  actions,
}: {
  orgSlug: string;
  holidays: readonly Holiday[];
  actions: HolidayActions;
}) {
  const t = useUiTranslations();
  const copy = useSettingsLabel();
  const router = useRouter();
  const format = useFormat();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<Holiday | null>(null);
  const weekday = (date: string) =>
    new Date(`${date}T12:00:00Z`).toLocaleDateString(format.language ?? format.locale, {
      weekday: "long",
      timeZone: "UTC",
    });

  return (
    <div className="rounded-lg border border-border bg-surface shadow-xs">
      <CompanyTabs orgSlug={orgSlug} active="Holidays" />
      <div className="flex max-w-3xl flex-col items-start gap-4 p-6">
        <h2 className="text-xl font-semibold text-text">{copy("Holidays")}</h2>
        <p className="text-sm text-text-muted">{t("settings.holidays.help")}</p>
        {holidays.length ? (
          <table className="w-full text-left text-md">
            <thead className="border-b border-border text-sm text-text-muted">
              <tr>
                <th className="py-2 pr-4 font-normal">{t("settings.holidays.date")}</th>
                <th className="py-2 pr-4 font-normal">{t("settings.holidays.name")}</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {holidays.map((holiday) => (
                <tr key={holiday.id} className="border-b border-border">
                  <td className="py-3 pr-4">
                    {formatDate(holiday.date, format)}{" "}
                    <span className="text-sm text-text-muted">{weekday(holiday.date)}</span>
                  </td>
                  <td className="py-3 pr-4">{holiday.name}</td>
                  <td className="py-3 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("settings.holidays.edit", { name: holiday.name })}
                      onPress={() => leaveOpenForms(() => setDraft(holiday))}
                    >
                      {t("common.actions.edit")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("settings.holidays.remove", { name: holiday.name })}
                      onPress={() => setDeleting(holiday)}
                    >
                      {t("common.actions.delete")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-md">{t("settings.holidays.none")}</p>
        )}
        {draft ? (
          <HolidayForm
            key={draft.id ?? "new"}
            initial={draft}
            onSave={actions.save}
            onClose={(saved) => {
              setDraft(null);
              if (saved) router.refresh();
            }}
          />
        ) : (
          <Button onPress={() => setDraft({ date: "", name: "" })}>
            {t("settings.holidays.add")}
          </Button>
        )}
      </div>
      {deleting ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setDeleting(null)}
          title={t("settings.holidays.remove", { name: deleting.name })}
          message={t("settings.holidays.removeMessage")}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          onConfirm={async () => {
            const result = await actions.remove(deleting.id);
            if (result.status === "error") throw new Error(result.message);
            setDeleting(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function HolidayForm({
  initial,
  onSave,
  onClose,
}: {
  initial: Draft;
  onSave: HolidayActions["save"];
  onClose: (saved: boolean) => void;
}) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState(initial);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Extract<ActionState, { status: "error" }> | null>(null);
  const set = (part: Partial<Draft>) => {
    setFailure(null);
    setDraft((current) => ({ ...current, ...part }));
  };
  const errors = failure?.fieldErrors ?? {};
  const [changed] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  return (
    <form
      aria-label={t("settings.holidays.add")}
      className="flex w-full max-w-md flex-col gap-4"
      onSubmit={async (event) => {
        event.preventDefault();
        setPending(true);
        const result = await onSave(draft).catch(() => null);
        setPending(false);
        if (result?.status === "success") {
          await unsaved.settle();
          return onClose(true);
        }
        setFailure(
          result?.status === "error"
            ? result
            : { status: "error", message: t("settings.saveError") },
        );
      }}
    >
      {unsaved.dialog}
      <DateField
        label={t("settings.holidays.date")}
        value={draft.date}
        isInvalid={Boolean(errors.date)}
        errorMessage={errors.date?.[0]}
        onModelChange={(date) => set({ date: date ?? "" })}
      />
      <TextField
        label={t("settings.holidays.name")}
        value={draft.name}
        maxLength={100}
        validationBehavior="aria"
        isInvalid={Boolean(errors.name)}
        errorMessage={errors.name?.[0]}
        onChange={(name) => set({ name })}
      />
      {failure ? (
        <p role="alert" className="text-sm text-danger">
          {failure.message}
        </p>
      ) : null}
      <div className="flex gap-3">
        <Button type="submit" isPending={pending}>
          {t("common.actions.save")}
        </Button>
        <Button
          variant="secondary"
          isDisabled={pending}
          onPress={() => leaveOpenForms(() => onClose(false))}
        >
          {t("common.actions.cancel")}
        </Button>
      </div>
    </form>
  );
}
