"use client";

import type { MailSignature } from "@crm/core";
import { type FormatOptions, formatDate, formatDateTime, formatNumber } from "@crm/core/format";
import { ChevronDown, ChevronUp, Pencil, User } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { leaveOpenForms } from "@/components/records/form/use-unsaved-changes";
import { timeZoneLabel } from "@/components/ui/time-zone-select";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { useFormat } from "@/lib/format-context";
import { SignaturesEditor } from "@/modules/email-settings/signatures-editor";
import { LANGUAGE_NAMES, LocaleEditor } from "./locale-editor";
import type { PersonalSettings, PersonalSettingsActions, PersonalSettingsUser } from "./port";
import { ProfileEditor } from "./profile-editor";
import { addressRows, personRows } from "./profile-rows";

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="px-6 py-4" aria-label={title}>
      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

type Row = { label: string; value: string };

function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="grid grid-cols-[200px_1fr] gap-x-6 gap-y-4 text-sm">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-right text-muted-foreground">{row.label}</dt>
          <dd className="min-h-5 break-words" data-profile-row={row.label}>
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function SettingsPersonalScreen({
  user,
  settings,
  signatures,
  organizationFormat,
  actions,
  roleHref,
  organizationHref,
  preferredTeam,
}: {
  user: PersonalSettingsUser;
  settings: PersonalSettings;
  signatures: readonly MailSignature[];
  /** The organization's own formats, shown as the default of each choice. */
  organizationFormat: FormatOptions;
  actions: PersonalSettingsActions;
  /** Given when the viewer may open the page behind the name. */
  roleHref?: string;
  organizationHref?: string;
  /** The preferred deal team, while the organization uses them and the person may. */
  preferredTeam?: ReactNode;
}) {
  const copy = useSettingsLabel();
  const t = useUiTranslations();
  const language = useUiLanguage();
  const format = useFormat();
  const [editing, setEditing] = useState<"profile" | "locale" | null>(null);
  const [hidden, setHidden] = useState(false);
  const { profile, audit } = settings;

  const profileValue = ({ field, name }: (typeof personRows)[number]): Row => ({
    label: t(name),
    value: field === "birthDate" ? formatDate(profile.birthDate || null, format) : profile[field],
  });
  const people = personRows.map(profileValue);
  // The account rows sit after the names, as on the reference page.
  people.splice(
    2,
    0,
    { label: t("settings.labels.email"), value: user.email },
    { label: t("settings.labels.role"), value: user.role ?? "" },
    { label: t("settings.labels.profile"), value: user.profile ? copy(user.profile) : "" },
  );
  const country = settings.format.countryLocale;
  const locale: { key: string; label: string; value: string }[] = [
    {
      key: "language",
      label: t("settings.language"),
      value: LANGUAGE_NAMES[language ?? "en"],
    },
    {
      key: "countryLocale",
      label: t("settings.countryLocale"),
      value: country
        ? (new Intl.DisplayNames(language ?? "en", { type: "region" }).of(country) ?? country)
        : t("settings.personal.noCountry"),
    },
    {
      key: "dateFormat",
      label: t("settings.dateFormat"),
      value: (format.datePattern ?? "MM/dd/yyyy").toUpperCase(),
    },
    {
      key: "timeFormat",
      label: t("settings.timeFormat"),
      value: t(format.clock === 24 ? "settings.labels.hours24" : "settings.labels.hours12"),
    },
    { key: "timeZone", label: t("settings.timeZone"), value: timeZoneLabel(format.timeZone) },
    {
      key: "distanceUnit",
      label: t("settings.distanceUnit"),
      value: t("settings.personal.distanceUnavailable"),
    },
    {
      key: "numberFormat",
      label: t("settings.numberFormat"),
      value: formatNumber(123456.789, format),
    },
  ];
  const place = (label: string | undefined, href: string | undefined) =>
    href && label ? (
      <Link href={href} className="hover:text-primary hover:underline">
        {label}
      </Link>
    ) : (
      label
    );

  return (
    <div className="rounded-lg border border-border bg-surface shadow-xs" data-settings-personal>
      <div role="tablist" className="flex gap-8 border-b border-border px-6">
        <button
          type="button"
          role="tab"
          aria-selected="true"
          className="border-b-2 border-primary py-3 text-sm font-semibold"
        >
          {t("shell.personal-settings")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected="false"
          disabled
          title={t("settings.personal.accessibilityUnavailable")}
          className="py-3 text-sm text-muted-foreground"
        >
          {copy("Accessibility")}
        </button>
      </div>
      <div className="flex items-center gap-5 px-6 py-5">
        <div
          aria-hidden
          className="flex size-20 shrink-0 items-center justify-center rounded-full border border-border bg-surface-muted text-text-muted"
        >
          <User className="size-10 text-text-muted" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="text-base font-semibold">{user.name}</span>
            {user.profile && (
              <span className="rounded-full border border-orange-300 bg-orange-50 px-2 py-0.5 text-xs text-orange-700">
                {copy(user.profile)}
              </span>
            )}
            <button
              type="button"
              aria-label={copy("Edit profile")}
              onClick={() =>
                leaveOpenForms(() => {
                  setHidden(false);
                  setEditing("profile");
                })
              }
            >
              <Pencil className="h-4 w-4" />
            </button>
          </div>
          <div className="text-sm text-muted-foreground">
            {place(user.role, roleHref)}
            {user.role && user.organization ? " · " : null}
            {place(user.organization, organizationHref)}
          </div>
          <div className="text-sm text-muted-foreground">{user.email}</div>
        </div>
      </div>
      <div className="px-6 pb-2">
        <button
          type="button"
          className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
          aria-expanded={!hidden}
          onClick={() => leaveOpenForms(() => setHidden((h) => !h))}
        >
          {copy(hidden ? "Show Details" : "Hide Details")}
          {hidden ? (
            <ChevronDown className="size-4" aria-hidden="true" />
          ) : (
            <ChevronUp className="size-4" aria-hidden="true" />
          )}
        </button>
      </div>
      {hidden ? null : (
        <>
          {editing === "profile" ? (
            <ProfileEditor
              profile={profile}
              onSave={actions.saveProfile}
              onClose={() => setEditing(null)}
            />
          ) : (
            <>
              <Section title={copy("User Information")}>
                <Rows rows={people} />
              </Section>
              <Section title={copy("Address Information")}>
                <Rows rows={addressRows.map(profileValue)} />
              </Section>
            </>
          )}
          <Section title={copy("Audit Information")}>
            <Rows
              rows={[
                { label: t("settings.labels.invitedBy"), value: audit.invitedBy ?? "" },
                {
                  label: t("settings.labels.confirmedTime"),
                  value: formatDateTime(audit.joinedAt, format),
                },
                {
                  label: t("settings.labels.lastModified"),
                  value: formatDateTime(audit.updatedAt, format),
                },
              ]}
            />
          </Section>
          <Section title={copy("Teamspace Information")}>
            <p className="text-sm">{copy("Default Teamspace")}</p>
          </Section>
          <Section title={t("security.account.title")}>
            <Link href="/account/security" className="text-sm text-primary hover:underline">
              {t("security.account.link")}
            </Link>
          </Section>
          <Section
            title={t("settings.locale")}
            action={
              <button
                type="button"
                onClick={() => leaveOpenForms(() => setEditing("locale"))}
                aria-label={t("settings.editLocale")}
              >
                <Pencil className="h-4 w-4" />
              </button>
            }
          >
            {editing === "locale" ? (
              <LocaleEditor
                organization={organizationFormat}
                personal={settings.format}
                onSaveFormat={actions.saveFormat}
                onClose={() => setEditing(null)}
              />
            ) : (
              <dl className="grid grid-cols-[200px_1fr] gap-x-6 gap-y-2 text-sm">
                {locale.map((row) => (
                  <div key={row.key} className="contents">
                    <dt className="text-right text-muted-foreground">{row.label}</dt>
                    <dd data-locale-row={row.key}>{row.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </Section>
          <Section title={t("settings.signatures.title")}>
            <SignaturesEditor signatures={signatures} actions={actions.signatures} />
          </Section>
          {preferredTeam && (
            <Section title={t("dealTeams.personal.title")}>{preferredTeam}</Section>
          )}
          <Section title={copy("Groups")}>
            <p className="text-sm text-muted-foreground">
              {settings.groups.length ? settings.groups.join(", ") : copy("No groups")}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("settings.personal.groupsHelp")}
            </p>
          </Section>
          <Section title={copy("Display Name Format & Preferences")}>
            <p className="mb-3 text-sm text-muted-foreground">
              {t("settings.personal.nameFormatUnavailable")}
            </p>
            <div className="grid grid-cols-[200px_1fr] gap-x-6 gap-y-2 text-sm">
              <label htmlFor="name-format" className="text-right text-muted-foreground">
                {copy("Name Format")}
              </label>
              <select id="name-format" disabled defaultValue="first">
                <option value="first">{copy("Salutation First Name Last Name")}</option>
              </select>
              <label htmlFor="sort-order" className="text-right text-muted-foreground">
                {copy("Sort order")}
              </label>
              <select id="sort-order" disabled defaultValue="first">
                <option value="first">{copy("First Name")}</option>
              </select>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
