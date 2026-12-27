"use client";

import type { HistoryPage } from "@crm/core/audit-log/model";
import { zonedDayRange } from "@crm/core/format";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Select, SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import type { LoadPage, Period } from "./types";

/** Rows of the current filters; a slower answer to earlier filters is dropped. */
export function useHistory<F, T>(load: LoadPage<F, T>, filters: F, first: HistoryPage<T>) {
  const [page, setPage] = useState(first);
  const [state, setState] = useState<"ready" | "loading" | "error">("ready");
  const turn = useRef(0);
  const shown = useRef(filters);
  const fetchPage = useCallback(
    async (cursor: string | null) => {
      const mine = ++turn.current;
      setState("loading");
      try {
        const next = await load(filters, cursor);
        if (mine !== turn.current) return;
        setPage((old) =>
          cursor ? { entries: [...old.entries, ...next.entries], next: next.next } : next,
        );
        setState("ready");
      } catch {
        if (mine === turn.current) setState("error");
      }
    },
    [load, filters],
  );
  useEffect(() => {
    if (shown.current === filters) return;
    shown.current = filters;
    void fetchPage(null);
  }, [filters, fetchPage]);
  return { ...page, state, more: () => fetchPage(page.next), retry: () => fetchPage(null) };
}

const ALL = "all";

/** A choice whose first entry removes the filter. */
export function FilterSelect({
  label,
  all,
  options,
  value,
  onChange,
}: {
  label: string;
  all: string;
  options: readonly { id: string; name: string }[];
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  return (
    <div className="w-56">
      <Select
        label={label}
        items={[{ id: ALL, name: all }, ...options]}
        selectedKey={value ?? ALL}
        onSelectionChange={(key) => onChange(key === ALL || key === null ? undefined : String(key))}
      >
        {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
      </Select>
    </div>
  );
}

/** First and last day, in the viewer's time zone. */
export function PeriodFilter({ onChange }: { onChange: (period: Period) => void }) {
  const t = useUiTranslations();
  const { timeZone } = useFormat();
  const [days, setDays] = useState<{ first?: string; last?: string }>({});
  function change(next: typeof days) {
    setDays(next);
    const { from, before } = zonedDayRange(next.first, next.last, timeZone);
    onChange({ from: from?.toISOString(), before: before?.toISOString() });
  }
  return (
    <>
      <DatePicker
        label={t("access.auditLog.from")}
        value={days.first ?? null}
        onChange={(first) => change({ ...days, first: first ?? undefined })}
      />
      <DatePicker
        label={t("access.auditLog.to")}
        value={days.last ?? null}
        onChange={(last) => change({ ...days, last: last ?? undefined })}
      />
    </>
  );
}

export function HistoryFrame({
  title,
  help,
  filters,
  history,
  children,
}: {
  title: string;
  help: ReactNode;
  filters: ReactNode;
  history: Pick<ReturnType<typeof useHistory>, "state" | "next" | "more" | "retry">;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  const { state, next, more, retry } = history;
  return (
    <div className="rounded-lg border border-border bg-surface p-6 shadow-xs">
      <h2 className="mb-2 text-xl font-semibold text-text">{title}</h2>
      <div className="mb-6 text-(length:--text-settings-body) text-text-muted">{help}</div>
      <div className="mb-4 flex flex-wrap items-end gap-4">{filters}</div>
      {state === "error" && (
        <div role="alert" className="mb-4 flex items-center gap-3 text-sm text-danger">
          {t("access.auditLog.error")}
          <Button variant="secondary" size="sm" onPress={() => void retry()}>
            {t("records.chrome.retryHistory")}
          </Button>
        </div>
      )}
      <div aria-busy={state === "loading"}>{children}</div>
      {next && (
        <div className="mt-4">
          <Button variant="secondary" isPending={state === "loading"} onPress={() => void more()}>
            {t("access.auditLog.more")}
          </Button>
        </div>
      )}
    </div>
  );
}
