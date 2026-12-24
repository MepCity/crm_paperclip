"use client";

import type { Holiday, HolidayList } from "@crm/core";
import { formatDate } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DateField } from "@/components/records/form/field-input";
import { leaveOpenForms } from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { useFormat } from "@/lib/format-context";
import { DeleteDialog, EntryForm } from "./calendar-actions";
import { CompanyTabs } from "./company-tabs";

type HolidayDraft = Omit<Holiday, "id"> & { id?: string };
type ListDraft = { id?: string; name: string };
export interface HolidayActions {
  save(holiday: HolidayDraft): Promise<ActionState>;
  remove(id: string): Promise<ActionState>;
  saveList(list: ListDraft): Promise<ActionState>;
  removeList(id: string): Promise<ActionState>;
}

export function HolidaysScreen({
  orgSlug,
  lists,
  holidays,
  actions,
}: {
  orgSlug: string;
  lists: readonly HolidayList[];
  holidays: readonly Holiday[];
  actions: HolidayActions;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  /** The one form that is open: a holiday, or the name of a list. */
  const [form, setForm] = useState<{ holiday: HolidayDraft } | { list: ListDraft } | null>(null);
  const [deleting, setDeleting] = useState<{ holiday: Holiday } | { list: ListDraft } | null>(null);
  const nameOf = (list: HolidayList) => list.name ?? t("settings.holidays.defaultList");
  const open = (next: typeof form) => leaveOpenForms(() => setForm(next));
  const close = (saved: boolean) => {
    setForm(null);
    if (saved) router.refresh();
  };
  const listForm = (list: ListDraft) => (
    <EntryForm<ListDraft>
      key={list.id ?? "new"}
      label={list.id ? t("settings.holidays.edit", list) : t("settings.holidays.createList")}
      initial={list}
      onSave={actions.saveList}
      onClose={close}
    >
      {({ draft, set, error }) => (
        <TextField
          label={t("settings.holidays.listName")}
          value={draft.name}
          maxLength={100}
          validationBehavior="aria"
          isInvalid={Boolean(error("name"))}
          errorMessage={error("name")}
          onChange={(name) => set({ name })}
        />
      )}
    </EntryForm>
  );

  return (
    <div className="rounded-lg border border-border bg-surface shadow-xs">
      <CompanyTabs orgSlug={orgSlug} active="Holidays" />
      <div className="flex flex-col gap-4 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-text">{t("settings.holidays.title")}</h2>
            <p className="mt-2 text-sm text-text-muted">{t("settings.holidays.help")}</p>
          </div>
          <Button onPress={() => open({ list: { name: "" } })}>
            {t("settings.holidays.createList")}
          </Button>
        </div>
        {form && "list" in form && !form.list.id ? listForm(form.list) : null}
        {lists.length ? null : <p className="text-md">{t("settings.holidays.noLists")}</p>}
        {lists.map((list) => (
          <section
            key={list.id}
            aria-label={nameOf(list)}
            className="flex max-w-3xl flex-col items-start gap-3 rounded-lg border border-border p-4"
          >
            {form && "list" in form && form.list.id === list.id ? (
              listForm(form.list)
            ) : (
              <div className="flex w-full items-center justify-between gap-4">
                <h3 className="text-lg font-semibold text-text">{nameOf(list)}</h3>
                <RowActions
                  name={nameOf(list)}
                  onEdit={() => open({ list: { id: list.id, name: nameOf(list) } })}
                  onDelete={() => setDeleting({ list: { id: list.id, name: nameOf(list) } })}
                />
              </div>
            )}
            <HolidayTable
              holidays={holidays.filter((holiday) => holiday.listId === list.id)}
              onEdit={(holiday) => open({ holiday })}
              onDelete={(holiday) => setDeleting({ holiday })}
            />
            {form && "holiday" in form && form.holiday.listId === list.id ? (
              <EntryForm<HolidayDraft>
                key={form.holiday.id ?? "new"}
                label={t("settings.holidays.add")}
                initial={form.holiday}
                onSave={actions.save}
                onClose={close}
              >
                {({ draft, set, error }) => (
                  <>
                    <DateField
                      label={t("settings.holidays.date")}
                      value={draft.date}
                      isInvalid={Boolean(error("date"))}
                      errorMessage={error("date")}
                      onModelChange={(date) => set({ date: date ?? "" })}
                    />
                    <TextField
                      label={t("settings.holidays.name")}
                      value={draft.name}
                      maxLength={100}
                      validationBehavior="aria"
                      isInvalid={Boolean(error("name"))}
                      errorMessage={error("name")}
                      onChange={(name) => set({ name })}
                    />
                  </>
                )}
              </EntryForm>
            ) : (
              <Button
                variant="secondary"
                onPress={() => open({ holiday: { date: "", name: "", listId: list.id } })}
              >
                {t("settings.holidays.add")}
              </Button>
            )}
          </section>
        ))}
      </div>
      {deleting ? (
        <DeleteDialog
          title={t("settings.holidays.remove", {
            name: "list" in deleting ? deleting.list.name : deleting.holiday.name,
          })}
          message={t(
            "list" in deleting
              ? "settings.holidays.removeListMessage"
              : "settings.holidays.removeMessage",
          )}
          onDelete={() =>
            "list" in deleting
              ? actions.removeList(deleting.list.id ?? "")
              : actions.remove(deleting.holiday.id)
          }
          onClose={(deleted) => {
            setDeleting(null);
            if (deleted) router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function RowActions({
  name,
  onEdit,
  onDelete,
}: {
  name: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useUiTranslations();
  return (
    <div className="whitespace-nowrap">
      <Button
        variant="ghost"
        size="sm"
        aria-label={t("settings.holidays.edit", { name })}
        onPress={onEdit}
      >
        {t("common.actions.edit")}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-label={t("settings.holidays.remove", { name })}
        onPress={onDelete}
      >
        {t("common.actions.delete")}
      </Button>
    </div>
  );
}

function HolidayTable({
  holidays,
  onEdit,
  onDelete,
}: {
  holidays: readonly Holiday[];
  onEdit: (holiday: Holiday) => void;
  onDelete: (holiday: Holiday) => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  if (!holidays.length) return <p className="text-md">{t("settings.holidays.none")}</p>;
  const weekday = (date: string) =>
    new Date(`${date}T12:00:00Z`).toLocaleDateString(format.language ?? format.locale, {
      weekday: "long",
      timeZone: "UTC",
    });
  return (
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
              <RowActions
                name={holiday.name}
                onEdit={() => onEdit(holiday)}
                onDelete={() => onDelete(holiday)}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
