"use client";

import { addDays, formatDateTime, startOfZonedDay, zonedDay } from "@crm/core/format";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { fetchHistory, fetchHistoryMeta } from "./api";
import { approvalComment } from "./comment";
import { errorText } from "./error-text";
import { FilterCaret, FilterMenu } from "./filter-menu";
import type { ApprovalHistoryItem, HistoryMeta } from "./types";

interface ReviewLogsScreenProps {
  orgSlug: string;
  /** Which history: the review logs (default) or the approval history of the approvals tab. */
  type?: "approval" | "review";
}

const TIME_RANGES = ["today", "yesterday", "last7", "last30"] as const;

export function ReviewLogsScreen({ orgSlug, type = "review" }: ReviewLogsScreenProps) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const { timeZone } = format;
  const actionLabel = (action: string) => t(`approvals.action.${action}` as MessageKey);
  const latest = useRef(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [meta, setMeta] = useState<HistoryMeta>({
    types: ["approval", "review"],
    actions: [],
    modules: [],
    users: [],
  });
  const [items, setItems] = useState<ApprovalHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [moduleFilter, setModuleFilter] = useState("");
  const [userFilter, setUserFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [timeFilter, setTimeFilter] = useState("");

  const [moduleOpen, setModuleOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [actionOpen, setActionOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);

  useEffect(() => {
    fetchHistoryMeta(orgSlug, type)
      .then(setMeta)
      .catch(() => {});
  }, [orgSlug, type]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `t` only words the failure.
  const loadHistory = useCallback(
    async (after?: string) => {
      // Only the newest request may write: a slow answer for an old filter is dropped.
      const request = ++latest.current;
      const calculateDates = (rangeId: string) => {
        if (!rangeId) return { from: undefined, to: undefined };
        const now = new Date();
        const dayStart = (days: number) =>
          new Date(startOfZonedDay(addDays(zonedDay(now, timeZone), days), timeZone)).toISOString();
        if (rangeId === "today") {
          const from = dayStart(0);
          return { from, to: now.toISOString() };
        }
        if (rangeId === "yesterday") {
          const from = dayStart(-1);
          const to = dayStart(0);
          return { from, to };
        }
        if (rangeId === "last7") {
          const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
          return { from, to: now.toISOString() };
        }
        if (rangeId === "last30") {
          const from = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
          return { from, to: now.toISOString() };
        }
        return { from: undefined, to: undefined };
      };

      try {
        setLoading(true);
        setError(null);
        const { from, to } = calculateDates(timeFilter);
        const res = await fetchHistory(orgSlug, {
          type,
          module: moduleFilter || undefined,
          user: userFilter || undefined,
          action: actionFilter || undefined,
          from,
          to,
          cursor: after,
        });
        if (request !== latest.current) return;
        setItems((current) => (after ? [...current, ...res.items] : res.items));
        setCursor(res.nextCursor);
      } catch (err) {
        if (request !== latest.current) return;
        setError(errorText(err, t("approvals.loadError")));
        if (!after) setItems([]);
      } finally {
        if (request === latest.current) setLoading(false);
      }
    },
    [orgSlug, type, timeFilter, moduleFilter, userFilter, actionFilter, timeZone],
  );

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const times = [
    { id: "", label: t("approvals.logs.time.any") },
    ...TIME_RANGES.map((id) => ({ id: id as string, label: t(`approvals.logs.time.${id}`) })),
  ];

  const filters: {
    key: string;
    label: string;
    open: boolean;
    setOpen: (v: boolean) => void;
    options: { id: string; label: string }[];
    value: string;
    onSelect: (id: string) => void;
  }[] = [
    {
      key: "module",
      label: moduleFilter ? display.getModulePlural(moduleFilter) : t("approvals.allModules"),
      open: moduleOpen,
      setOpen: setModuleOpen,
      options: [
        { id: "", label: t("approvals.allModules") },
        ...meta.modules.map((m) => ({ id: m, label: display.getModulePlural(m) })),
      ],
      value: moduleFilter,
      onSelect: setModuleFilter,
    },
    {
      key: "user",
      label:
        meta.users.find((user) => user.id === userFilter)?.name ?? t("approvals.logs.allUsers"),
      open: userOpen,
      setOpen: setUserOpen,
      options: [
        { id: "", label: t("approvals.logs.allUsers") },
        ...meta.users.map((u) => ({ id: u.id, label: u.name })),
      ],
      value: userFilter,
      onSelect: setUserFilter,
    },
    {
      key: "action",
      label: actionFilter ? actionLabel(actionFilter) : t("approvals.logs.allActions"),
      open: actionOpen,
      setOpen: setActionOpen,
      options: [
        { id: "", label: t("approvals.logs.allActions") },
        ...meta.actions
          .filter((action) => type === "approval" || action !== "auto_approved")
          .map((action) => ({ id: action, label: actionLabel(action) })),
      ],
      value: actionFilter,
      onSelect: setActionFilter,
    },
    {
      key: "time",
      label: times.find((time) => time.id === timeFilter)?.label ?? t("approvals.logs.time.any"),
      open: timeOpen,
      setOpen: setTimeOpen,
      options: times,
      value: timeFilter,
      onSelect: setTimeFilter,
    },
  ];
  const closeAll = () => {
    setModuleOpen(false);
    setUserOpen(false);
    setActionOpen(false);
    setTimeOpen(false);
  };

  return (
    <div className="flex flex-col gap-5 px-8 py-6" data-testid="review-logs-screen">
      <div className="flex items-center justify-between">
        <h1 className="text-[28px] font-bold leading-tight text-text">
          {type === "approval" ? t("approvals.logs.approvalTitle") : t("approvals.logs.title")}
        </h1>
        <Link
          href={`/crm/${orgSlug}/tab/Approvals`}
          className="text-base font-normal text-primary hover:underline"
        >
          {type === "approval" ? t("approvals.logs.approvalBack") : t("approvals.logs.back")}
        </Link>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        {filters.map((f) => (
          <div key={f.key} className="relative">
            <button
              type="button"
              onClick={() => {
                const next = !f.open;
                closeAll();
                f.setOpen(next);
              }}
              className="inline-flex h-[34px] items-center gap-3 rounded-md border border-border bg-surface px-3 text-base font-normal text-text hover:bg-surface-secondary transition-colors"
            >
              <span>{f.label}</span>
              <FilterCaret open={f.open} />
            </button>
            {f.open && (
              <FilterMenu
                options={f.options}
                value={f.value}
                onSelect={(id) => {
                  f.onSelect(id);
                  closeAll();
                }}
              />
            )}
          </div>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800"
        >
          {error}
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="py-8 text-center text-base text-text-muted">{t("approvals.loading")}</div>
      ) : items.length === 0 ? (
        <div className="py-6 text-center text-base font-normal text-(--color-approval-quiet)">
          {t("approvals.logs.empty")}
        </div>
      ) : (
        <div className="rounded-lg border border-border bg-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-surface-secondary/50 text-xs font-semibold text-text-muted">
                <tr>
                  <th className="px-4 py-3">{t("approvals.columns.record")}</th>
                  <th className="px-4 py-3">{t("approvals.columns.module")}</th>
                  <th className="px-4 py-3">{t("approvals.columns.process")}</th>
                  <th className="px-4 py-3">{t("approvals.columns.step")}</th>
                  <th className="px-4 py-3">{t("approvals.columns.action")}</th>
                  <th className="px-4 py-3">{t("approvals.columns.user")}</th>
                  <th className="px-4 py-3">{t("approvals.columns.date")}</th>
                  <th className="px-4 py-3">{t("approvals.columns.comment")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-surface-secondary/30 transition-colors">
                    <td className="px-4 py-3 font-semibold text-text">{item.recordLabel}</td>
                    <td className="px-4 py-3 text-text-muted">
                      {display.getModuleSingular(item.module)}
                    </td>
                    <td className="px-4 py-3 text-text">
                      {item.processName}
                      {item.rulePosition && (
                        <p className="text-text-muted">
                          {t("approvals.rules.number", { count: item.rulePosition })}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-text-muted">
                      {t("approvals.logs.stepNumber", { step: item.step })}
                    </td>
                    <td className="px-4 py-3 font-semibold text-text">
                      {actionLabel(item.action)}
                    </td>
                    <td className="px-4 py-3 text-text-muted">
                      {item.actor?.name ?? t("approvals.system")}
                    </td>
                    <td className="px-4 py-3 text-text-muted">
                      {formatDateTime(item.actedAt, format)}
                    </td>
                    <td className="px-4 py-3 text-text-muted italic">
                      {item.comment ? approvalComment(item.comment, t) : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {cursor && (
            <div className="border-t border-border p-3 text-center">
              <Button variant="ghost" isDisabled={loading} onPress={() => void loadHistory(cursor)}>
                {t("approvals.loadMore")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
