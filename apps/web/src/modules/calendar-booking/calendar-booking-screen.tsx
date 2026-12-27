"use client";

import type { BookingSettingsForm } from "@crm/core/calendar-booking";
import {
  type BookingKind,
  type BookingStats,
  bookingKinds,
  emptyBookingStats,
} from "@crm/core/calendar-booking/model";
import { AlertTriangle, Ellipsis } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Dialog as AriaDialog, Heading, Modal } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogOverlay } from "@/components/ui/dialog-overlay";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { useUiTranslations } from "@/i18n/client-provider";

import { saveCalendarBooking } from "./booking-actions";
import { BookingShare } from "./booking-share";
import { bookingErrorKey, bookingText } from "./booking-ui";

export interface CalendarBookingScreenProps {
  orgSlug: string;
  /** Business hours are the prerequisite of booking pages. */
  hasBusinessHours?: boolean;
  onConfigure?: () => void;
  onCancel?: () => void;
  forms?: BookingSettingsForm[];
  rights?: { team: boolean; meeting: boolean; call: boolean };
  userName?: string;
  tab?: BookingKind;
  period?: string;
  selectedForm?: string;
  stats?: BookingStats;
}

export function CalendarBookingScreen({
  orgSlug,
  hasBusinessHours = false,
  onConfigure,
  onCancel,
  forms = [],
  rights = { team: false, meeting: false, call: false },
  userName = "",
  tab = "appointment",
  period = "all",
  selectedForm = "",
  stats = emptyBookingStats,
}: CalendarBookingScreenProps) {
  const t = useUiTranslations();
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(true);

  const handleConfigure = () => {
    if (onConfigure) {
      onConfigure();
    } else {
      router.push(`/crm/${orgSlug}/settings/business-hours`);
    }
  };

  const handleCancel = () => {
    setIsOpen(false);
    onCancel?.();
  };

  const [search, setSearch] = useState("");
  const [share, setShare] = useState<BookingSettingsForm | null>(null);
  const [deleting, setDeleting] = useState<BookingSettingsForm | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const root = `/crm/${orgSlug}/settings/booking`;
  const byTab = forms.filter(({ config }) => config.kind === tab);
  const matching = byTab.filter(({ config }) =>
    `${config.name} ${config.description}`
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase()),
  );
  const personal = t("settings.calendarBooking.personal", { name: userName });
  const team = t("settings.calendarBooking.team");
  const create = t("settings.calendarBooking.create");
  const select = (kind: BookingKind, nextPeriod = period, id = "") =>
    router.push(`${root}?kind=${kind}&period=${nextPeriod}${id ? `&form=${id}` : ""}`);
  const edit = (id: string) => `${root}/editor?id=${id}`;
  const createPath = (isTeam: boolean) => `${root}/editor?kind=${tab}&team=${isTeam ? 1 : 0}`;
  async function change(action: "activate" | "deactivate" | "delete" | "duplicate", id: string) {
    setPending(true);
    setMessage("");
    try {
      const result = await saveCalendarBooking(orgSlug, { action, id });
      if (result.error) setMessage(t(bookingErrorKey(result.error)));
      else {
        setDeleting(null);
        router.refresh();
      }
    } catch {
      setMessage(t("common.error"));
    } finally {
      setPending(false);
    }
  }
  async function copy(form: BookingSettingsForm) {
    try {
      await navigator.clipboard.writeText(new URL(`/b/${form.key}`, window.location.origin).href);
      setMessage(t("settings.calendarBooking.copied"));
    } catch {
      setMessage(t("common.error"));
    }
  }
  function table(rows: BookingSettingsForm[], heading?: string) {
    return (
      <section className="space-y-2">
        {heading && (
          <h2 className="text-[length:var(--text-settings-body)] font-semibold text-text-strong">
            {heading}
          </h2>
        )}
        <Table className="rounded-(--radius-settings-card) border border-border">
          <TableHeader>
            <tr>
              <TableHead>{t("settings.calendarBooking.name")}</TableHead>
              {tab === "appointment" && (
                <TableHead>{t("settings.calendarBooking.services")}</TableHead>
              )}
              <TableHead>{t("settings.calendarBooking.description")}</TableHead>
              <TableHead>{t("settings.calendarBooking.updatedBy")}</TableHead>
              <TableHead>{t("settings.calendarBooking.status")}</TableHead>
              <TableHead>
                <span className="sr-only">{t("common.actions.edit")}</span>
              </TableHead>
            </tr>
          </TableHeader>
          <TableBody
            emptyMessage={t("settings.calendarBooking.empty")}
            columnCount={tab === "appointment" ? 6 : 5}
          >
            {rows.map((form) => (
              <TableRow key={form.id}>
                <TableCell>
                  <Link href={edit(form.id)} className="text-primary hover:underline">
                    {form.config.name}
                  </Link>
                  {form.missingHost && (
                    <p className="text-danger">{t("settings.calendarBooking.missingHost")}</p>
                  )}
                </TableCell>
                {tab === "appointment" && <TableCell>{form.serviceName}</TableCell>}
                <TableCell>{form.config.description}</TableCell>
                <TableCell>{form.updatedBy}</TableCell>
                <TableCell>
                  <Switch
                    label={`${t("settings.calendarBooking.status")} ${form.config.name}`}
                    hideLabel
                    isSelected={form.active}
                    isDisabled={pending}
                    onChange={(active) => change(active ? "activate" : "deactivate", form.id)}
                  />
                </TableCell>
                <TableCell>
                  <MenuTrigger>
                    <Button variant="ghost" aria-label={form.config.name} isDisabled={pending}>
                      <Ellipsis aria-hidden />
                    </Button>
                    <Menu>
                      <MenuItem href={edit(form.id)}>{t("common.actions.edit")}</MenuItem>
                      <MenuItem onAction={() => copy(form)}>
                        {t("settings.calendarBooking.copyLink")}
                      </MenuItem>
                      <MenuItem onAction={() => setShare(form)}>
                        {t("settings.calendarBooking.embed")}
                      </MenuItem>
                      <MenuItem
                        isDisabled={!form.active}
                        onAction={() => change("deactivate", form.id)}
                      >
                        {t("settings.calendarBooking.inactive")}
                      </MenuItem>
                      <MenuItem onAction={() => change("duplicate", form.id)}>
                        {t("settings.calendarBooking.duplicate")}
                      </MenuItem>
                      <MenuItem onAction={() => setDeleting(form)}>
                        {t("common.actions.delete")}
                      </MenuItem>
                    </Menu>
                  </MenuTrigger>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    );
  }
  const selectBoxClass =
    "crm-field-focus h-(--size-analytics-control-height) appearance-none rounded-(--radius-analytics-control) border border-control-border bg-surface pl-3 pr-7 text-sm text-text outline-none";
  return (
    <div data-testid="calendar-booking-content" className="min-h-[400px] w-full space-y-5">
      <header>
        <h1 className="text-2xl font-semibold">{t("settings.calendarBooking.title")}</h1>
        <p className="mt-1 text-sm text-text-muted">{t("settings.calendarBooking.intro")}</p>
      </header>
      <Tabs selectedKey={tab} onSelectionChange={(key) => select(key as BookingKind)}>
        <TabList aria-label={t("settings.calendarBooking.title")}>
          {bookingKinds.map((kind) => (
            <Tab key={kind} id={kind}>
              {t(`settings.calendarBooking.${kind}`)}
            </Tab>
          ))}
        </TabList>
        <TabPanel id={tab} className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="relative flex w-64 max-w-full items-center">
              <span className="sr-only">{t("common.actions.search")}</span>
              <Icons.filterSearch
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-text-muted"
              />
              <input
                className="crm-field-focus h-(--size-analytics-control-height) w-full rounded-(--radius-analytics-control) border border-control-border bg-surface pl-8 pr-3 text-sm text-text outline-none placeholder:text-text-placeholder"
                type="search"
                placeholder={t("common.actions.search")}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            {tab === "appointment"
              ? rights.team && (
                  <Button
                    variant="primary"
                    size="record"
                    className="h-(--size-analytics-control-height) rounded-(--radius-analytics-control) text-sm"
                    onPress={() => router.push(createPath(true))}
                  >
                    {create}
                  </Button>
                )
              : (rights.team || rights[tab]) && (
                  <MenuTrigger>
                    <Button
                      variant="primary"
                      size="record"
                      className="h-(--size-analytics-control-height) rounded-(--radius-analytics-control) text-sm"
                    >
                      {create}
                    </Button>
                    <Menu>
                      {rights[tab] && <MenuItem href={createPath(false)}>{personal}</MenuItem>}
                      {rights.team && <MenuItem href={createPath(true)}>{team}</MenuItem>}
                    </Menu>
                  </MenuTrigger>
                )}
          </div>
          {message && <p role="status">{message}</p>}
          {tab === "appointment" ? (
            table(matching)
          ) : (
            <>
              {table(
                matching.filter(({ config }) => !config.team),
                personal,
              )}
              {table(
                matching.filter(({ config }) => config.team),
                team,
              )}
            </>
          )}
          <section className="space-y-3 pt-2">
            <h2 className="text-lg font-semibold text-text-strong">
              {t("settings.calendarBooking.insights")}
            </h2>
            <div className="flex flex-wrap items-center gap-3">
              <label className="relative inline-flex items-center">
                <span className="sr-only">{t("settings.calendarBooking.period")}</span>
                <select
                  className={selectBoxClass}
                  value={period}
                  onChange={(event) => select(tab, event.target.value, selectedForm)}
                >
                  {(["all", "week", "month", "quarter"] as const).map((value) => (
                    <option key={value} value={value}>
                      {t(`settings.calendarBooking.${value}`)}
                    </option>
                  ))}
                </select>
                <Icons.recordFormCaret
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2.5 h-(--size-form-caret-height) w-(--size-form-caret-width) text-(--color-form-caret)"
                />
              </label>
              <label className="relative inline-flex items-center">
                <span className="sr-only">{t("settings.calendarBooking.name")}</span>
                <select
                  className={selectBoxClass}
                  value={selectedForm}
                  onChange={(event) => select(tab, period, event.target.value)}
                >
                  <option value="">{t("settings.calendarBooking.allForms")}</option>
                  {byTab.map(({ id, config }) => (
                    <option key={id} value={id}>
                      {config.name}
                    </option>
                  ))}
                </select>
                <Icons.recordFormCaret
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2.5 h-(--size-form-caret-height) w-(--size-form-caret-width) text-(--color-form-caret)"
                />
              </label>
            </div>
            <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {(
                [
                  ["settings.calendarBooking.visits", stats.visits],
                  [bookingText[tab].booked, stats.booked],
                  ["settings.calendarBooking.rescheduled", stats.rescheduled],
                  [bookingText[tab].cancelled, stats.cancelled],
                ] as const
              ).map(([label, value]) => (
                <div
                  className="rounded-(--radius-settings-card) border border-border bg-surface px-4 py-3.5"
                  key={label}
                >
                  <dt className="text-[length:var(--size-booking-tile-label-font)] text-text-muted">
                    {t(label)}
                  </dt>
                  <dd className="mt-2 text-[length:var(--size-booking-tile-value-font)] font-semibold text-text-strong">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        </TabPanel>
      </Tabs>
      {share && (
        <BookingShare
          name={share.config.name}
          path={`/b/${share.key}`}
          close={() => setShare(null)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          isOpen
          title={t("settings.calendarBooking.deletePrompt")}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          busy={pending}
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          onConfirm={() => change("delete", deleting.id)}
        />
      )}
      {!hasBusinessHours && isOpen && (
        <DialogOverlay
          isOpen={isOpen}
          onOpenChange={(open) => {
            if (!open) handleCancel();
          }}
        >
          <Modal className="w-[min(950px,95vw)] max-w-full rounded-(--radius-create-menu) bg-surface p-6 shadow-lg outline-none">
            <AriaDialog className="outline-none">
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className="size-6 shrink-0 text-danger fill-danger/10"
                  aria-hidden="true"
                />
                <div className="flex-1">
                  <Heading slot="title" className="text-xl font-bold text-text-strong">
                    {t("modules.emailSettings.bookingTitle")}
                  </Heading>
                  <p className="mt-2 text-md text-text-muted">
                    {t("modules.emailSettings.bookingDescription")}
                  </p>
                </div>
              </div>
              <div className="mt-6 flex justify-end gap-(--size-confirm-dialog-actions-gap)">
                <Button variant="primary" size="record" onPress={handleConfigure}>
                  {t("modules.emailSettings.configureHours")}
                </Button>
                <Button variant="secondary" size="record" onPress={handleCancel}>
                  {t("common.actions.cancel")}
                </Button>
              </div>
            </AriaDialog>
          </Modal>
        </DialogOverlay>
      )}
    </div>
  );
}
