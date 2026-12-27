"use client";

import {
  MAIL_FONT_SIZES,
  MAIL_FONTS,
  type MailFont,
  mailFontStyle,
} from "@crm/core/mail/mail-font";
import { foldCase } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { leaveOpenForms } from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Switch } from "@/components/ui/switch";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { TextField } from "@/components/ui/text-field";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { type OrganizationAddressActions, OrganizationAddresses } from "./organization-addresses";
import { PersonalMailbox } from "./personal-mailbox";
import {
  configurationTabs,
  type EmailConfigurationTab,
  type EmailSettingsArea,
  type EmailSettingsData,
  type PersonalMailboxSettings,
} from "./port";
import { type SignatureActions, SignaturesEditor } from "./signatures-editor";
import { UnsubscribeLinks } from "./unsubscribe-links";

const composeGrid = "grid grid-cols-1 gap-x-5 gap-y-5 sm:grid-cols-[12rem_minmax(0,1fr)]";

const configurationTabLabels = {
  "email-compose-settings": "modules.emailSettings.composeTab",
  "email-settings": "modules.emailSettings.emailTab",
  "email-sharing": "modules.emailSettings.sharingTab",
  "organization-emails": "modules.emailSettings.orgTab",
  "custom-email-fields-preference": "modules.emailSettings.customTab",
} as const;

const areas = [
  { id: "email-configuration", messageKey: "modules.emailSettings.configuration" },
  { id: "email-parser", messageKey: "modules.emailSettings.parser" },
  { id: "bcc-dropbox", messageKey: "modules.emailSettings.bcc" },
  {
    id: "email-deliverability",
    messageKey: "modules.emailSettings.deliverability",
    disabled: true,
  },
  { id: "email-intelligence", messageKey: "modules.emailSettings.intelligence", disabled: true },
  { id: "unsubscribe-link", messageKey: "modules.emailSettings.unsubscribe" },
] as const;

