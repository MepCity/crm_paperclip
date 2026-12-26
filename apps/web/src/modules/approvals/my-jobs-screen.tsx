"use client";

import { formatDate } from "@crm/core/format";
import { useCallback, useEffect, useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { BlueprintJobs } from "@/modules/blueprints/blueprint-jobs";
import { fetchApprovalCounts, fetchQueue } from "./api";
import { ApprovalFilterPanel, type ApprovalQueueFilters } from "./approval-filter-panel";
import { errorText } from "./error-text";
import { FilterCaret, FilterMenu } from "./filter-menu";
import { ItemDetailPanel } from "./item-detail-panel";
import { PROCESS_MODULES } from "./modules";
import type { ApprovalCounts, ApprovalListItem, MyJobsTabKey } from "./types";

interface MyJobsScreenProps {
  orgSlug: string;
  /** Administrators may also list requests that wait for somebody else. */
  isAdmin?: boolean;
  /** The tab named by the address. */
  initialTab?: MyJobsTabKey;
}

const thCls = "px-3 h-[52px] whitespace-nowrap text-[15px] font-semibold text-text";
const tdCls = "px-3 py-3 text-[15px]";

type QueueParams = Parameters<typeof fetchQueue>[1];
const REVIEW_STATUSES = ["waiting_review", "in_review", "waiting_rereview", "approved"] as const;
const APPROVAL_SORTS = ["submitted_desc", "submitted_asc", "record_asc", "record_desc"] as const;
type ApprovalSort = (typeof APPROVAL_SORTS)[number];

/**
 * The visible queue. Every load gets a number and only the newest one may write: switching tabs
 * quickly otherwise lets a slow answer for the previous tab replace the current one.
 */
function useApprovalQueue(orgSlug: string, params: QueueParams) {
  const t = useUiTranslations();
  const { type, status, module, scope, record, process, submitter, owner, from, to, sort } = params;
  const latest = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const [state, setState] = useState<{
    items: ApprovalListItem[];
    cursor: string | null;
    loading: boolean;
    error: string | null;
  }>({ items: [], cursor: null, loading: true, error: null });

  // biome-ignore lint/correctness/useExhaustiveDependencies: `t` only words the failure.
  const load = useCallback(
    async (cursor?: string) => {
      const request = ++latest.current;
      pending.current?.abort();
      const controller = new AbortController();
      pending.current = controller;
      // Rows of another tab or filter never stay under the new heading.
      setState((current) => ({
        ...current,
        ...(cursor ? {} : { items: [], cursor: null }),
        loading: true,
        error: null,
      }));
      try {
        const page = await fetchQueue(
          orgSlug,
          {
            type,
            status,
            module,
            scope,
            record,
            process,
            submitter,
            owner,
            from,
            to,
            sort,
            ...(cursor ? { cursor } : {}),
          },
          controller.signal,
        );
        if (request !== latest.current) return;
        setState((current) => ({
          items: cursor ? [...current.items, ...page.items] : page.items,
          cursor: page.nextCursor,
          loading: false,
          error: null,
        }));
      } catch (error) {
        if (request !== latest.current) return;
        setState((current) => ({
          ...current,
          loading: false,
          error: errorText(error, t("approvals.loadError")),
        }));
      }
    },
    [orgSlug, type, status, module, scope, record, process, submitter, owner, from, to, sort],
  );
  useEffect(() => {
    void load();
    return () => {
      latest.current += 1;
      pending.current?.abort();
    };
  }, [load]);
  return { ...state, load };
}

export function MyJobsScreen({
  orgSlug,
  isAdmin = false,
  initialTab = "review",
}: MyJobsScreenProps) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(PROCESS_MODULES);
  const format = useFormat();
  const [activeTab, setActiveTab] = useState<MyJobsTabKey>(initialTab);
  const [counts, setCounts] = useState<ApprovalCounts>({
    blueprint: 0,
    approval: 0,
    review: 0,
    image_validation: 0,
  });
  const [statusFilter, setStatusFilter] = useState("");
  const [moduleFilter, setModuleFilter] = useState("");
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [openFilter, setOpenFilter] = useState<"status" | "module" | null>(null);
  const [selectedApprovalId, setSelectedApprovalId] = useState<string | null>(null);
  const [approvalFilters, setApprovalFilters] = useState<ApprovalQueueFilters>({});
  const [approvalSort, setApprovalSort] = useState<ApprovalSort>("submitted_desc");
  const onApprovals = activeTab === "approval";

  const { items, cursor, loading, error, load } = useApprovalQueue(orgSlug, {
    type: activeTab,
    status: statusFilter || undefined,
    ...(onApprovals ? approvalFilters : {}),
    module: (onApprovals ? approvalFilters.module : undefined) ?? (moduleFilter || undefined),
    scope: onApprovals && scope === "all" ? "all" : undefined,
    sort: onApprovals && approvalSort !== "submitted_desc" ? approvalSort : undefined,
  });

  const countRequest = useRef(0);
  const loadCounts = useCallback(async () => {
    const request = ++countRequest.current;
    try {
      const next = await fetchApprovalCounts(orgSlug);
      if (request === countRequest.current) setCounts(next);
    } catch {
      // The badges keep their last value; the queue itself reports failures.
    }
  }, [orgSlug]);
  useEffect(() => {
    void loadCounts();
  }, [loadCounts]);

  const handleTabChange = (tab: MyJobsTabKey) => {
    setActiveTab(tab);
    setStatusFilter("");
    setModuleFilter("");
    setOpenFilter(null);
    setSelectedApprovalId(null);
  };

  const statusOptions = [
    { id: "", label: t("approvals.jobs.allStatuses") },
    ...REVIEW_STATUSES.map((id) => ({ id: id as string, label: t(`approvals.status.${id}`) })),
  ];
  const moduleOptions = [
    { id: "", label: t("approvals.allModules") },
    ...modules.map((id) => ({ id: id as string, label: display.getModulePlural(id) })),
  ];
  const tabs = (["blueprint", "approval", "review", "image_validation"] as const).map((key) => ({
    key,
    label: t(`approvals.jobs.tabs.${key}`),
    count: counts[key],
  }));
  const filterHead = (name: "status" | "module", align: "left" | "right" = "left") => {
    const options = name === "status" ? statusOptions : moduleOptions;
    const value = name === "status" ? statusFilter : moduleFilter;
    const open = openFilter === name;
    return (
      <th className={`${thCls} relative`}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpenFilter(open ? null : name)}
          className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap font-semibold text-text"
        >
          <span>{options.find((option) => option.id === value)?.label}</span>
          <FilterCaret open={open} />
        </button>
        {open && (
          <FilterMenu
            align={align}
            options={options}
            value={value}
            onSelect={(id) => {
              (name === "status" ? setStatusFilter : setModuleFilter)(id);
              setOpenFilter(null);
            }}
          />
        )}
      </th>
    );
  };
  const openRow = (id: string) => ({
    onClick: () => setSelectedApprovalId(id),
    className: "hover:bg-surface-secondary/40 cursor-pointer transition-colors",
  });
  /** The name is a real button, so the row also opens from the keyboard. */
  const nameCell = (item: ApprovalListItem) => (
    <td className={`${tdCls} font-semibold text-text`}>
      <button type="button" className="cursor-pointer text-left hover:text-primary">
        {item.recordLabel}
      </button>
    </td>
  );
  const emptyRow = (cols: number, text: string) => (
    <tr>
      <td
        colSpan={cols}
        className="h-14 text-center text-[15px] font-normal text-(--color-approval-quiet)"
      >
        {text}
      </td>
    </tr>
  );
  const loadingRow = (cols: number) => (
    <tr>
      <td colSpan={cols} className="py-6 text-center text-[15px] text-text-muted">
        {t("approvals.loading")}
      </td>
    </tr>
  );
  const caretHead = (label: string) => (
    <th className={thCls}>
      <span className="inline-flex items-center gap-2">
        {label} <FilterCaret open={false} />
      </span>
    </th>
  );

  return (
    <div className="flex flex-col flex-1 min-w-0 bg-surface" data-testid="my-jobs-screen">
      <div className="flex items-center justify-between border-b border-border bg-surface px-8 h-[50px] shrink-0">
        <div className="flex items-center gap-10 h-full" role="tablist">
          {tabs.map((t) => {
            const selected = activeTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => handleTabChange(t.key)}
                className={`flex items-center gap-1.5 h-full whitespace-nowrap text-base border-b-2 -mb-px outline-none cursor-pointer ${
                  selected
                    ? "border-primary font-bold text-text"
                    : "border-transparent font-normal text-text hover:text-primary"
                }`}
              >
                <span>{t.label}</span>
                <span className="inline-flex items-center justify-center min-w-6 h-6 px-1.5 text-sm font-normal text-text rounded-full border border-border">
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>

        {activeTab === "review" && (
          <Link
            href={`/crm/${orgSlug}/tab/Approvals/history`}
            className="text-base font-normal text-primary hover:underline whitespace-nowrap"
          >
            {t("approvals.jobs.logs")}
          </Link>
        )}
        {onApprovals && (
          <Link
            href={`/crm/${orgSlug}/tab/Approvals/history?type=approval`}
            className="text-base font-normal text-primary hover:underline whitespace-nowrap"
          >
            {t("approvals.jobs.approvalHistory")}
          </Link>
        )}
      </div>

      <div className="flex flex-1 gap-5 px-10 py-5 overflow-y-auto">
        {onApprovals && (
          <ApprovalFilterPanel
            timeZone={format.timeZone}
            onApply={(filters) => {
              setApprovalFilters(filters);
              setSelectedApprovalId(null);
            }}
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="mb-4 flex flex-wrap items-center gap-6 empty:hidden">
            {isAdmin && onApprovals && (
              <label className="flex w-fit items-center gap-2 text-md text-text">
                {t("approvals.jobs.scope")}
                <select
                  className={controlClass}
                  value={scope}
                  onChange={(event) => {
                    setScope(event.target.value as "mine" | "all");
                    setSelectedApprovalId(null);
                  }}
                >
                  <option value="mine">{t("approvals.jobs.scopeMine")}</option>
                  <option value="all">{t("approvals.jobs.scopeAll")}</option>
                </select>
              </label>
            )}
            {onApprovals && (
              <label className="flex w-fit items-center gap-2 text-md text-text">
                {t("approvals.jobs.sort.label")}
                <select
                  className={controlClass}
                  value={approvalSort}
                  onChange={(event) => setApprovalSort(event.target.value as ApprovalSort)}
                >
                  {APPROVAL_SORTS.map((sort) => (
                    <option key={sort} value={sort}>
                      {t(`approvals.jobs.sort.${sort}`)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {error && (
            <div
              role="alert"
              className="mb-4 rounded-md border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800"
            >
              {error}
            </div>
          )}

          {activeTab === "blueprint" && (
            <BlueprintJobs orgSlug={orgSlug} onMoved={() => void loadCounts()} />
          )}
          <div className="rounded-lg border border-border bg-surface overflow-visible empty:hidden">
            {activeTab === "review" && (
              <div className="overflow-x-auto overflow-y-visible">
                <table className="w-full text-left">
                  <thead className="border-b border-border">
                    <tr>
                      <th className={thCls}>{t("approvals.columns.record")}</th>
                      <th className={thCls}>{t("approvals.columns.reviewFields")}</th>
                      {filterHead("status")}
                      <th className={thCls}>{t("approvals.columns.submittedBy")}</th>
                      <th className={thCls}>{t("approvals.columns.submittedAt")}</th>
                      <th className={thCls}>{t("approvals.columns.process")}</th>
                      {filterHead("module", "right")}
                      <th className={`${thCls} text-right`}>{t("approvals.columns.layout")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {loading && items.length === 0
                      ? loadingRow(8)
                      : items.length === 0
                        ? emptyRow(8, t("approvals.jobs.noReviews"))
                        : items.map((item) => (
                            <tr key={item.id} {...openRow(item.id)}>
                              {nameCell(item)}
                              <td className={`${tdCls} text-text-muted`}>
                                {item.reviewFieldCount}
                              </td>
                              <td className={tdCls}>
                                <span className="inline-flex rounded px-2 py-0.5 text-xs font-semibold bg-surface-secondary text-text">
                                  {t(`approvals.status.${item.status}`)}
                                </span>
                              </td>
                              <td className={`${tdCls} text-text-muted`}>{item.submitter.name}</td>
                              <td className={`${tdCls} text-text-muted`}>
                                {formatDate(item.submittedAt, format)}
                              </td>
                              <td className={`${tdCls} text-text`}>
                                {item.processName}
                                {item.rulePosition && (
                                  <p className="text-text-muted">
                                    {t("approvals.rules.number", { count: item.rulePosition })}
                                  </p>
                                )}
                              </td>
                              <td className={`${tdCls} text-text-muted`}>
                                {display.getModuleSingular(item.module)}
                              </td>
                              <td className={`${tdCls} text-right text-text-muted`}>
                                <Icons.columns className="size-4 inline-block" />
                              </td>
                            </tr>
                          ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeTab === "approval" && (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="border-b border-border">
                    <tr>
                      <th className={thCls}>{t("approvals.columns.record")}</th>
                      <th className={thCls}>{t("approvals.columns.module")}</th>
                      <th className={thCls}>{t("approvals.columns.process")}</th>
                      <th className={thCls}>{t("approvals.columns.step")}</th>
                      <th className={thCls}>{t("approvals.columns.submittedBy")}</th>
                      <th className={thCls}>{t("approvals.columns.submittedAt")}</th>
                      <th className={thCls}>{t("approvals.columns.status")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {loading && items.length === 0
                      ? loadingRow(7)
                      : items.length === 0
                        ? emptyRow(7, t("approvals.jobs.noApprovals"))
                        : items.map((item) => (
                            <tr
                              key={item.id}
                              {...openRow(item.id)}
                              data-testid={`approval-row-${item.id}`}
                            >
                              {nameCell(item)}
                              <td className={`${tdCls} text-text-muted`}>
                                {display.getModuleSingular(item.module)}
                              </td>
                              <td className={`${tdCls} text-text`}>
                                {item.processName}
                                {item.rulePosition && (
                                  <p className="text-text-muted">
                                    {t("approvals.rules.number", { count: item.rulePosition })}
                                  </p>
                                )}
                              </td>
                              <td className={`${tdCls} text-text-muted`}>
                                {item.openStages?.length
                                  ? item.openStages
                                      .map(({ step, name }) => `${step}. ${name}`)
                                      .join(", ")
                                  : `${item.step}. ${item.stepName}`}
                              </td>
                              <td className={`${tdCls} text-text-muted`}>{item.submitter.name}</td>
                              <td className={`${tdCls} text-text-muted`}>
                                {formatDate(item.submittedAt, format)}
                              </td>
                              <td className={tdCls}>
                                <span className="inline-flex rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                                  {t(`approvals.status.${item.status}`)}
                                </span>
                              </td>
                            </tr>
                          ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeTab === "image_validation" && (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="border-b border-border">
                    <tr>
                      <th className={thCls}>{t("approvals.columns.record")}</th>
                      {caretHead(t("approvals.allModules"))}
                      <th className={thCls}>{t("approvals.columns.submittedBy")}</th>
                      <th className={thCls}>{t("approvals.columns.failureAction")}</th>
                      <th className={thCls}>{t("approvals.columns.pendingImages")}</th>
                    </tr>
                  </thead>
                  <tbody>{emptyRow(5, t("approvals.jobs.noApprovals"))}</tbody>
                </table>
              </div>
            )}
          </div>
          {cursor && (
            <div className="py-3 text-center">
              <Button variant="ghost" isDisabled={loading} onPress={() => void load(cursor)}>
                {t("approvals.loadMore")}
              </Button>
            </div>
          )}
        </div>
      </div>

      {selectedApprovalId && (
        <ItemDetailPanel
          orgSlug={orgSlug}
          approvalId={selectedApprovalId}
          onClose={() => setSelectedApprovalId(null)}
          onDecided={() => {
            void load();
            void loadCounts();
            setSelectedApprovalId(null);
          }}
        />
      )}
    </div>
  );
}
