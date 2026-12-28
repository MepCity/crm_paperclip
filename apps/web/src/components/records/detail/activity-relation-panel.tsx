"use client";

import { type ReactNode, useState } from "react";
import { Button as AriaButton } from "react-aria-components";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { MailAddress } from "@/components/records/masked-values";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Select, SelectItem } from "@/components/ui/select";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { english } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useRecordLabel } from "@/i18n/record-labels";

export interface ActivityRelationPerson {
  id: string;
  name: string;
  /** Module label shown in the badge next to the name, e.g. "Contact". */
  moduleLabel: string;
  accountId?: string | null;
  accountName?: string | null;
  email?: string | null;
  phone?: string | null;
  mobile?: string | null;
}

export interface ActivityRelationDeal {
  id: string;
  name: string;
  /** Ready-formatted amount / stage / closing date text. */
  summaryText: string;
}

export type ActivityRelationKind = "tasks" | "meetings" | "calls" | "appointments";

export interface ActivityRelationItem {
  id: string;
  label: string;
  path: string;
}

export interface ActivityRelationGroup {
  count: number;
  items?: ActivityRelationItem[];
}

export interface ActivityRelationPanelProps {
  persons: ActivityRelationPerson[];
  selectedPersonId: string | null;
  onSelectPerson: (personId: string) => void;
  deals: ActivityRelationDeal[];
  dealsStatus?: "loading" | "error";
  activitiesStatus?: "loading" | "error";
  /** Appointments are missing for a person who can have none and for a reader who may not see them. */
  openActivities: Partial<Record<ActivityRelationKind, ActivityRelationGroup | undefined>>;
  contactRecordPath: (contactId: string) => string;
  accountRecordPath: (accountId: string) => string;
  dealRecordPath: (dealId: string) => string;
  /** What was written to and by the person; without it that tab is closed. */
  conversations?: ReactNode;
  onCall?: (phone: string) => void;
  onNewDeal?: () => void;
  onNewActivity?: () => void;
  /** Opens an email to the person; without it the person may not send, and no button shows. */
  onSendEmail?: (person: ActivityRelationPerson) => void;
}

const ACTIVITY_ROWS: { kind: ActivityRelationKind; module: string; label: string }[] = [
  { kind: "tasks", module: "Tasks", label: english.metadata.modules.Tasks.plural },
  {
    kind: "meetings",
    module: "Events",
    label: english.metadata.modules.Meetings.plural,
  },
  { kind: "calls", module: "Calls", label: english.metadata.modules.Calls.plural },
  {
    kind: "appointments",
    module: "Appointments__s",
    label: english.metadata.modules.Appointments__s.plural,
  },
];

