"use client";

import { addDays, zonedDay } from "@crm/core/format";
import { isClosed } from "@crm/core/masking/model";
import type { Criteria, FieldDefinition } from "@crm/core/records";
import { canSummarizeBy } from "@crm/core/records/summary-groups";
import { foldCase } from "@crm/core/text";
import { lazy, type ReactNode, Suspense, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import type { ListOverviewProps } from "@/components/records/list/module-list-screen";
import { summaryChart } from "@/components/records/presentations/summary-chart";
import { useSavedSettings } from "@/components/records/presentations/use-saved-settings";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useUiTranslations } from "@/i18n/client-provider";
import { useRecordCount, useRecordSummary, useUserNames, useViews } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import "@/components/parts.css";

// Every page reads the list settings of a module; the drawing comes with the opened strip only.
const ComponentView = lazy(async () => ({
  default: (await import("@/modules/analytics/component-view")).ComponentView,
}));

const MODULE = "Quotes";
const MAX_DAYS = 365;
const OPEN_QUOTE: readonly Criteria[] = ["Closed Won", "Closed Lost"].map((value) => ({
  field: "Quote_Stage",
  comparator: "not_equal",
  value,
}));
const EARLIEST = "1970-01-01";

/** Each number: the field it depends on and the days it looks at. */
const COUNTS = {
  stalled: {
    field: "Modified_Time",
    criteria: (today: string, days: number): Criteria => ({
      groupOperator: "and",
      group: [
        ...OPEN_QUOTE,
        {
          field: "Modified_Time",
          comparator: "between",
          value: [EARLIEST, addDays(today, -days)],
        },
      ],
    }),
  },
  closing: {
    field: "Valid_Till",
    criteria: (today: string, days: number): Criteria => ({
      groupOperator: "and",
      group: [
        ...OPEN_QUOTE,
        { field: "Valid_Till", comparator: "between", value: [today, addDays(today, days)] },
      ],
    }),
  },
  modified: {
    field: "Modified_Time",
    criteria: (today: string, days: number): Criteria => ({
      field: "Modified_Time",
      comparator: "between",
      value: [addDays(today, -days), today],
    }),
  },
} as const;
type CountId = keyof typeof COUNTS;

interface Settings {
  stalled: number;
  closing: number;
  modified: number;
  groupBy: string;
}

