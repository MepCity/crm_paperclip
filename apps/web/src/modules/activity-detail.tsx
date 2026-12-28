"use client";

import type { Criteria, ModuleApiName, ModuleRecordReference, RecordData } from "@crm/core/records";
import { APPOINTMENT_PARENTS, APPOINTMENTS } from "@crm/core/records/booking";
import { isRestrictedId } from "@crm/core/records/restricted";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  type ActivityRelationDeal,
  ActivityRelationPanel,
  type ActivityRelationPerson,
} from "@/components/records/detail/activity-relation-panel";
import { formatFieldValue } from "@/components/records/field-format";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useModulePermission } from "@/lib/access/permissions";
import { useAllRecordPages, useModule, useRecord, useViews } from "@/lib/api/client/hooks";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { recordFormat } from "@/lib/records/record-format";
import { useParentActivities } from "@/lib/records/use-parent-activities";
import { openActivityCreate } from "./activity-add-new";
import { openDealCreateWithContact } from "./contacts/contacts-record-create";
import { moduleEntry } from "./directory";
import { RecordCompose, recordRecipient } from "./emails/compose/record-compose";
import { EmailsRecordCard } from "./emails/record-card";

function asRef(value: unknown): ModuleRecordReference | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const ref = value as Partial<ModuleRecordReference>;
  return ref.id && ref.module && typeof ref.name === "string"
    ? (ref as ModuleRecordReference)
    : undefined;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function tabOf(module: string): string {
  return moduleEntry(module as ModuleApiName)?.tab ?? module;
}

/**
 * Right-hand relation panel of Task / Meeting / Call details (MEP-591, rows 3 and 24):
 * the related person (Who_Id, else a person-like What_Id) with Info / Conversations,
 * Deal Summary (the person's Deals) and Open Activities (the person's open Tasks,
 * Meetings and Calls), read through the existing list endpoints.
 */
