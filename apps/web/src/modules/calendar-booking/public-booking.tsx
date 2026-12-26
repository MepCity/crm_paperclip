"use client";

import type {
  BookingConfirmation,
  BookingPublicForm,
  BookingRequest,
} from "@crm/core/calendar-booking/model";
import { bookingModules } from "@crm/core/calendar-booking/model";
import { addDays, zonedDay } from "@crm/core/format";
import { type CalendarDate, parseDate } from "@internationalized/date";
import { type CSSProperties, type FormEvent, useCallback, useEffect, useState } from "react";
import {
  Calendar,
  CalendarCell,
  CalendarGrid,
  CalendarGridBody,
  CalendarGridHeader,
  CalendarHeaderCell,
  Heading,
} from "react-aria-components";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TimeZoneSelect } from "@/components/ui/time-zone-select";
import { translator } from "@/i18n/catalogs";
import type { UiLanguage } from "@/i18n/resolve-language";
import { publicFieldLabel } from "@/lib/public-language";
import { BookingFieldInput } from "./booking-field-input";
import { bookingErrorKey, fieldClass, panelClass } from "./booking-ui";

type Step = "person" | "time" | "details" | "review" | "confirmed" | "manage" | "cancelled";
type BookingResult = {
  confirmation: BookingConfirmation;
  token?: string;
  redirect?: string | null;
  host?: string;
};
type Appearance = { theme: "light" | "dark"; color?: string; background?: string };
const blank = {
  name: "",
  email: "",
  phone: "",
  location: "",
  trap: "",
  fields: {} as Record<string, string>,
};
const defaultZone = "Europe/Istanbul";

class PublicBookingError extends Error {
  constructor(
    readonly code: string,
    readonly redirect?: string | null,
  ) {
    super(code);
  }
}

async function send<T>(key: string, body: BookingRequest, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/public/calendar-booking/${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
    credentials: "omit",
    cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok) throw new PublicBookingError(data.error, data.redirect);
  return data as T;
}