/** Four figures about all quotes, folded above the tabs; nothing is read until it is opened. */
export function QuotesOverview({ fields, allView }: ListOverviewProps) {
  const t = useUiTranslations();
  const [open, setOpen] = useState(false);
  const views = useViews(MODULE);
  const viewId = views.data?.find((view) => view.systemDefined && view.name === allView)?.id ?? "";
  const [settings, change] = useSavedSettings<Settings>("quotes.overview", {
    stalled: 5,
    closing: 5,
    modified: 5,
    groupBy: "Quote_Stage",
  });
  const shown = fields.filter((field) => field.views.view && !isClosed(field));
  const count = (id: CountId) => (
    <CountCard
      id={id}
      viewId={viewId}
      days={settings[id]}
      readable={shown.some(({ apiName }) => apiName === COUNTS[id].field)}
      onDays={(days) => change({ [id]: days })}
    />
  );
  const toggle = (
    <Button
      variant="ghost"
      size="compact"
      aria-expanded={open}
      className="h-(--size-quotes-overview-height) gap-2 rounded-none px-3 text-sm font-semibold text-text"
      onPress={() => setOpen(!open)}
    >
      {open ? (
        <Icons.filterChevronDown
          aria-hidden="true"
          className="h-(--size-list-filter-chevron-height) w-(--size-list-filter-chevron-width) shrink-0 text-text-muted"
        />
      ) : (
        <Icons.filterChevronRight
          aria-hidden="true"
          className="h-(--size-list-filter-chevron-width) w-(--size-list-filter-chevron-height) shrink-0 text-text-muted"
        />
      )}
      <span>{t("commerce.quotesOverview.title")}</span>
      {open ? null : (
        <span className="font-normal text-primary hover:underline">
          {t("commerce.quotesOverview.show")}
        </span>
      )}
    </Button>
  );
  return (
    <div className="quotes-overview">
      {toggle}
      {open ? (
        <>
          <div
            aria-hidden
            className="quotes-overview-backdrop"
            onMouseDown={() => setOpen(false)}
          />
          <section
            aria-label={t("commerce.quotesOverview.title")}
            className="quotes-overview-panel"
            onKeyDown={(event) => {
              if (event.key === "Escape") setOpen(false);
            }}
          >
            <div className="flex items-center justify-between py-1 pr-2">
              {toggle}
              <Button
                variant="ghost"
                size="listIcon"
                aria-label={t("common.actions.close")}
                autoFocus
                onPress={() => setOpen(false)}
              >
                <Icons.close aria-hidden className="size-4" />
              </Button>
            </div>
            <div className="quotes-overview-cards">
              {count("stalled")}
              {count("closing")}
              <GroupCard
                viewId={viewId}
                fields={shown.filter(canSummarizeBy)}
                groupBy={settings.groupBy}
                onGroupBy={(groupBy) => change({ groupBy })}
              />
              {count("modified")}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}

function Card({
  title,
  onRefresh,
  settings,
  children,
}: {
  title: string;
  onRefresh: () => void;
  settings: (close: () => void) => ReactNode;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={title} className="quotes-overview-card">
      <div className="flex items-center gap-1">
        <h3 className="min-w-0 flex-1 font-semibold">{title}</h3>
        <Button
          variant="ghost"
          size="listIcon"
          className="quotes-overview-refresh"
          aria-label={t("commerce.quotesOverview.refresh", { name: title })}
          onPress={onRefresh}
        >
          <Icons.refresh aria-hidden className="size-4" />
        </Button>
        <PopoverTrigger isOpen={open} onOpenChange={setOpen}>
          <Button
            variant="ghost"
            size="listIcon"
            aria-label={t("commerce.quotesOverview.settings", { name: title })}
          >
            <Icons.ellipsis aria-hidden className="size-4 rotate-90" />
          </Button>
          <Popover title={title} hideTitle placement="bottom end">
            {settings(() => setOpen(false))}
          </Popover>
        </PopoverTrigger>
      </div>
      {children}
    </section>
  );
}

function CountCard({
  id,
  viewId,
  days,
  readable,
  onDays,
}: {
  id: CountId;
  viewId: string;
  days: number;
  /** Without the field there is nothing to count by. */
  readable: boolean;
  onDays: (days: number) => void;
}) {
  const t = useUiTranslations();
  const { timeZone } = useFormat();
  const count = useRecordCount(
    MODULE,
    { viewId, filters: COUNTS[id].criteria(zonedDay(Date.now(), timeZone), days) },
    { enabled: readable && viewId !== "" },
  );
  return (
    <Card
      title={t(`commerce.quotesOverview.${id}.title`)}
      onRefresh={() => void count.refetch()}
      settings={(close) => (
        <DaysForm
          label={t(`commerce.quotesOverview.${id}.ask`)}
          days={days}
          onClose={close}
          onDays={onDays}
        />
      )}
    >
      {count.isError ? (
        <Failed />
      ) : !readable || count.data === 0 ? (
        <NoData />
      ) : count.data ? (
        <>
          <p>
            <span className="text-3xl font-semibold">{count.data}</span>{" "}
            {t("commerce.quotesOverview.unit", { count: count.data })}
          </p>
          <p className="text-sm text-text-muted">
            {t(`commerce.quotesOverview.${id}.note`, { days })}
          </p>
        </>
      ) : null}
    </Card>
  );
}

const NoData = () => (
  <p className="m-auto text-sm text-text-empty">
    {useUiTranslations()("commerce.quotesOverview.none")}
  </p>
);
const Failed = () => (
  <p role="alert" className="text-sm text-danger">
    {useUiTranslations()("commerce.quotesOverview.failed")}
  </p>
);

function DaysForm({
  label,
  days,
  onClose,
  onDays,
}: {
  label: string;
  days: number;
  onClose: () => void;
  onDays: (days: number) => void;
}) {
  const t = useUiTranslations();
  const [text, setText] = useState(String(days));
  const value = Number(text);
  const valid = Number.isInteger(value) && value >= 1 && value <= MAX_DAYS;
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid) return;
        onDays(value);
        onClose();
      }}
    >
      <label className="flex items-center gap-2 text-md">
        {label}
        <input
          type="number"
          min={1}
          max={MAX_DAYS}
          required
          className={`${controlClass} w-20`}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        {t("commerce.quotesOverview.days")}
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
        <Button type="submit" isDisabled={!valid}>
          {t("work.selectUser.done")}
        </Button>
      </div>
    </form>
  );
}

function GroupCard({
  viewId,
  fields,
  groupBy,
  onGroupBy,
}: {
  viewId: string;
  fields: readonly FieldDefinition[];
  groupBy: string;
  onGroupBy: (field: string) => void;
}) {
  const t = useUiTranslations();
  const ownerNames = useUserNames();
  const [query, setQuery] = useState("");
  const group = fields.find((field) => field.apiName === groupBy) ?? fields[0];
  const summary = useRecordSummary(
    MODULE,
    { viewId, groupBy: group?.apiName ?? "" },
    { enabled: viewId !== "" && group !== undefined },
  );
  const title = t("commerce.quotesOverview.compare", { field: group?.label ?? "" });
  const drawn = group
    ? summaryChart({
        id: MODULE,
        label: title,
        type: "donut",
        group,
        groups: summary.data,
        failed: summary.isError,
        ownerNames,
      })
    : null;
  return (
    <Card
      title={title}
      onRefresh={() => void summary.refetch()}
      settings={(close) => (
        <div className="space-y-2">
          <input
            type="search"
            aria-label={t("common.actions.search")}
            placeholder={t("common.actions.search")}
            className={`${controlClass} w-full`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ul className="max-h-64 overflow-auto">
            {fields
              .filter((field) => foldCase(field.label).includes(foldCase(query.trim())))
              .map((field) => (
                <li key={field.apiName}>
                  <button
                    type="button"
                    aria-pressed={field.apiName === group?.apiName}
                    className="flex w-full items-center gap-2 px-2 py-1 text-left hover:bg-surface-hover"
                    onClick={() => {
                      onGroupBy(field.apiName);
                      close();
                    }}
                  >
                    <span className="flex-1">{field.label}</span>
                    {field.apiName === group?.apiName ? (
                      <Icons.check aria-hidden className="size-4" />
                    ) : null}
                  </button>
                </li>
              ))}
          </ul>
        </div>
      )}
    >
      {summary.isError ? (
        <Failed />
      ) : drawn?.count ? (
        <div className="quotes-overview-chart">
          <Suspense>
            <ComponentView component={drawn.component} result={drawn.result} />
          </Suspense>
        </div>
      ) : summary.data ? (
        <NoData />
      ) : null}
    </Card>
  );
}