export function EmailSettingsScreen({
  orgSlug,
  area = "email-configuration",
  initialTab = "email-compose-settings",
  data,
  mailboxSettings,
  personalOnly,
  addressActions,
  signatureActions,
  saveFont,
}: {
  orgSlug: string;
  area?: EmailSettingsArea;
  initialTab?: EmailConfigurationTab;
  /** Given on the configuration pages; the other areas show none of it. */
  data?: EmailSettingsData;
  mailboxSettings?: PersonalMailboxSettings;
  personalOnly?: boolean;
  addressActions?: OrganizationAddressActions;
  signatureActions?: SignatureActions;
  saveFont?: (font: MailFont) => Promise<ActionState>;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [selectedArea, setSelectedArea] = useState<string>(area);
  const [selectedTab, setSelectedTab] = useState<string>(initialTab);
  useEffect(() => {
    setSelectedArea(area);
    setSelectedTab(initialTab);
  }, [area, initialTab]);

  const navigateArea = (key: string) => {
    setSelectedArea(key);
    router.push(
      `/crm/${orgSlug}/settings/${key}${key === "email-configuration" ? `/${selectedTab}` : ""}`,
    );
  };
  const navigateTab = (key: string) => {
    setSelectedTab(key);
    router.push(`/crm/${orgSlug}/settings/email-configuration/${key}`);
  };

  if (personalOnly && mailboxSettings)
    return (
      <section className="min-h-full rounded-xl border border-border bg-surface p-6">
        <PersonalMailbox orgSlug={orgSlug} settings={mailboxSettings} />
      </section>
    );

  return (
    <section
      className="min-h-full rounded-xl border border-border bg-surface"
      aria-label={t("modules.emailSettings.settings")}
    >
      <Tabs
        selectedKey={selectedArea}
        onSelectionChange={(key) => leaveOpenForms(() => navigateArea(String(key)))}
      >
        <TabList aria-label={t("modules.emailSettings.areas")} className="overflow-x-auto px-4">
          {areas.map((item) => (
            <Tab
              key={item.id}
              id={item.id}
              isDisabled={"disabled" in item && item.disabled}
              className="whitespace-nowrap py-4 text-md"
            >
              <span title={"disabled" in item ? t("settings.notAvailable") : undefined}>
                {t(item.messageKey)}
              </span>
            </Tab>
          ))}
        </TabList>
        <TabPanel id="email-configuration" className="p-6">
          <Tabs
            selectedKey={selectedTab}
            onSelectionChange={(key) => leaveOpenForms(() => navigateTab(String(key)))}
          >
            <TabList
              aria-label={t("modules.emailSettings.configuration")}
              className="mb-4 w-fit max-w-full overflow-x-auto rounded-full border p-1"
            >
              {configurationTabs.map((item) => (
                <Tab
                  key={item.id}
                  id={item.id}
                  className="whitespace-nowrap rounded-full border-transparent px-5 text-md data-selected:border-primary data-selected:bg-primary-subtle data-selected:text-primary-hover!"
                >
                  {t(configurationTabLabels[item.id])}
                </Tab>
              ))}
            </TabList>
            {configurationTabs.map((item) => (
              <TabPanel key={item.id} id={item.id}>
                {item.id === "email-settings" ? (
                  mailboxSettings && (
                    <PersonalMailbox orgSlug={orgSlug} settings={mailboxSettings} />
                  )
                ) : data ? (
                  <ConfigurationContent
                    tab={item.id}
                    data={data}
                    addressActions={addressActions}
                    signatureActions={signatureActions}
                    saveFont={saveFont}
                    orgSlug={orgSlug}
                  />
                ) : null}
              </TabPanel>
            ))}
          </Tabs>
        </TabPanel>
        <TabPanel id="email-parser" className="p-6">
          <Heading title={t("modules.emailSettings.parser")} />
          <p className="mt-4 text-md text-text-muted">
            {t("modules.emailSettings.parserUnavailable")}
          </p>
        </TabPanel>
        <TabPanel id="unsubscribe-link" className="p-6">
          <UnsubscribeLinks orgSlug={orgSlug} />
        </TabPanel>
        <TabPanel id="bcc-dropbox" className="p-6">
          <div className="mb-6 max-w-5xl rounded border border-accent-orange bg-accent-orange/5 p-4">
            {t("modules.emailSettings.verifyBcc")}
          </div>
          <Heading title={t("modules.emailSettings.bcc")} />
          <p className="mt-4 max-w-5xl">{t("modules.emailSettings.bccDescription")}</p>
          <h2 className="mt-8 font-semibold">{t("modules.emailSettings.howWorks")}</h2>
          <p className="mt-3 max-w-5xl">{t("modules.emailSettings.bccHow")}</p>
          <section className="mt-8 max-w-5xl rounded-lg border border-border bg-bg p-6">
            <div className="flex items-center justify-between gap-4">
              <h2 className="font-semibold">{t("modules.emailSettings.bccAddress")}</h2>
              <div className="flex gap-3">
                <Button variant="ghost" isDisabled>
                  {t("modules.emailSettings.regenerate")}
                </Button>
                <Button variant="ghost" isDisabled>
                  {t("modules.emailSettings.downloadCard")}
                </Button>
              </div>
            </div>
            <p className="my-6 text-text-muted">{t("modules.emailSettings.bccUnavailable")}</p>
            <div className="max-w-xl">
              <TextField label={t("modules.emailSettings.excludedDomains")} isDisabled />
            </div>
          </section>
          <h2 className="mt-8 font-semibold">{t("modules.emailSettings.searchPattern")}</h2>
          <p className="mt-3 max-w-5xl">{t("modules.emailSettings.searchDescription")}</p>
          <Button variant="ghost" isDisabled>
            {t("modules.emailSettings.editSearch")}
          </Button>
          <h2 className="mt-6 font-semibold">{t("modules.emailSettings.note")}</h2>
          <p className="mt-3 max-w-5xl">{t("modules.emailSettings.bccNote")}</p>
        </TabPanel>
      </Tabs>
    </section>
  );
}

function Heading({ title, toggle }: { title: string; toggle?: boolean }) {
  const t = useUiTranslations();
  return (
    <div className="flex flex-wrap items-center gap-4">
      <h1 className="text-xl font-semibold text-text">{title}</h1>
      {toggle !== undefined && (
        <Switch
          label={t("modules.emailSettings.custom")}
          hideLabel
          isSelected={toggle}
          isDisabled
        />
      )}
      <Button variant="icon" size="compact" isDisabled className="ml-auto">
        {t("modules.emailSettings.help")}
      </Button>
    </div>
  );
}

function ConfigurationContent({
  tab,
  data,
  addressActions,
  signatureActions,
  saveFont,
  orgSlug,
}: {
  orgSlug: string;
  tab: EmailConfigurationTab;
  data: EmailSettingsData;
  addressActions?: OrganizationAddressActions;
  signatureActions?: SignatureActions;
  saveFont?: (font: MailFont) => Promise<ActionState>;
}) {
  const t = useUiTranslations();
  if (tab === "email-sharing") return <Sharing data={data} />;
  if (tab === "organization-emails")
    return (
      <OrganizationAddresses actions={addressActions} orgSlug={orgSlug} profiles={data.profiles} />
    );
  if (tab === "custom-email-fields-preference")
    return (
      <>
        <Heading title={t("modules.emailSettings.customTitle")} toggle={false} />
        <p className="mt-2 text-sm text-text-muted">
          {t("modules.emailSettings.customUnavailable")}
        </p>
        <p className="mt-5 max-w-4xl text-md">{t("modules.emailSettings.customDescription")}</p>
        <p className="mt-5 font-semibold text-md">{t("modules.emailSettings.customAllows")}</p>
        <ul className="mt-3 list-disc space-y-4 pl-5 text-md">
          <li>{t("modules.emailSettings.customView")}</li>
          <li>{t("modules.emailSettings.customSuggest")}</li>
          <li>{t("modules.emailSettings.customReports")}</li>
          <li>{t("modules.emailSettings.customFilter")}</li>
        </ul>
        <p className="mt-6 max-w-4xl rounded-md border border-border bg-accent-yellow/10 p-4 text-md">
          {t("modules.emailSettings.customNote")}
        </p>
      </>
    );
  const account = data.accounts.join(", ") || t("modules.emailSettings.noMailAccount");
  const rows = [
    [t("modules.emailSettings.from"), account],
    [t("modules.emailSettings.replyTo"), account],
  ] as const;
  return (
    <>
      <Heading title={t("modules.emailSettings.composeTitle")} />
      <p className="mt-3 text-sm leading-(--leading-settings-body) text-(--color-settings-description)">
        {t("modules.emailSettings.composeDescription")}
      </p>
      <FontSettings font={data.font} save={saveFont} />
      <dl className={`mt-5 text-md ${composeGrid}`}>
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-text-muted sm:text-right">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <section aria-label={t("modules.emailSettings.signature")} className={`mt-6 ${composeGrid}`}>
        <span className="text-md text-text-muted sm:text-right">
          {t("modules.emailSettings.signature")}
        </span>
        {signatureActions ? (
          <SignaturesEditor signatures={data.signatures} actions={signatureActions} />
        ) : null}
      </section>
    </>
  );
}

function FontSettings({
  font,
  save,
}: {
  font: MailFont;
  save?: (font: MailFont) => Promise<ActionState>;
}) {
  const t = useUiTranslations();
  const [chosen, setChosen] = useState(font);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  async function change(next: MailFont) {
    const before = chosen;
    setChosen(next);
    setPending(true);
    setFailed(false);
    const result = await save?.(next).catch(() => null);
    setPending(false);
    if (result?.status === "success") return;
    setChosen(before);
    setFailed(true);
  }
  const row = `items-center ${composeGrid}`;
  return (
    <div className="mt-8 space-y-5 text-md">
      <label className={row}>
        <span className="text-text-muted sm:text-right">
          {t("modules.emailSettings.fontFamily")}
        </span>
        <select
          className="w-(--size-settings-mail-family) max-w-full rounded-md border border-control-border bg-surface px-3 py-2"
          disabled={pending || !save}
          value={chosen.family}
          onChange={(event) =>
            void change({ ...chosen, family: event.target.value as MailFont["family"] })
          }
        >
          {MAIL_FONTS.map((family) => (
            <option key={family}>{family}</option>
          ))}
        </select>
      </label>
      <label className={row}>
        <span className="text-text-muted sm:text-right">{t("modules.emailSettings.fontSize")}</span>
        <select
          className="w-(--size-settings-mail-size) max-w-full rounded-md border border-control-border bg-surface px-3 py-2"
          disabled={pending || !save}
          value={chosen.size}
          onChange={(event) =>
            void change({ ...chosen, size: Number(event.target.value) as MailFont["size"] })
          }
        >
          {MAIL_FONT_SIZES.map((size) => (
            <option key={size}>{size}</option>
          ))}
        </select>
      </label>
      <div className={row}>
        <figure className="h-(--size-settings-mail-preview-height) w-(--size-settings-mail-preview-width) max-w-full overflow-auto rounded-lg border border-border p-4 sm:col-start-2">
          <figcaption className="mb-2 text-sm text-text-muted">
            {t("modules.emailSettings.preview")}
          </figcaption>
          <p data-paper style={mailFontStyle(chosen)}>
            {t("modules.emailSettings.previewText")}
          </p>
        </figure>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-danger">
          {t("settings.saveError")}
        </p>
      )}
    </div>
  );
}

