"use client";

import { formatDate, formatDateTime } from "@crm/core/format";
import type {
  FieldValue,
  ModuleApiName,
  ModuleRecordReference,
  RecordData,
} from "@crm/core/records";
import { activityState, storedInstant } from "@crm/core/records/activities";
import { APPOINTMENTS } from "@crm/core/records/booking";
import { useEffect, useMemo, useState } from "react";
import { english } from "@/i18n/catalogs";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModulePermission } from "@/lib/access";
import {
  useAccountChildren,
  useAllRecordPages,
  useUserNames,
  useUsers,
  useViews,
} from "@/lib/api/client/hooks";
import { useValueText } from "@/lib/api/client/value-text";
import { useFormat } from "@/lib/format-context";
import {
  ACTIVITY_MODULE,
  type ActivityVariant,
  buildParentActivityCategories,
  type ParentActivityCategory,
  parentActivityCriteria,
  parentAppointmentCriteria,
} from "./parent-activities";

const PAGE_SIZE = 100;
const EMPTY_RECORDS: readonly RecordData[] = [];

export interface ParentActivitiesResult {
  isLoading: boolean;
  isError: boolean;
  open: ParentActivityCategory[];
  closed: ParentActivityCategory[];
  openCount: number;
  closedCount: number;
}

function useActivityList(
  module: ModuleApiName,
  parentModule: string,
  parentId: string,
  children: readonly ModuleRecordReference[] | undefined,
) {
  const readable = useModulePermission(module, "view");
  const appointments = module === APPOINTMENTS;
  // Appointments are part of the card only for a customer whose reader may see them.
  const wanted =
    readable && (!appointments || parentAppointmentCriteria(parentModule, parentId) !== null);
  const views = useViews(module, { enabled: wanted });
  const viewId = useMemo(
    () => views.data?.find((view) => view.isDefault)?.id ?? views.data?.[0]?.id ?? null,
    [views.data],
  );
  const filters = useMemo(
    () =>
      !wanted
        ? null
        : appointments
          ? parentAppointmentCriteria(parentModule, parentId)
          : children === undefined
            ? null
            : parentActivityCriteria(parentModule, parentId, children),
    [parentModule, parentId, children, wanted, appointments],
  );
  const query = useMemo(
    () => ({ viewId: viewId ?? "pending", perPage: PAGE_SIZE, filters: filters ?? undefined }),
    [viewId, filters],
  );
  const enabled = viewId !== null && filters !== null;
  const list = useAllRecordPages(module, query, { enabled });
  return {
    records: enabled ? (list.data ?? EMPTY_RECORDS) : EMPTY_RECORDS,
    isLoading: (wanted && views.isLoading) || (enabled && list.isLoading),
    isError: (wanted && views.isError) || (enabled && list.isError),
  };
}

export function useParentActivities(
  parentModule: string,
  parentId: string,
  recordPath: (module: ModuleApiName, id: string) => string,
): ParentActivitiesResult {
  // An account also shows the activities of its deals.
  const deals = useAccountChildren("Deals", parentModule === "Accounts" ? parentId : null);
  const children = deals.isError ? undefined : deals.data;
  const tasks = useActivityList("Tasks", parentModule, parentId, children);
  const meetings = useActivityList("Events", parentModule, parentId, children);
  const calls = useActivityList("Calls", parentModule, parentId, children);
  const appointments = useActivityList(APPOINTMENTS, parentModule, parentId, children);
  const users = useUsers();
  const userNames = useUserNames();
  const parts = [tasks, meetings, calls, appointments];
  const isLoading = deals.isLoading || parts.some((part) => part.isLoading) || users.isLoading;
  const isError = deals.isError || parts.some((part) => part.isError);

  const display = useMetadataDisplayAdapter();
  const taskText = useValueText("Tasks", { enabled: tasks.records.length > 0 });
  const callText = useValueText("Calls", { enabled: calls.records.length > 0 });
  const appointmentText = useValueText(APPOINTMENTS, {
    enabled: appointments.records.length > 0,
  });
  const orgFormat = useFormat();
  const { timeZone } = orgFormat;
  const [now, setNow] = useState(() => new Date());
  const nextBoundary = useMemo(() => {
    let next = Number.POSITIVE_INFINITY;
    for (const record of meetings.records) {
      const end = record.fields.End_DateTime;
      const time =
        typeof end === "string" ? storedInstant(record, "End_DateTime", end, timeZone) : Number.NaN;
      if (time > now.getTime() && time < next) next = time;
    }
    return next;
  }, [meetings.records, now, timeZone]);
  useEffect(() => {
    if (!Number.isFinite(nextBoundary)) return;
    const delay = Math.min(Math.max(nextBoundary - Date.now(), 0) + 50, 2 ** 31 - 1);
    const timer = setTimeout(() => setNow(new Date()), delay);
    return () => clearTimeout(timer);
  }, [nextBoundary]);

  return useMemo(() => {
    const records = {
      task: tasks.records,
      meeting: meetings.records,
      call: calls.records,
      appointment: appointments.records,
    };
    const build = (variant: ActivityVariant) =>
      buildParentActivityCategories({
        records,
        variant,
        now,
        classify: (kind, record, now) =>
          activityState(ACTIVITY_MODULE[kind], record, now, orgFormat.timeZone),
        fieldLabel: (kind, apiName) =>
          display.getFieldLabel(ACTIVITY_MODULE[kind], {
            apiName,
            label: (english.metadata.fields as Record<string, string>)[apiName] ?? apiName,
          }),
        fieldValue: (kind, apiName, value) =>
          ({ task: taskText, meeting: null, call: callText, appointment: appointmentText })[kind]?.(
            apiName,
            value,
          ) ?? value,
        recordPath: (kind, id) => recordPath(ACTIVITY_MODULE[kind], id),
        formatDate: (iso) => formatDate(iso, orgFormat),
        formatDateTime: (iso) => formatDateTime(iso, orgFormat),
        ownerName: (owner: FieldValue | undefined) => {
          if (owner && typeof owner === "object" && "name" in owner) {
            return typeof owner.name === "string" && owner.name !== "" ? owner.name : null;
          }
          if (owner && typeof owner === "object" && "id" in owner) {
            return userNames[String(owner.id)] ?? null;
          }
          return typeof owner === "string" ? (userNames[owner] ?? owner) : null;
        },
      });
    const open = build("open");
    const closed = build("closed");
    const sum = (cats: ParentActivityCategory[]) => cats.reduce((n, c) => n + c.count, 0);
    return {
      isLoading,
      isError,
      open,
      closed,
      openCount: sum(open),
      closedCount: sum(closed),
    };
  }, [
    tasks.records,
    meetings.records,
    calls.records,
    appointments.records,
    userNames,
    isLoading,
    isError,
    recordPath,
    now,
    orgFormat,
    display,
    taskText,
    callText,
    appointmentText,
  ]);
}

const noPath = () => "#";

/** Rail badge counts for a parent record's Open / Closed Activities cards. */
export function useParentActivityBadges(parentModule: string, parentId: string) {
  const { openCount, closedCount, isLoading, isError } = useParentActivities(
    parentModule,
    parentId,
    noPath,
  );
  return useMemo(
    () =>
      isLoading || isError ? {} : { openActivities: openCount, closedActivities: closedCount },
    [openCount, closedCount, isLoading, isError],
  );
}
