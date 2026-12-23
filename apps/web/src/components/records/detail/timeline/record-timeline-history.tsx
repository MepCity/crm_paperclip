"use client";

import type { FormatOptions } from "@crm/core/format";
import {
  CURRENCY_FIELD,
  type HistorySource,
  type RecordHistoryEvent,
  type RecordHistoryQuery,
  type SubformRowChange,
} from "@crm/core/records";
import { isMadeModule } from "@crm/core/records/made-modules";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { NoteContent } from "@/components/records/notes/note-content";
import { type MessageKey, type MessageValues, translator } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { createHttpRecordService } from "@/lib/api/client/http-record-service";
import { useClientRecordService, useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { decodeTimelineQuery, encodeTimelineFilters } from "@/lib/api/wire/timelines";
import { recordFormat } from "@/lib/records/record-format";
import { changeText } from "@/lib/records/value-text";
import { TimelineHistory, type TimelineHistoryProps } from "./timeline-history";
import type { TimelineEvent, TimelineHistoryFilterValue } from "./types";

const MODULE_NAMES: Record<string, string> = {
  notes: "Notes",
  attachments: "Attachments",
  tasks: "Tasks",
  calls: "Calls",
  meetings: "Events",
  emails: "Emails",
};
/** Filter choices with server events. */
const SOURCES: Partial<Record<string, HistorySource>> = {
  manual: "manual",
  api: "api",
  import: "import",
  workflow: "automation",
  blueprint: "blueprint",
};
/** Subject modules named by their singular in history titles; others keep the API name. */
const RECORD_LABEL_MODULES = new Set([
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Tasks",
  "Events",
  "Calls",
  "Campaigns",
  "Cases",
  "Solutions",
  "Products",
  "Quotes",
  "Invoices",
  "Sales_Orders",
  "Purchase_Orders",
  "Vendors",
  "Price_Books",
  "Services__s",
  "Appointments__s",
]);
type Translate = (key: MessageKey, values?: MessageValues) => string;
const englishTranslate: Translate = translator("en");

/** "Work: row 2 (Build) added, row 1 removed" */
const rowsText = (field: string, rows: readonly SubformRowChange[], t: Translate) =>
  t("recordUi.history.rowsChanged", {
    field,
    changes: rows
      .map(({ kind, number, title }) =>
        t(`recordUi.history.rows.${kind}`, { row: title ? `${number} (${title})` : `${number}` }),
      )
      .join(", "),
  });

export function historyEventToTimeline(
  event: RecordHistoryEvent,
  format: FormatOptions,
  t: Translate = englishTranslate,
): TimelineEvent {
  const module = event.subject.module;
  const label =
    RECORD_LABEL_MODULES.has(module) || isMadeModule(module)
      ? t(`metadata.modules.${module}.singular` as MessageKey)
      : module;
  const detail = (key: string) =>
    typeof event.payload?.[key] === "string" ? (event.payload[key] as string) : "";
  const name = event.subject.name ?? "";
  // A change of the currency itself names the currency of either side.
  const currency = event.changes.find((change) => change.apiName === CURRENCY_FIELD);
  const sideFormat = (side: "old" | "new") =>
    currency ? recordFormat(format, { [CURRENCY_FIELD]: String(currency[side] ?? "") }) : format;
  // The list of moves has its own table; its latest entry repeats the start, reason and note.
  const shown = event.changes.filter(({ apiName }) => apiName !== "Reschedule_History");
  const changeLines = shown.map((change) => ({
    key: change.apiName,
    text: change.rows
      ? rowsText(change.label, change.rows, t)
      : t("recordUi.history.changed", {
          field: change.label,
          old: changeText(change, "old", sideFormat("old")) ?? "—",
          new: changeText(change, "new", sideFormat("new")) ?? "—",
        }),
  }));
  const webform = detail("webform");
  const approvalTitle = () =>
    t(
      `recordUi.history.${detail("processKind") === "review" ? "review" : "approval"}.${detail("action")}` as MessageKey,
      { process: detail("process"), target: detail("target") },
    );
  const blueprintTitle = () =>
    t(`recordUi.history.blueprint.${detail("action")}` as MessageKey, {
      blueprint: detail("blueprint"),
      transition: detail("transition"),
      from: detail("fromLabel"),
      to: detail("toLabel"),
    });
  const named = (plain: MessageKey, withName: MessageKey) =>
    name ? t(withName, { label, name }) : t(plain, { label });
  const titles: Record<RecordHistoryEvent["kind"], string> = {
    record_created: webform
      ? t("recordUi.history.createdFromWebform", { label, webform })
      : t("recordUi.history.created", { label }),
    fields_updated: changeLines[0]?.text ?? t("recordUi.history.updated", { label }),
    record_deleted: t("recordUi.history.deleted", { label }),
    record_restored: t("recordUi.history.restored", { label }),
    record_locked: detail("rule")
      ? t("recordUi.history.lockedByRule", { label, rule: detail("rule") })
      : t("recordUi.history.locked", { label }),
    record_unlocked: t("recordUi.history.unlocked", { label }),
    record_converted: t("recordUi.history.converted", { label }),
    records_merged: webform
      ? t("recordUi.history.webformMerged", { webform })
      : t("recordUi.history.merged", { label }),
    related_record_added: named("recordUi.history.added", "recordUi.history.addedNamed"),
    related_record_removed: named("recordUi.history.removed", "recordUi.history.removedNamed"),
    note_added: named("recordUi.history.noteAdded", "recordUi.history.noteAddedNamed"),
    attachment_added: named(
      "recordUi.history.attachmentAdded",
      "recordUi.history.attachmentAddedNamed",
    ),
    attachment_deleted: named(
      "recordUi.history.attachmentDeleted",
      "recordUi.history.attachmentDeletedNamed",
    ),
    approval_action: event.kind === "approval_action" ? approvalTitle() : "",
    blueprint_action: event.kind === "blueprint_action" ? blueprintTitle() : "",
  };
  return {
    id: event.id,
    at: event.occurredAt,
    kind: event.kind,
    title: titles[event.kind],
    actorName: event.actor.name,
    actorId: event.actor.id,
    moduleId: Object.keys(MODULE_NAMES).find((key) => MODULE_NAMES[key] === event.subject.module),
    body:
      event.kind === "approval_action" && detail("comment") ? (
        <p>{detail("comment")}</p>
      ) : event.kind === "record_locked" && detail("reason") ? (
        <p>{detail("reason")}</p>
      ) : event.kind === "blueprint_action" && Array.isArray(event.payload?.checklist) ? (
        event.payload.checklist.map((entry) => <p key={String(entry)}>✓ {String(entry)}</p>)
      ) : event.kind === "note_added" ? (
        <NoteContent html={detail("body")} />
      ) : changeLines.length > (event.kind === "fields_updated" ? 1 : 0) ? (
        changeLines
          .slice(event.kind === "fields_updated" ? 1 : 0)
          .map((line) => <p key={line.key}>{line.text}</p>)
      ) : undefined,
  };
}

export function RecordTimelineHistory({
  module,
  recordId,
  ...props
}: Omit<TimelineHistoryProps, "events"> & { module: string; recordId: string }) {
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const http = useMemo(() => createHttpRecordService({ orgSlug }), [orgSlug]);
  const listHistory = service.listHistory ?? http.listHistory;
  const [emptySource, setEmptySource] = useState(false);
  const [query, setQuery] = useState<RecordHistoryQuery>({ perPage: 25 });
  const history = useInfiniteQuery({
    queryKey: [...apiKeys.timelines(orgSlug), module, recordId, query],
    enabled: !emptySource,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => listHistory(module, recordId, { ...query, pageToken: pageParam }),
    getNextPageParam: (page) => (page.moreRecords ? (page.nextPageToken ?? undefined) : undefined),
  });
  const server = [
    ...new Map(
      (history.data?.pages.flatMap((page) => page.events) ?? []).map((event) => [event.id, event]),
    ).values(),
  ];
  function apply(value: TimelineHistoryFilterValue) {
    const sources = value.sourceIds.flatMap((id) => SOURCES[id] ?? []);
    const filters = encodeTimelineFilters(
      {
        modules: value.moduleIds.map((id) => MODULE_NAMES[id] ?? id),
        userId: value.userId,
        time: value.time,
        sources,
      },
      new Date(),
      props.format.timeZone,
    );
    // Sources without server events yet: a selection of only those is empty.
    setEmptySource(value.sourceIds.length > 0 && sources.length === 0);
    const params = new URLSearchParams({ per_page: "25" });
    if (filters) params.set("filters", filters);
    setQuery(decodeTimelineQuery(params));
  }
  return (
    <TimelineHistory
      {...props}
      events={
        emptySource ? [] : server.map((event) => historyEventToTimeline(event, props.format, t))
      }
      serverFiltered
      onApply={apply}
      loading={!emptySource && history.isPending}
      error={!emptySource && history.isError}
      onRetry={() => void history.refetch()}
      hasMore={!emptySource && history.hasNextPage}
      loadingMore={history.isFetchingNextPage}
      onShowMore={() => void history.fetchNextPage()}
    />
  );
}