function Sharing({ data }: { data: EmailSettingsData }) {
  const t = useUiTranslations();
  const [query, setQuery] = useState("");
  const users = data.users.filter((user) =>
    foldCase(`${user.name} ${accessName(user.profile, t)}`).includes(foldCase(query.trim())),
  );
  return (
    <>
      <Heading title={t("modules.emailSettings.sharingTitle")} />
      <p className="mt-3 text-md">{t("modules.emailSettings.sharingDescription")}</p>
      <p className="mt-2 text-sm text-text-muted">
        {t("modules.emailSettings.sharingUnavailable")}
      </p>
      <div className="mt-6 mb-4 w-96 max-w-full">
        <TextField
          label={t("modules.emailSettings.searchUsers")}
          hideLabel
          placeholder={t("modules.emailSettings.searchUsers")}
          type="search"
          value={query}
          onChange={setQuery}
        />
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-left text-md">
          <thead className="border-b border-border">
            <tr>
              <th className="p-3 font-semibold">{t("modules.emailSettings.users")}</th>
              <th className="p-3 font-semibold">{t("modules.emailSettings.configurationType")}</th>
            </tr>
          </thead>
          <tbody>
            {users.length === 0 ? (
              <tr>
                <td colSpan={2} className="p-8 text-center text-text-muted">
                  {t("modules.emailSettings.noUsers")}
                </td>
              </tr>
            ) : (
              users.map((user) => (
                <tr key={user.id} className="border-b border-border last:border-0">
                  <td className="p-3">
                    <div className="flex items-center gap-3">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-avatar">
                        <Icons.userRound className="size-5" aria-hidden />
                      </span>
                      <div>
                        {user.name}
                        <p className="mt-1 text-sm text-text-muted">
                          {[user.role, user.profile].filter(Boolean).map((name) => (
                            <span
                              key={name}
                              className="mr-2 rounded border border-border px-2 py-0.5"
                            >
                              {accessName(name, t)}
                            </span>
                          ))}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="p-3">{t("modules.emailSettings.notConfigured")}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
