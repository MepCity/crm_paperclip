"use client";

import { searchKey } from "@crm/core/text";
import { useCallback, useEffect, useState } from "react";
import { SettingsListSearch } from "@/components/settings/list-search";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { IntroPage } from "@/components/ui/intro-page";
import { Link } from "@/components/ui/link";
import { SettingsIllustration } from "@/components/ui/settings-illustration";
import { Switch } from "@/components/ui/switch";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { HeaderFilter, RowMenu } from "@/modules/automation-rules/list-parts";
import { deleteProcess, fetchProcesses, reorderProcesses, saveProcess } from "./api";
import { errorText } from "./error-text";
import { ErrorBox, processListPath } from "./process-form";
import { ReviewTabs } from "./review-tabs";
import type { ApprovalProcess, ProcessKind } from "./types";

type FilterName = "module" | "trigger" | "status";
const NO_FILTERS: Record<FilterName, string> = { module: "", trigger: "", status: "" };
const TRIGGERS = ["create", "edit", "create_or_edit"] as const;

const ALL_TEXT = {
  module: "approvals.allModules",
  trigger: "approvals.columns.trigger",
  status: "approvals.allStatus",
} as const satisfies Record<FilterName, MessageKey>;

/** Setup list of approval or review processes: filter, activate, order, edit and delete. */
export function ProcessListScreen({ orgSlug, kind }: { orgSlug: string; kind: ProcessKind }) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [processes, setProcesses] = useState<ApprovalProcess[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(NO_FILTERS);
  const [order, setOrder] = useState<ApprovalProcess[] | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ApprovalProcess | null>(null);
  const [busy, setBusy] = useState(false);
  const base = processListPath(orgSlug, kind);
  const word = (key: string) => t(`approvals.setup.${kind}.${key}` as MessageKey);
  const triggerLabel = (trigger: string) => t(`approvals.trigger.${trigger}` as MessageKey);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `t` only words the failure.
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setProcesses(await fetchProcesses(orgSlug, kind));
    } catch (reason) {
      setError(errorText(reason, t("approvals.loadError")));
    } finally {
      setLoading(false);
    }
  }, [orgSlug, kind]);
  useEffect(() => {
    void load();
  }, [load]);

  /** Runs one change; the list shows what the server stored, never a guess. */
  async function change(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (reason) {
      setError(errorText(reason, t("approvals.saveError")));
    } finally {
      setBusy(false);
    }
  }
  const toggle = (process: ApprovalProcess) =>
    change(async () => {
      const saved = await saveProcess(orgSlug, kind, process.id, { active: !process.active });
      setProcesses((current) => current.map((item) => (item.id === saved.id ? saved : item)));
    });
  const remove = (process: ApprovalProcess) =>
    change(async () => {
      setDeleteTarget(null);
      await deleteProcess(orgSlug, kind, process.id);
      setProcesses((current) => current.filter((item) => item.id !== process.id));
    });
  const saveOrder = (list: readonly ApprovalProcess[]) =>
    change(async () => {
      setProcesses(
        await reorderProcesses(
          orgSlug,
          kind,
          list.map((process) => process.id),
        ),
      );
      setOrder(null);
    });
  const move = (index: number, by: -1 | 1) =>
    setOrder((current) => {
      if (!current) return current;
      const next = [...current];
      const [item] = next.splice(index, 1);
      if (item) next.splice(index + by, 0, item);
      return next;
    });

  const wanted = searchKey(query.trim());
  const visible = processes.filter(
    (process) =>
      (!wanted || searchKey(process.name).includes(wanted)) &&
      (!filters.module || process.module === filters.module) &&
      (!filters.trigger || process.trigger === filters.trigger) &&
      (!filters.status || (filters.status === "active") === process.active),
  );
  const filterOptions: Record<FilterName, { id: string; label: string }[]> = {
    module: [
      ...[...new Set(processes.map((process) => process.module))]
        .map((id) => ({ id, label: display.getModulePlural(id) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ],
    trigger: TRIGGERS.map((id) => ({ id, label: triggerLabel(id) })),
    status: [
      { id: "active", label: t("approvals.setup.active") },
      { id: "inactive", label: t("approvals.setup.inactive") },
    ],
  };
  const filterHead = (name: FilterName) => (
    <th className="relative px-4 py-3">
      <HeaderFilter
        label={t(ALL_TEXT[name])}
        all={t(ALL_TEXT[name])}
        allOptionLabel={t("approvals.all")}
        value={filters[name]}
        options={filterOptions[name]}
        onChange={(id) => setFilters((current) => ({ ...current, [name]: id }))}
      />
    </th>
  );
  const nothing = !loading && processes.length === 0;
  const emptyReview = kind === "review" && nothing && !error;
  const loadingReview = kind === "review" && loading;

  return (
    <div className="flex flex-col gap-4" data-testid={`${kind}-process-list-screen`}>
      <header>
        <h1 className="text-xl font-semibold text-text-strong">{word("title")}</h1>
        <p className="mt-1 text-sm leading-(--leading-settings-body) text-(--color-settings-description)">
          {word("subtitle")}
        </p>
      </header>
      {kind === "review" && !nothing && !loading && <ReviewTabs orgSlug={orgSlug} current="list" />}
      {(!nothing || kind === "approval") && !loadingReview && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SettingsListSearch
            label={t("approvals.setup.search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="ms-auto flex flex-wrap items-center gap-3">
            {/* The first process that fits is used, so an order matters once there are two. */}
            {processes.length > 1 && (
              <Button variant="secondary" size="settings" onPress={() => setOrder([...processes])}>
                {t("approvals.setup.reorder")}
              </Button>
            )}
            <Link href={`${base}/new`} variant="primary" size="settings">
              {word("add")}
            </Link>
          </div>
        </div>
      )}

      {error && <ErrorBox>{error}</ErrorBox>}

      {emptyReview ? (
        <IntroPage
          layout="settings"
          features={[
            {
              heading: t("approvals.setup.reviewManualTitle"),
              text: t("approvals.setup.reviewManualText"),
              illustration: <SettingsIllustration kind="review" />,
            },
            {
              heading: t("approvals.setup.reviewImproveTitle"),
              text: t("approvals.setup.reviewImproveText"),
              illustration: <SettingsIllustration kind="reports" />,
            },
          ]}
        >
          <Link href={`${base}/new`} variant="primary" size="settings">
            {word("add")}
          </Link>
        </IntroPage>
      ) : loadingReview ? (
        <p role="status" className="text-(length:--text-settings-body) text-text-muted">
          {t("approvals.loading")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-surface-secondary/50 text-sm font-semibold text-text-muted">
              <tr>
                <th className="px-4 py-3">{t("approvals.columns.process")}</th>
                {filterHead("module")}
                {kind === "review" ? (
                  filterHead("trigger")
                ) : (
                  <>
                    <th className="px-4 py-3 text-text">{t("approvals.columns.trigger")}</th>
                    <th className="px-4 py-3 text-text">{t("approvals.columns.rules")}</th>
                  </>
                )}
                {filterHead("status")}
                {!nothing && (
                  <th className="px-4 py-3">
                    <span className="sr-only">{t("approvals.actions")}</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading || visible.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-20 text-center">
                    {loading ? (
                      <span role="status" className="text-text-muted">
                        <Icons.spinner className="mx-auto mb-2 size-6 animate-spin" />
                        {t("approvals.loading")}
                      </span>
                    ) : (
                      <p className="text-lg text-text">{word(nothing ? "empty" : "emptyFilter")}</p>
                    )}
                  </td>
                </tr>
              ) : (
                visible.map((process) => (
                  <tr key={process.id} className="transition-colors hover:bg-surface-secondary/40">
                    <td className="px-4 py-3">
                      <Link
                        href={`${base}/${process.id}`}
                        className="font-semibold text-primary hover:underline"
                      >
                        {process.name}
                      </Link>
                      {kind === "approval" && process.description && (
                        <p className="mt-0.5 whitespace-pre-wrap text-sm text-text-muted">
                          {process.description}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-text-muted">
                      {display.getModulePlural(process.module)}
                    </td>
                    <td className="px-4 py-3 text-text-muted">{triggerLabel(process.trigger)}</td>
                    {kind === "approval" && (
                      <td className="px-4 py-3 text-text-muted">{process.rules?.length ?? 1}</td>
                    )}
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <Switch
                          label={t("approvals.setup.toggle", { name: process.name })}
                          hideLabel
                          isSelected={process.active}
                          isDisabled={busy}
                          onChange={() => void toggle(process)}
                        />
                        <span className="text-sm text-text-muted">
                          {t(
                            process.active ? "approvals.setup.active" : "approvals.setup.inactive",
                          )}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <RowMenu
                        name={process.name}
                        actions={[
                          {
                            id: "delete",
                            label: t("approvals.delete"),
                            onAction: () => setDeleteTarget(process),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      <TopAlignedModal
        isOpen={order !== null}
        onOpenChange={(open) => !open && setOrder(null)}
        isDismissable
        aria-labelledby="reorder-dialog-title"
      >
        <div className="space-y-4 p-6">
          <h3 id="reorder-dialog-title" className="text-lg font-semibold text-text">
            {t("approvals.setup.reorderTitle")}
          </h3>
          <p className="text-sm text-text-muted">{t("approvals.setup.reorderText")}</p>
          <ol className="max-h-96 space-y-2 overflow-y-auto">
            {(order ?? []).map((process, index) => (
              <li
                key={process.id}
                className="flex items-center justify-between rounded-md border border-border bg-surface p-3"
              >
                <div className="flex items-center gap-3">
                  <span className="flex size-6 items-center justify-center rounded-full bg-surface-secondary text-sm text-text-muted">
                    {index + 1}
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-text">{process.name}</div>
                    <div className="text-sm text-text-muted">
                      {display.getModulePlural(process.module)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {([-1, 1] as const).map((by) => (
                    <button
                      key={by}
                      type="button"
                      disabled={by < 0 ? index === 0 : index === (order?.length ?? 0) - 1}
                      onClick={() => move(index, by)}
                      className="cursor-pointer rounded p-1.5 text-text-muted hover:bg-surface-secondary disabled:opacity-30"
                      aria-label={t(
                        by < 0 ? "approvals.setup.moveUp" : "approvals.setup.moveDown",
                        { name: process.name },
                      )}
                    >
                      {by < 0 ? (
                        <Icons.chevronUp className="size-4" />
                      ) : (
                        <Icons.chevronDown className="size-4" />
                      )}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ol>
          <div className="flex justify-end gap-2 border-t border-border pt-2">
            <Button variant="secondary" onPress={() => setOrder(null)}>
              {t("approvals.cancel")}
            </Button>
            <Button
              variant="primary"
              onPress={() => order && void saveOrder(order)}
              isDisabled={busy}
            >
              {t("approvals.save")}
            </Button>
          </div>
        </div>
      </TopAlignedModal>

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={word("deleteTitle")}
        message={t("approvals.setup.deleteText", { name: deleteTarget?.name ?? "" })}
        confirmLabel={t("approvals.delete")}
        cancelLabel={t("approvals.cancel")}
        tone="danger"
        busy={busy}
        onConfirm={() => {
          if (deleteTarget) void remove(deleteTarget);
        }}
      />
    </div>
  );
}
