"use client";

import type { FormatOptions } from "@crm/core/format";
import { type ReactNode, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useRecordLabel } from "@/i18n/record-labels";
import { timelinePeriod } from "@/lib/api/wire/timelines";
import { TimelineEventTrack } from "./timeline-event-track";
import {
  TimelineHistoryFilterPanel,
  type TimelineHistoryFilterProps,
} from "./timeline-history-filter";
import type { TimelineEvent, TimelineHistoryFilterValue, TimelineTimePreset } from "./types";
import "@/components/parts.css";

export interface TimelineHistoryProps extends TimelineHistoryFilterProps {
  heading: string;
  filterButtonLabel: string;
  events: readonly TimelineEvent[];
  format: FormatOptions;
  initialFilterExpanded?: boolean;
  serverFiltered?: boolean;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onShowMore?: () => void;
  /** Shows and hides the automated actions that wait for the record. */
  upcoming?: { expanded: boolean; onToggle: () => void; panel: ReactNode };
}

const NO_FILTER: TimelineHistoryFilterValue = {
  moduleIds: [],
  userId: null,
  time: "any",
  sourceIds: [],
};

/** The same day windows as the server filter (`timelinePeriod`), in the reader's zone. */
function inTimeRange(at: string, time: TimelineTimePreset, now: Date, timeZone: string): boolean {
  if (time === "any") return true;
  const { from, to } = timelinePeriod(time, now, timeZone);
  const instant = Date.parse(at);
  return instant >= Date.parse(from) && instant < Date.parse(to);
}

/** Events without a module id (record field changes) are hidden once a Modules filter is applied. */
export function filterTimelineEvents(
  events: readonly TimelineEvent[],
  filter: TimelineHistoryFilterValue,
  timeZone: string,
  now: Date = new Date(),
): TimelineEvent[] {
  return events.filter(
    (event) =>
      (filter.moduleIds.length === 0 ||
        (event.moduleId !== undefined && filter.moduleIds.includes(event.moduleId))) &&
      (filter.userId === null || event.actorId === filter.userId) &&
      inTimeRange(event.at, filter.time, now, timeZone),
  );
}

export function TimelineHistory({
  heading,
  filterButtonLabel,
  events,
  format,
  initialFilterExpanded = false,
  upcoming,
  onApply,
  serverFiltered = false,
  loading = false,
  error = false,
  onRetry,
  hasMore = false,
  loadingMore = false,
  onShowMore,
  ...filterProps
}: TimelineHistoryProps) {
  const label = useRecordLabel();
  const t = useUiTranslations();
  const [applied, setApplied] = useState<TimelineHistoryFilterValue>(NO_FILTER);
  const visibleEvents = useMemo(
    () => (serverFiltered ? events : filterTimelineEvents(events, applied, format.timeZone)),
    [events, applied, serverFiltered, format.timeZone],
  );
  const [filterExpanded, setFilterExpanded] = useState(initialFilterExpanded);
  return (
    <div className="timeline-history" data-timeline-history>
      <div className="timeline-history-header">
        <h3 className="timeline-history-title">{label(heading)}</h3>
        <button
          type="button"
          className="timeline-history-filter-button"
          aria-label={filterButtonLabel}
          aria-expanded={filterExpanded}
          data-expanded={filterExpanded ? "true" : "false"}
          onClick={() => setFilterExpanded((open) => !open)}
        >
          <Icons.filter aria-hidden="true" className="h-4 w-4" />
        </button>
        <span className="flex-1" aria-hidden />
        {upcoming ? (
          <Button
            variant="ghost"
            size="compact"
            aria-expanded={upcoming.expanded}
            onPress={upcoming.onToggle}
          >
            {t(
              upcoming.expanded
                ? "recordTools.timeline.hideUpcoming"
                : "recordTools.timeline.showUpcoming",
            )}
          </Button>
        ) : null}
      </div>
      {upcoming?.expanded ? upcoming.panel : null}
      {filterExpanded && (
        <TimelineHistoryFilterPanel
          {...filterProps}
          initialValue={applied}
          onApply={(value) => {
            setApplied(value);
            onApply(value);
          }}
        />
      )}
      {loading ? <p role="status">{t("records.chrome.loadingHistory")}</p> : null}
      {error ? (
        <div role="alert">
          {t("records.chrome.historyError")}{" "}
          <button type="button" onClick={onRetry}>
            {t("records.chrome.retryHistory")}
          </button>
        </div>
      ) : null}
      {!loading && !error && visibleEvents.length === 0 ? (
        <p className="timeline-history-empty text-md text-text-muted px-3 py-4">
          {t("records.chrome.noLogs")}
        </p>
      ) : (
        <TimelineEventTrack events={visibleEvents} format={format} preserveOrder={serverFiltered} />
      )}
      {hasMore ? (
        <button
          type="button"
          className="timeline-event-show-more"
          disabled={loadingMore}
          onClick={onShowMore}
        >
          {loadingMore ? t("records.chrome.loadingMore") : t("records.chrome.showMore")}
        </button>
      ) : null}
    </div>
  );
}