export function PublicBooking({
  publicKey,
  language,
  appearance,
}: {
  publicKey: string;
  language: UiLanguage;
  appearance?: Appearance;
}) {
  const t = translator(language);
  const [form, setForm] = useState<BookingPublicForm>();
  const [renderToken, setRenderToken] = useState("");
  const [token, setToken] = useState("");
  const [host, setHost] = useState("");
  const [zone, setZone] = useState(defaultZone);
  const [today, setToday] = useState(() => zonedDay(Date.now(), defaultZone));
  const [focusDate, setFocusDate] = useState<CalendarDate>(() => parseDate(today));
  const [day, setDay] = useState<string>();
  const [start, setStart] = useState("");
  const [data, setData] = useState(blank);
  const [step, setStep] = useState<Step>("person");
  const [slots, setSlots] = useState<string[]>([]);
  const [moving, setMoving] = useState(false);
  const [result, setResult] = useState<BookingResult>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [cancelPrompt, setCancelPrompt] = useState(false);
  const [moved, setMoved] = useState(false);
  const focusHeading = useCallback((heading: HTMLHeadingElement | null) => heading?.focus(), []);
  const month = focusDate.toString().slice(0, 7);

  useEffect(() => {
    const controller = new AbortController();
    const visitorZone = Intl.DateTimeFormat().resolvedOptions().timeZone || defaultZone;
    const visitorDay = zonedDay(Date.now(), visitorZone);
    setZone(visitorZone);
    setToday(visitorDay);
    setFocusDate(parseDate(visitorDay));
    const secret = new URLSearchParams(window.location.hash.slice(1)).get("manage") ?? "";
    async function open() {
      try {
        const loaded = await send<{ form: BookingPublicForm; renderToken: string }>(
          publicKey,
          { action: "view" },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setForm(loaded.form);
        setRenderToken(loaded.renderToken);
        if (secret) {
          const managed = await send<BookingResult>(
            publicKey,
            {
              action: "manage",
              renderToken: loaded.renderToken,
              token: secret,
            },
            controller.signal,
          );
          if (controller.signal.aborted) return;
          setResult(managed);
          setToken(secret);
          setHost(managed.host ?? "");
          setStep("manage");
        } else if (!loaded.form.team) {
          setHost(loaded.form.hosts[0]?.key ?? "");
          setStep("time");
        }
      } catch (failure) {
        if (!controller.signal.aborted)
          setError(failure instanceof PublicBookingError ? failure.code : "unavailable");
      }
    }
    void open();
    return () => controller.abort();
  }, [publicKey]);

  // A management link opened in the tab that already shows this page only changes the hash.
  useEffect(() => {
    const follow = () => {
      const secret = new URLSearchParams(window.location.hash.slice(1)).get("manage");
      if (!secret) return;
      if (secret === token) setStep("manage");
      else window.location.reload();
    };
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [token]);

  useEffect(() => {
    if (step !== "time" || !host || !renderToken) return;
    const controller = new AbortController();
    setSlots([]);
    setLoadingSlots(true);
    send<string[]>(
      publicKey,
      { action: "slots", renderToken, host, zone, month, ...(moving ? { token } : {}) },
      controller.signal,
    )
      .then((value) => {
        if (!controller.signal.aborted) setSlots(value);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setError(failure instanceof PublicBookingError ? failure.code : "unavailable");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingSlots(false);
      });
    return () => controller.abort();
  }, [step, host, renderToken, zone, month, moving, token, publicKey]);

  const displayTime = (value: string, full = false) =>
    new Intl.DateTimeFormat(language, {
      timeZone: zone,
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
      ...(full ? { year: "numeric", month: "long", day: "numeric" } : {}),
    }).format(new Date(value));
  const person = form?.hosts.find(({ key }) => key === host)?.name ?? "";
  const days = new Set(slots.map((slot) => zonedDay(Date.parse(slot), zone)));
  const visibleSlots = day ? slots.filter((slot) => zonedDay(Date.parse(slot), zone) === day) : [];
  const label = (key: keyof typeof formLabels) => form?.labels[key] || t(formLabels[key]);

  function timeStep() {
    setDay(undefined);
    setStart("");
    setError("");
    setStep("time");
  }

  async function submit(action: "book" | "move" | "cancel") {
    setBusy(true);
    setError("");
    try {
      if (action === "cancel") {
        await send(publicKey, { action, token, renderToken });
        setCancelPrompt(false);
        setStep("cancelled");
        return;
      }
      const saved = await send<BookingResult>(
        publicKey,
        action === "book"
          ? { ...data, action, renderToken, host, start }
          : { action, renderToken, host, start, token },
      );
      setResult(saved);
      if (saved.token) setToken(saved.token);
      setMoved(action === "move");
      setStep("confirmed");
    } catch (failure) {
      if (failure instanceof PublicBookingError && failure.redirect) {
        window.location.assign(failure.redirect);
        return;
      }
      const code = failure instanceof PublicBookingError ? failure.code : "invalid";
      if (code === "slot") {
        timeStep();
      }
      if (code === "invalid" && action === "book") setStep("details");
      setError(code);
    } finally {
      setBusy(false);
    }
  }

  const goTo = (next: Step) => {
    setError("");
    setStep(next);
  };
  const stepTitle = {
    person: "settings.calendarBooking.chooseHost",
    time: "settings.calendarBooking.dateTime",
    details: "settings.calendarBooking.details",
    review: "settings.calendarBooking.review",
    confirmed: moved ? "settings.calendarBooking.moved" : "settings.calendarBooking.confirmed",
    manage: "settings.calendarBooking.manage",
    cancelled: "settings.calendarBooking.cancelled",
  }[step];
  const details = (event: FormEvent) => {
    event.preventDefault();
    goTo("review");
  };
  return (
    <main
      lang={language}
      className="min-h-dvh bg-surface-hover px-4 py-8 text-text sm:py-14"
      style={
        {
          colorScheme: appearance?.theme,
          ...(appearance?.theme === "dark"
            ? {
                "--color-surface": "#182230",
                "--color-surface-hover": "#121a24",
                "--color-text": "#ffffff",
                "--color-text-muted": "#d2d8df",
              }
            : {}),
          ...(appearance?.background
            ? {
                "--color-surface": appearance.background,
                "--color-surface-hover": appearance.background,
              }
            : {}),
          ...(appearance?.color ? { "--color-text": appearance.color } : {}),
        } as CSSProperties
      }
    >
      <article
        className={`mx-auto max-w-3xl space-y-5 ${panelClass}`}
        style={{ backgroundColor: appearance?.background }}
      >
        {!form ? (
          <h1 className="text-xl font-semibold" role="status">
            {t(error ? bookingErrorKey(error) : "settings.calendarBooking.loading")}
          </h1>
        ) : (
          <>
            <header>
              <h1 className="text-2xl font-semibold">{form.name}</h1>
              {form.description && <p className="mt-2 whitespace-pre-wrap">{form.description}</p>}
              {form.duration > 0 && (
                <p className="mt-2 text-sm">
                  {t("settings.calendarBooking.countMinutes", { count: form.duration })}
                </p>
              )}
            </header>
            <h2
              key={step}
              ref={focusHeading}
              tabIndex={-1}
              className="text-lg font-semibold outline-none"
            >
              {t(stepTitle)}
            </h2>
            {error && (
              <p role="alert" className="rounded border border-danger px-3 py-2 text-danger">
                {t(bookingErrorKey(error))}
              </p>
            )}
            {step === "person" && (
              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  timeStep();
                }}
              >
                <label className="block">
                  {t("settings.calendarBooking.hosts")}
                  <select
                    className={fieldClass}
                    required
                    value={host}
                    onChange={(event) => setHost(event.target.value)}
                  >
                    <option value="">{t("settings.calendarBooking.choose")}</option>
                    {form.hosts.map(({ key, name }) => (
                      <option value={key} key={key}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                {form.hosts.length === 0 && <p>{t("settings.calendarBooking.noTimes")}</p>}
                <Button type="submit" variant="primary" isDisabled={!host}>
                  {t("settings.calendarBooking.continue")}
                </Button>
              </form>
            )}
            {step === "time" && (
              <>
                {person && <p>{person}</p>}
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="booking-zone">{t("settings.calendarBooking.zone")}</label>
                  <TimeZoneSelect
                    id="booking-zone"
                    value={zone}
                    onChange={(next) => {
                      setZone(next);
                      const nextDay = zonedDay(Date.now(), next);
                      setToday(nextDay);
                      setFocusDate(parseDate(nextDay));
                      timeStep();
                    }}
                  />
                </div>
                {host ? (
                  <div className="grid items-start gap-5 sm:grid-cols-2">
                    <Calendar
                      value={day ? parseDate(day) : null}
                      focusedValue={focusDate}
                      onFocusChange={setFocusDate}
                      onChange={(value) => {
                        setDay(value.toString());
                        setStart("");
                      }}
                      minValue={parseDate(today)}
                      maxValue={parseDate(addDays(today, 367))}
                      isDateUnavailable={(date) => !days.has(date.toString())}
                      aria-label={t("settings.calendarBooking.dateTime")}
                    >
                      <header className="mb-2 flex items-center justify-between">
                        <Button
                          slot="previous"
                          variant="secondary"
                          aria-label={t("settings.calendarBooking.previousMonth")}
                        >
                          ‹
                        </Button>
                        <Heading className="text-sm font-semibold" />
                        <Button
                          slot="next"
                          variant="secondary"
                          aria-label={t("settings.calendarBooking.nextMonth")}
                        >
                          ›
                        </Button>
                      </header>
                      <CalendarGrid className="w-full text-center">
                        <CalendarGridHeader>
                          {(name) => (
                            <CalendarHeaderCell className="text-xs font-normal">
                              {name}
                            </CalendarHeaderCell>
                          )}
                        </CalendarGridHeader>
                        <CalendarGridBody>
                          {(date) => (
                            <CalendarCell
                              date={date}
                              className="m-auto grid min-h-9 place-items-center rounded data-[selected]:bg-primary data-[selected]:text-white data-[disabled]:opacity-40 data-[unavailable]:opacity-40 data-[focus-visible]:outline-2 data-[focus-visible]:outline-focus-ring"
                            />
                          )}
                        </CalendarGridBody>
                      </CalendarGrid>
                    </Calendar>
                    <fieldset className="space-y-2">
                      <legend className="mb-2 text-sm font-semibold">
                        {t("settings.calendarBooking.times")}
                      </legend>
                      {loadingSlots && <p role="status">{t("settings.calendarBooking.loading")}</p>}
                      {!loadingSlots && slots.length === 0 && !error && (
                        <p role="status">{t("settings.calendarBooking.noTimes")}</p>
                      )}
                      {visibleSlots.map((slot) => (
                        <label
                          key={slot}
                          className="flex min-h-9 items-center gap-2 rounded border border-border px-3"
                        >
                          <input
                            type="radio"
                            name="booking-time"
                            value={slot}
                            checked={start === slot}
                            onChange={() => setStart(slot)}
                          />
                          {displayTime(slot)}
                        </label>
                      ))}
                    </fieldset>
                  </div>
                ) : (
                  <p>{t("settings.calendarBooking.noTimes")}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  {moving && (
                    <Button
                      variant="secondary"
                      onPress={() => {
                        setMoving(false);
                        goTo("manage");
                      }}
                    >
                      {t("settings.calendarBooking.back")}
                    </Button>
                  )}
                  {!moving && form.team && (
                    <Button variant="secondary" onPress={() => goTo("person")}>
                      {t("settings.calendarBooking.back")}
                    </Button>
                  )}
                  <Button
                    variant="primary"
                    isDisabled={!start || loadingSlots}
                    onPress={() => goTo(moving ? "review" : "details")}
                  >
                    {t("settings.calendarBooking.continue")}
                  </Button>
                </div>
              </>
            )}
            {step === "details" && (
              <form onSubmit={details} className="space-y-3">
                {(["name", "email", "phone", "location"] as const)
                  .filter((key) =>
                    key === "phone" ? form.kind !== "meeting" : key !== "location" || form.location,
                  )
                  .map((key) => (
                    <label className="block" key={key}>
                      {label(key)}
                      <input
                        className={fieldClass}
                        type={key === "email" ? "email" : key === "phone" ? "tel" : "text"}
                        required={key !== "phone" || form.kind === "call"}
                        value={data[key]}
                        autoComplete={
                          {
                            name: "name",
                            email: "email",
                            phone: "tel",
                            location: "street-address",
                          }[key]
                        }
                        maxLength={{ name: 120, email: 254, phone: 50, location: 255 }[key]}
                        onChange={(event) => setData({ ...data, [key]: event.target.value })}
                      />
                    </label>
                  ))}
                {form.fields.map((field) => {
                  const name = publicFieldLabel(language, {
                    fieldApiName: field.apiName,
                    label: field.label,
                  });
                  return (
                    <label
                      className="block"
                      key={field.apiName}
                      htmlFor={`booking-field-${field.apiName}`}
                    >
                      {name}
                      <BookingFieldInput
                        module={bookingModules[form.kind]}
                        id={`booking-field-${field.apiName}`}
                        required={field.required}
                        field={{ ...field, label: name }}
                        value={data.fields[field.apiName] ?? ""}
                        onChange={(value) =>
                          setData({ ...data, fields: { ...data.fields, [field.apiName]: value } })
                        }
                      />
                    </label>
                  );
                })}
                <div hidden aria-hidden="true">
                  <input
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    name="website"
                    value={data.trap}
                    onChange={(event) => setData({ ...data, trap: event.target.value })}
                  />
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" onPress={timeStep}>
                    {t("settings.calendarBooking.back")}
                  </Button>
                  <Button type="submit" variant="primary">
                    {t("settings.calendarBooking.continue")}
                  </Button>
                </div>
              </form>
            )}
            {step === "review" && (
              <div className="space-y-3">
                <p>{person}</p>
                {start && <p>{displayTime(start, true)}</p>}
                {!moving && (
                  <p>
                    {data.name} · {data.email}
                    {data.phone && ` · ${data.phone}`}
                  </p>
                )}
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    isDisabled={busy}
                    onPress={() => goTo(moving ? "time" : "details")}
                  >
                    {t("settings.calendarBooking.back")}
                  </Button>
                  <Button
                    variant="primary"
                    isPending={busy}
                    onPress={() => submit(moving ? "move" : "book")}
                  >
                    {t(
                      moving
                        ? "settings.calendarBooking.confirmMove"
                        : "settings.calendarBooking.confirm",
                    )}
                  </Button>
                </div>
              </div>
            )}
            {(step === "confirmed" || step === "manage") && result && (
              <div className="space-y-3">
                <p>{result.confirmation.host}</p>
                <p>
                  {displayTime(result.confirmation.start, true)} –{" "}
                  {displayTime(result.confirmation.end)}
                </p>
                {step === "confirmed" && (
                  <>
                    {!moved && data.name && (
                      <p>
                        {data.name} · {data.email}
                        {data.phone && ` · ${data.phone}`}
                        {data.location && ` · ${data.location}`}
                      </p>
                    )}
                    <p>{t("settings.calendarBooking.keepLink")}</p>
                    <a
                      href={`/b/${publicKey}#manage=${token}`}
                      className="block break-all text-primary underline"
                      onClick={() => {
                        if (token) setStep("manage");
                      }}
                    >
                      {t("settings.calendarBooking.manage")}
                    </a>
                    {result.redirect && (
                      <a
                        className="inline-block text-primary underline"
                        href={result.redirect}
                        rel="noreferrer"
                      >
                        {t("settings.calendarBooking.continue")}
                      </a>
                    )}
                  </>
                )}
                {step === "manage" && (
                  <div className="flex flex-wrap gap-2">
                    {result.confirmation.canMove && (
                      <Button
                        variant="primary"
                        onPress={() => {
                          const currentHost =
                            host ||
                            form.hosts.find(({ name }) => name === result.confirmation.host)?.key;
                          if (currentHost) setHost(currentHost);
                          setMoving(true);
                          timeStep();
                        }}
                      >
                        {t("settings.calendarBooking.rescheduleAction")}
                      </Button>
                    )}
                    {result.confirmation.canCancel && (
                      <Button variant="secondary" onPress={() => setCancelPrompt(true)}>
                        {t("settings.calendarBooking.cancelAction")}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}
            {cancelPrompt && (
              <ConfirmDialog
                isOpen
                title={t("settings.calendarBooking.cancelPrompt")}
                confirmLabel={t("settings.calendarBooking.cancelAction")}
                cancelLabel={t("settings.calendarBooking.back")}
                busy={busy}
                errorMessage={error ? t(bookingErrorKey(error)) : null}
                tone="danger"
                onOpenChange={setCancelPrompt}
                onConfirm={() => submit("cancel")}
              />
            )}
          </>
        )}
      </article>
    </main>
  );
}

const formLabels = {
  name: "settings.calendarBooking.bookerName",
  email: "settings.calendarBooking.email",
  phone: "settings.calendarBooking.phone",
  location: "settings.calendarBooking.location",
} as const;