function SectionHeader({
  title,
  actionLabel,
  onAction,
}: {
  title: string;
  actionLabel: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex items-center justify-between">
      <h3 className="text-md font-semibold text-text-strong">{title}</h3>
      {onAction ? (
        <Button variant="ghost" size="sm" className="text-primary" onPress={onAction}>
          <Icons.plus className="size-3" aria-hidden />
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
}

function CallButton({
  phone,
  label,
  onCall,
}: {
  phone: string;
  label: string;
  onCall?: (phone: string) => void;
}) {
  return (
    <Button
      variant="icon"
      size="compact"
      aria-label={label}
      className="size-5 p-0"
      onPress={onCall ? () => onCall(phone) : undefined}
    >
      <Icons.phone className="size-3.5" aria-hidden />
    </Button>
  );
}

/**
 * Right-hand relation panel of an activity record (TD-50 – TD-70): related person picker,
 * Info / Conversations tabs, person summary, Deal Summary and Open Activities. Module
 * independent; it only renders what its props carry and never loads data.
 */
export function ActivityRelationPanel({
  persons,
  selectedPersonId,
  onSelectPerson,
  deals,
  dealsStatus,
  activitiesStatus,
  openActivities,
  contactRecordPath,
  accountRecordPath,
  dealRecordPath,
  conversations,
  onCall,
  onNewDeal,
  onNewActivity,
  onSendEmail,
}: ActivityRelationPanelProps) {
  const t = useUiTranslations();
  const recordLabel = useRecordLabel();
  const adapter = useMetadataDisplayAdapter();
  const [tab, setTab] = useState("info");
  const [expanded, setExpanded] = useState<Set<ActivityRelationKind>>(new Set());
  const person = persons.find((p) => p.id === selectedPersonId) ?? null;

  const toggle = (kind: ActivityRelationKind) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });

  return (
    <aside
      aria-label={t("recordUi.detail.relatedInformation")}
      data-activity-relation-panel
      className="flex flex-col gap-4 bg-surface px-2.5 pb-4 pt-[15px]"
    >
      <Select
        label={t("recordUi.detail.relatedPerson")}
        hideLabel
        items={persons}
        selectedKey={selectedPersonId}
        onSelectionChange={(key) => {
          if (key != null) onSelectPerson(String(key));
        }}
      >
        {(p) => (
          <SelectItem id={p.id} textValue={p.name}>
            {p.name}
          </SelectItem>
        )}
      </Select>

      <Tabs selectedKey={tab} onSelectionChange={(key) => setTab(String(key))}>
        <TabList aria-label={t("recordUi.detail.panelTabs")}>
          <Tab id="info">{t("records.chrome.info")}</Tab>
          <Tab id="conversations" laterModule={conversations ? undefined : "M10"}>
            {t("records.chrome.conversations")}
          </Tab>
        </TabList>
        <TabPanel id="conversations" className="flex flex-col gap-4">
          {conversations}
        </TabPanel>
        <TabPanel id="info" className="flex flex-col gap-4">
          {person ? (
            <>
              <section
                aria-label={t("recordUi.detail.personSummary")}
                className="flex flex-col gap-2 text-md"
              >
                <div className="flex gap-3">
                  <div
                    data-contact-portrait
                    aria-hidden
                    className="flex size-12 shrink-0 items-center justify-center rounded-md bg-bg text-avatar"
                  >
                    <Icons.recordPortrait className="size-full" />
                  </div>
                  <div className="flex min-w-0 flex-col items-start gap-1">
                    <div className="flex items-center gap-2">
                      <Link
                        href={contactRecordPath(person.id)}
                        variant="text"
                        className="font-semibold hover:underline"
                      >
                        {person.name}
                      </Link>
                      <span className="rounded bg-bg px-1.5 text-xs text-text-muted">
                        {recordLabel(person.moduleLabel)}
                      </span>
                    </div>
                    {onSendEmail ? (
                      <Button variant="primary" size="sm" onPress={() => onSendEmail(person)}>
                        {t("records.actions.sendEmail")}
                      </Button>
                    ) : null}
                  </div>
                </div>
                {person.accountId && person.accountName ? (
                  <div className="flex items-center gap-2">
                    <Icons.building className="size-3.5 text-text-muted" aria-hidden />
                    <Link
                      href={accountRecordPath(person.accountId)}
                      variant="body"
                      className="text-primary hover:underline"
                    >
                      {person.accountName}
                    </Link>
                  </div>
                ) : null}
                {person.email ? (
                  <div className="flex items-center gap-2">
                    <Icons.envelope className="size-3.5 text-text-muted" aria-hidden />
                    <MailAddress address={person.email} className="text-primary hover:underline" />
                  </div>
                ) : null}
                {person.phone ? (
                  <p className="flex items-center gap-2 text-text">
                    <Icons.phone className="size-3.5 text-text-muted" aria-hidden />
                    <span>{person.phone}</span>
                    <CallButton
                      phone={person.phone}
                      label={t("recordUi.detail.callPhone")}
                      onCall={onCall}
                    />
                  </p>
                ) : null}
                {person.mobile ? (
                  <p className="flex items-center gap-2 text-text">
                    <Icons.phone className="size-3.5 text-text-muted" aria-hidden />
                    <span>{person.mobile}</span>
                    <CallButton
                      phone={person.mobile}
                      label={t("recordUi.detail.callMobile")}
                      onCall={onCall}
                    />
                  </p>
                ) : null}
                <div className="flex justify-end">
                  <Link
                    href={contactRecordPath(person.id)}
                    variant="body"
                    className="text-primary hover:underline"
                  >
                    {t("records.chrome.moreInfo")}
                  </Link>
                </div>
              </section>

              <section aria-label={t("records.chrome.dealSummary")} className="flex flex-col gap-2">
                <SectionHeader
                  title={t("records.chrome.dealSummary")}
                  actionLabel={t("records.chrome.new")}
                  onAction={onNewDeal}
                />
                {dealsStatus === "error" ? (
                  <RelatedRecordsListError />
                ) : dealsStatus === "loading" ? (
                  <p role="status" className="text-md text-text-muted">
                    {t("records.utilities.loading")}
                  </p>
                ) : deals.length === 0 ? (
                  <p className="text-md text-text">{t("records.chrome.noDeals")}</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {deals.map((deal) => (
                      <li key={deal.id} className="flex flex-col text-md">
                        <Link
                          href={dealRecordPath(deal.id)}
                          variant="body"
                          className="text-primary hover:underline"
                        >
                          {deal.name}
                        </Link>
                        <span className="text-text-muted">{deal.summaryText}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          ) : null}

          <section
            aria-label={t("metadata.relatedLists.openActivities")}
            className="flex flex-col gap-2"
          >
            <SectionHeader
              title={t("metadata.relatedLists.openActivities")}
              actionLabel={t("records.chrome.new")}
              onAction={onNewActivity}
            />
            {activitiesStatus === "error" ? (
              <RelatedRecordsListError />
            ) : activitiesStatus === "loading" ? (
              <p role="status" className="text-md text-text-muted">
                {t("records.utilities.loading")}
              </p>
            ) : null}
            <ul className="flex flex-col gap-2 empty:hidden">
              {ACTIVITY_ROWS.map(({ kind, module, label }) => {
                const group = openActivities[kind];
                if (activitiesStatus || !group) return null;
                const isOpen = expanded.has(kind);
                const items = group.items ?? [];
                return (
                  <li key={kind} className="flex flex-col">
                    <AriaButton
                      aria-expanded={isOpen}
                      onPress={() => toggle(kind)}
                      className="flex items-center gap-2 rounded-md border border-panel-border px-3 py-1.5 text-md text-text outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <span>{adapter.getModulePlural(module, label)}</span>
                      <span
                        data-count-badge
                        className="rounded-full bg-bg px-2 text-xs text-text-muted"
                      >
                        {group.count}
                      </span>
                      <Icons.chevronDown
                        className={`ml-auto size-4 ${isOpen ? "rotate-180" : ""}`}
                        aria-hidden
                      />
                    </AriaButton>
                    {isOpen && items.length > 0 ? (
                      <ul className="flex flex-col gap-1 pb-2 pl-3">
                        {items.map((item) => (
                          <li key={item.id}>
                            <Link
                              href={item.path}
                              variant="body"
                              className="text-md text-primary hover:underline"
                            >
                              {item.label}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        </TabPanel>
      </Tabs>
    </aside>
  );
}
