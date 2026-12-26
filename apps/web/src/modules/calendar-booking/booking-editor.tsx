"use client";

import {
  type BookingConfig,
  type BookingFieldOption,
  bookingModules,
} from "@crm/core/calendar-booking/model";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { publicFieldLabel } from "@/lib/public-language";
import { saveCalendarBooking } from "./booking-actions";
import { BookingFieldInput } from "./booking-field-input";
import { bookingErrorKey, bookingText, fieldClass, panelClass } from "./booking-ui";
import { PresetNumber, SchedulingSettings } from "./scheduling-settings";

const places = [
  ["In-office", "settings.calendarBooking.office"],
  ["Client location", "settings.calendarBooking.client"],
  ["Online", "settings.calendarBooking.online"],
] as const;
const parents = [
  ["Contacts", "shell.contacts"],
  ["Leads", "shell.leads"],
  ["Accounts", "shell.accounts"],
  ["Vendors", "shell.vendors"],
] as const;
const labels = {
  name: "settings.calendarBooking.bookerName",
  email: "settings.calendarBooking.email",
  phone: "settings.calendarBooking.phone",
  location: "settings.calendarBooking.location",
} as const;

export function BookingEditor({
  orgSlug,
  id,
  initial,
  people,
  services,
  fields,
}: {
  orgSlug: string;
  id?: string;
  initial: BookingConfig;
  people: { id: string; name: string }[];
  services: { id: string; name: string; hosts: string[] }[];
  fields: BookingFieldOption[];
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const fieldLabel = (field: BookingFieldOption) =>
    publicFieldLabel(language, { fieldApiName: field.apiName }, field.label);
  const router = useRouter();
  const [config, setConfig] = useState(initial);
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const texts = bookingText[config.kind];
  const appointment = config.kind === "appointment";
  const meeting = config.kind === "meeting";
  const hostIds = appointment
    ? (services.find(({ id }) => id === config.serviceId)?.hosts ?? [])
    : config.hosts;
  const available = fields.filter(
    ({ apiName }) => !config.fields.some((item) => item.apiName === apiName),
  );
  const listPath = `/crm/${orgSlug}/settings/booking?kind=${config.kind}`;
  function set<K extends keyof BookingConfig>(key: K, value: BookingConfig[K]) {
    setConfig((current) => ({ ...current, [key]: value }));
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await saveCalendarBooking(orgSlug, { action: "save", id, config });
      if (result.error) setError(t(bookingErrorKey(result.error)));
      else router.push(listPath);
    } catch {
      setError(t("common.error"));
    } finally {
      setBusy(false);
    }
  }
  const fixedRows = [
    {
      key: "name",
      title: meeting ? "settings.calendarBooking.subject" : labels.name,
      required: true,
    },
    {
      key: "email",
      title: meeting ? "settings.calendarBooking.participants" : labels.email,
      required: true,
    },
    ...(!meeting ? [{ key: "phone", title: labels.phone, required: !appointment } as const] : []),
    ...(meeting && config.place === "Client location"
      ? [{ key: "location", title: labels.location, required: true } as const]
      : []),
  ] as const;
  function fieldTable(collect: boolean) {
    return (
      <>
        <Table>
          <TableHeader>
            <tr>
              <TableHead>{t(texts.fields)}</TableHead>
              {collect && <TableHead>{t("settings.calendarBooking.publicLabel")}</TableHead>}
              <TableHead>
                {t(
                  collect
                    ? "settings.calendarBooking.defaultValue"
                    : "settings.calendarBooking.fixedValue",
                )}
              </TableHead>
              <TableHead>
                <span className="sr-only">{t("common.actions.delete")}</span>
              </TableHead>
            </tr>
          </TableHeader>
          <TableBody
            emptyMessage={t("settings.calendarBooking.empty")}
            columnCount={collect ? 4 : 3}
          >
            {collect &&
              fixedRows.map(({ key, title, required }) => (
                <TableRow key={key}>
                  <TableCell>
                    {t(title)}
                    {required ? " *" : ""}
                  </TableCell>
                  <TableCell>
                    <input
                      aria-label={`${t(title)} ${t("settings.calendarBooking.publicLabel")}`}
                      className={fieldClass}
                      value={config.labels[key]}
                      placeholder={t(labels[key])}
                      maxLength={120}
                      onChange={(event) =>
                        set("labels", { ...config.labels, [key]: event.target.value })
                      }
                    />
                  </TableCell>
                  <TableCell>{null}</TableCell>
                  <TableCell>{null}</TableCell>
                </TableRow>
              ))}
            {config.fields
              .filter((field) => field.collect === collect)
              .map((field) => {
                const definition = fields.find(({ apiName }) => apiName === field.apiName);
                const name = definition ? fieldLabel(definition) : field.apiName;
                return (
                  <TableRow key={field.apiName}>
                    <TableCell>{name}</TableCell>
                    {collect && (
                      <TableCell>
                        <input
                          className={fieldClass}
                          value={field.label}
                          maxLength={120}
                          placeholder={name}
                          aria-label={`${name} ${t("settings.calendarBooking.publicLabel")}`}
                          onChange={(event) =>
                            set(
                              "fields",
                              config.fields.map((item) =>
                                item.apiName === field.apiName
                                  ? { ...item, label: event.target.value }
                                  : item,
                              ),
                            )
                          }
                        />
                      </TableCell>
                    )}
                    <TableCell>
                      {definition && (
                        <BookingFieldInput
                          module={bookingModules[config.kind]}
                          field={{
                            ...definition,
                            label: `${name} ${t(collect ? "settings.calendarBooking.defaultValue" : "settings.calendarBooking.fixedValue")}`,
                          }}
                          value={field.value}
                          required={!collect}
                          onChange={(value) =>
                            set(
                              "fields",
                              config.fields.map((item) =>
                                item.apiName === field.apiName ? { ...item, value } : item,
                              ),
                            )
                          }
                        />
                      )}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        aria-label={t("settings.calendarBooking.remove", { name })}
                        onPress={() =>
                          set(
                            "fields",
                            config.fields.filter((item) => item.apiName !== field.apiName),
                          )
                        }
                      >
                        <Icons.close aria-hidden className="size-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
          </TableBody>
        </Table>
        <MenuTrigger>
          <Button variant="secondary" isDisabled={!available.length}>
            {t(texts.add)}
          </Button>
          <Menu>
            {available.map((field) => (
              <MenuItem
                key={field.apiName}
                onAction={() =>
                  set("fields", [
                    ...config.fields,
                    { apiName: field.apiName, label: "", collect, value: "" },
                  ])
                }
              >
                {fieldLabel(field)}
              </MenuItem>
            ))}
          </Menu>
        </MenuTrigger>
      </>
    );
  }
  return (
    <form onSubmit={save} className="mx-auto max-w-5xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t(id ? texts.edit : texts.create)}</h1>
        <div className="flex gap-2">
          <Button variant="secondary" onPress={() => setDiscard(true)}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" variant="primary" isPending={busy}>
            {t("common.actions.save")}
          </Button>
        </div>
      </header>
      {error && (
        <p className="text-danger" role="alert">
          {error}
        </p>
      )}
      <section className={`${panelClass} space-y-4`}>
        <h2 className="text-lg font-semibold">{t("settings.calendarBooking.information")}</h2>
        <label className="block">
          {t("settings.calendarBooking.name")}
          <input
            className={fieldClass}
            required
            maxLength={120}
            value={config.name}
            onChange={(event) => set("name", event.target.value)}
          />
        </label>
        <label className="block">
          {t("settings.calendarBooking.description")}
          <textarea
            className={fieldClass}
            rows={3}
            maxLength={2000}
            value={config.description}
            onChange={(event) => set("description", event.target.value)}
          />
        </label>
        {appointment ? (
          <label className="block">
            {t("settings.calendarBooking.service")}
            <select
              className={fieldClass}
              required
              value={config.serviceId ?? ""}
              onChange={(event) => set("serviceId", event.target.value || null)}
            >
              <option value="">{t("settings.calendarBooking.choose")}</option>
              {services.map(({ id, name }) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <PresetNumber
            label={t("settings.calendarBooking.duration")}
            value={config.duration}
            max={1440}
            choices={[15, 20, 30, 60].map((value) => ({
              value,
              label: t("settings.calendarBooking.countMinutes", { count: value }),
            }))}
            customDefault={45}
            onChange={(value) => set("duration", value ?? 30)}
          />
        )}
        {meeting && (
          <label className="block">
            {t("settings.calendarBooking.place")}
            <select
              className={fieldClass}
              required
              value={config.place}
              onChange={(event) => set("place", event.target.value as BookingConfig["place"])}
            >
              {places.map(([value, key]) => (
                <option key={value} value={value}>
                  {t(key)}
                </option>
              ))}
            </select>
          </label>
        )}
      </section>
      <section className={`${panelClass} space-y-4`}>
        <h2 className="text-lg font-semibold">{t(texts.scheduling)}</h2>
        {fieldTable(true)}
        <h3 className="font-semibold">{t("settings.calendarBooking.fixedFields")}</h3>
        {fieldTable(false)}
        {appointment && (
          <>
            <label className="block">
              {t("settings.calendarBooking.track")}
              <select
                className={fieldClass}
                value={config.parentModule}
                onChange={(event) =>
                  set("parentModule", event.target.value as BookingConfig["parentModule"])
                }
              >
                {parents.map(([value, key]) => (
                  <option key={value} value={value}>
                    {t(key)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex gap-2">
              <input
                type="checkbox"
                checked={config.createContact}
                onChange={(event) => set("createContact", event.target.checked)}
              />
              {t("settings.calendarBooking.createContact")}
            </label>
          </>
        )}
      </section>
      {config.team && (
        <fieldset className={`${panelClass} space-y-2`}>
          <legend className="px-2 text-lg font-semibold">
            {t("settings.calendarBooking.hosts")}
          </legend>
          {(appointment
            ? hostIds.map((id) => ({ id, name: people.find((person) => person.id === id)?.name }))
            : people
          ).map((person) => (
            <label className="flex gap-2" key={person.id}>
              <input
                type="checkbox"
                checked={hostIds.includes(person.id)}
                disabled={appointment}
                onChange={(event) =>
                  set(
                    "hosts",
                    event.target.checked
                      ? [...hostIds, person.id]
                      : hostIds.filter((id) => id !== person.id),
                  )
                }
              />
              {person.name ?? t("settings.calendarBooking.missingHost")}
            </label>
          ))}
          {!appointment && hostIds.some((id) => !people.some((person) => person.id === id)) && (
            <Button
              variant="secondary"
              onPress={() =>
                set(
                  "hosts",
                  hostIds.filter((id) => people.some((person) => person.id === id)),
                )
              }
            >
              {t("settings.calendarBooking.remove", {
                name: t("settings.calendarBooking.missingHost"),
              })}
            </Button>
          )}
        </fieldset>
      )}
      <SchedulingSettings config={config} set={set} />
      {discard && (
        <ConfirmDialog
          isOpen
          title={t("settings.calendarBooking.discard")}
          message={t("settings.calendarBooking.discardMessage")}
          confirmLabel={t("common.actions.cancel")}
          cancelLabel={t("settings.calendarBooking.back")}
          onOpenChange={setDiscard}
          onConfirm={() => router.push(listPath)}
        />
      )}
    </form>
  );
}
