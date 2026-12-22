"use client";

import type { FormatOptions } from "@crm/core/format";
import type {
  FieldDefinition,
  HistorySource,
  RecordHistoryEvent,
  RecordHistoryQuery,
} from "@crm/core/records";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { NoteContent } from "@/components/records/notes/note-content";
import { type MessageKey, type MessageValues, translator } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { createHttpRecordService } from "@/lib/api/client/http-record-service";
import { useClientRecordService, useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { decodeTimelineQuery, encodeTimelineFilters } from "@/lib/api/wire/timelines";
import { valueText } from "@/lib/records/value-text";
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
]);
type Translate = (key: MessageKey, values?: MessageValues) => string;
const englishTranslate: Translate = translator("en");

const NUMERIC_TYPES = ["integer", "double", "currency", "bigint"];

/** Dates and numbers are stored raw in history; they are shown like the field itself. */
function changeValue(
  change: RecordHistoryEvent["changes"][number],
  value: unknown,
  display: string | null,
  format: FormatOptions,
): string {
  const field = change as Pick<FieldDefinition, "apiName" | "dataType"> as FieldDefinition;
  const raw = value === null || value === undefined ? display : value;
  if (raw === null || raw === "") return "—";
  if (NUMERIC_TYPES.includes(change.dataType) && Number.isFinite(Number(raw)))
    return valueText(field, Number(raw), {}, format) ?? "—";
  if (["date", "datetime"].includes(change.dataType) && typeof raw === "string")
    return valueText(field, raw, {}, format) ?? "—";
  return display ?? "—";
}

export function historyEventToTimeline(
  event: RecordHistoryEvent,
  format: FormatOptions,
  t: Translate = englishTranslate,
): TimelineEvent {
  const module = event.subject.module;
  const label = RECORD_LABEL_MODULES.has(module)
    ? t(`metadata.modules.${module}.singular` as MessageKey)
    : module;
  const detail = (key: string) =>
    typeof event.payload?.[key] === "string" ? (event.payload[key] as string) : "";
  const name = event.subject.name ?? "";
  const changeLines = event.changes.map((change) => ({
    key: change.apiName,
    text: t("recordUi.history.changed", {
      field: change.label,
      old: changeValue(change, change.old, change.oldDisplay, format),
      new: changeValue(change, change.new, change.newDisplay, format),
    }),
  }));
  const webform = detail("webform");
  const named = (plain: MessageKey, withName: MessageKey) =>
    name ? t(withName, { label, name }) : t(plain, { label });
  const titles: Record<RecordHistoryEvent["kind"], string> = {
    record_created: webform
      ? t("recordUi.history.createdFromWebform", { label, webform })
      : t("recordUi.history.created", { label }),
    fields_updated: changeLines[0]?.text ?? t("recordUi.history.updated", { label }),
    record_deleted: t("recordUi.history.deleted", { label }),
    record_restored: t("recordUi.history.restored", { label }),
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
      event.kind === "note_added" ? (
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