export function ActivitySidePanel({ record, orgSlug }: { record: RecordData; orgSlug: string }) {
  const t = useUiTranslations();
  const orgFormat = useFormat();
  const linked = asRef(record.fields.Who_Id) ?? asRef(record.fields.What_Id);
  // A person the viewer cannot see gets no side panel.
  const personRef = isRestrictedId(linked?.id) ? undefined : linked;
  const personQuery = useRecord(
    (personRef?.module ?? "Contacts") as ModuleApiName,
    personRef?.id ?? "",
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [emailTo, setEmailTo] = useState<string | null>(null);
  const router = useRouter();
  const person = personQuery.data;
  const readsAppointments = useModulePermission(APPOINTMENTS, "view");
  const createsDeals = useModulePermission("Deals", "create");
  const createsTasks = useModulePermission("Tasks", "create");
  const createsCalls = useModulePermission("Calls", "create");
  const canSendEmail = useModulePermission(personRef?.module, "sendEmail");
  const fields = personQuery.data?.fields ?? {};
  const account = asRef(fields.Account_Name);
  const isCall =
    "Call_Type" in record.fields ||
    "Call_Start_Time" in record.fields ||
    "Outgoing_Call_Status" in record.fields;
  const persons: ActivityRelationPerson[] = personRef
    ? [
        {
          id: personRef.id,
          name: personRef.name ?? "",
          moduleLabel:
            moduleEntry(personRef.module as ModuleApiName)?.singularLabel ?? personRef.module,
          accountId: account?.id ?? null,
          accountName: account?.name ?? null,
          email: text(fields.Email),
          phone: text(fields.Phone),
          mobile: isCall ? null : text(fields.Mobile),
        },
      ]
    : [];
  const selectedId = selected ?? persons[0]?.id ?? null;

  const isContact = personRef?.module === "Contacts";
  const readsDeals = useModulePermission("Deals", "view");
  const showDeals = isContact && readsDeals;
  const dealsModule = useModule("Deals", { enabled: showDeals });
  const dealViews = useViews("Deals", { enabled: showDeals });
  const dealViewId = dealViews.data?.find((view) => view.isDefault)?.id ?? null;
  const dealFilter = useMemo<Criteria | undefined>(
    () =>
      personRef && showDeals
        ? { field: "Contact_Name", comparator: "equal", value: personRef.id }
        : undefined,
    [showDeals, personRef],
  );
  const dealList = useAllRecordPages(
    "Deals",
    {
      viewId: dealViewId ?? "pending",
      perPage: 100,
      filters: dealFilter,
    },
    { enabled: dealViewId !== null && dealFilter !== undefined },
  );
  const deals = useMemo<ActivityRelationDeal[]>(() => {
    if (!showDeals) return [];
    const fieldsByName = new Map((dealsModule.data?.fields ?? []).map((f) => [f.apiName, f]));
    const part = (row: RecordData, apiName: string): string | null => {
      const field = fieldsByName.get(apiName);
      const value = row.fields[apiName];
      if (!field || value === undefined) return null;
      const formatted = formatFieldValue(field, value, {}, recordFormat(orgFormat, row.fields), {
        numericDates: true,
      });
      return formatted.kind === "text" || formatted.kind === "multiline" ? formatted.text : null;
    };
    return (dealList.data ?? []).map((row) => ({
      id: row.id,
      name: text(row.fields.Deal_Name) ?? row.id,
      summaryText: ["Amount", "Stage", "Closing_Date"]
        .map((apiName) => part(row, apiName))
        .filter((v): v is string => v !== null)
        .join(" · "),
    }));
  }, [dealList.data, dealsModule.data, orgFormat, showDeals]);
  const dealsError = showDeals && (dealsModule.isError || dealViews.isError || dealList.isError);
  const dealsLoading =
    showDeals && (dealsModule.isLoading || dealViews.isLoading || dealList.isLoading);

  const activities = useParentActivities(
    personRef?.module ?? "",
    personRef?.id ?? "",
    (module, id) => moduleRecordPath(orgSlug, tabOf(module), id),
  );
  const groupOf = (kind: "task" | "meeting" | "call" | "appointment") => {
    const category = activities.open.find((c) => c.kind === kind);
    if (!category) return undefined;
    return {
      count: category.count,
      items: category.rows.map((row) => ({
        id: row.id,
        label: row.subject,
        path: row.href,
      })),
    };
  };
  const go = (path: string) => router.push(path);
  const start = (activity: "Tasks" | "Calls") => {
    if (personRef && person)
      openActivityCreate(orgSlug, activity, personRef.module, person, go, window.location.pathname);
  };
  const mailModule =
    personRef?.module === "Contacts" || personRef?.module === "Leads"
      ? personRef.module
      : undefined;
  return (
    <>
      {emailTo !== null && personRef ? (
        <RecordCompose
          record={{ module: personRef.module, id: personRef.id }}
          recipient={{ address: emailTo }}
          onClose={() => setEmailTo(null)}
          onSent={() => toast({ variant: "success", title: t("modules.emails.sendSuccess") })}
        />
      ) : null}
      <ActivityRelationPanel
        onSendEmail={canSendEmail ? (person) => setEmailTo(person.email ?? "") : undefined}
        conversations={
          mailModule && person ? (
            <EmailsRecordCard
              key={person.id}
              parentModule={mailModule}
              recordId={person.id}
              recipient={recordRecipient(person.fields)}
              targetId="activity-person-emails"
            />
          ) : undefined
        }
        onCall={person && createsCalls ? () => start("Calls") : undefined}
        onNewDeal={
          person && isContact && createsDeals
            ? () => openDealCreateWithContact(orgSlug, person, go)
            : undefined
        }
        onNewActivity={person && createsTasks ? () => start("Tasks") : undefined}
        persons={persons}
        selectedPersonId={selectedId}
        onSelectPerson={setSelected}
        deals={deals}
        dealsStatus={dealsError ? "error" : dealsLoading ? "loading" : undefined}
        activitiesStatus={
          activities.isError ? "error" : activities.isLoading ? "loading" : undefined
        }
        openActivities={{
          tasks: groupOf("task"),
          meetings: groupOf("meeting"),
          calls: groupOf("call"),
          ...(readsAppointments &&
          (APPOINTMENT_PARENTS as readonly string[]).includes(personRef?.module ?? "")
            ? { appointments: groupOf("appointment") }
            : {}),
        }}
        contactRecordPath={(id) =>
          moduleRecordPath(orgSlug, tabOf(personRef?.module ?? "Contacts"), id)
        }
        accountRecordPath={(id) => moduleRecordPath(orgSlug, "Accounts", id)}
        dealRecordPath={(id) => moduleRecordPath(orgSlug, "Deals", id)}
      />
    </>
  );
}
