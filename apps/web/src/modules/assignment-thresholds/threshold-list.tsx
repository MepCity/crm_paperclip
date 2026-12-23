"use client";

import { formatDateTime } from "@crm/core/format";
import type { ThresholdStats } from "@crm/core/records/threshold-service";
import { type AssignmentThreshold, THRESHOLD_MODULES } from "@crm/core/records/thresholds";
import { searchKey } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { Choice, controlClass } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import { Problems } from "@/modules/scoring-rules/problems";
import {
  deleteThreshold,
  loadThresholdStats,
  type SaveResult,
  setThresholdActive,
} from "./actions";
import { AssignmentTabs } from "./assignment-tabs";

const NAMES_SHOWN = 3;

function Stats({
  orgSlug,
  threshold,
  person,
  onClose,
}: {
  orgSlug: string;
  threshold: AssignmentThreshold;
  person: (id: string) => string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [state, setState] = useState<Awaited<ReturnType<typeof loadThresholdStats>> | null>(null);
  useEffect(() => {
    let open = true;
    loadThresholdStats(orgSlug, threshold.id)
      .catch(() => ({ status: "error" as const, message: t("thresholds.error") }))
      .then((loaded) => {
        if (open) setState(loaded);
      });
    return () => {
      open = false;
    };
  }, [orgSlug, threshold.id, t]);
  const stats: ThresholdStats | null = state?.status === "success" ? state.stats : null;
  return (
    <TopAlignedModal
      isOpen
      isDismissable
      aria-labelledby="threshold-stats-title"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(800px, 95vw)" }}
    >
      <div className="space-y-5 p-8">
        <h2 id="threshold-stats-title" className="text-xl font-semibold text-text">
          {t("thresholds.statsTitle")}
        </h2>
        {!state && <p role="status">{t("thresholds.loading")}</p>}
        <Problems state={state} />
        {stats && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("thresholds.user")}</TableHead>
                  <TableHead>{t("thresholds.max")}</TableHead>
                  <TableHead>{t("thresholds.assigned")}</TableHead>
                  <TableHead>{t("thresholds.maxBacklog")}</TableHead>
                  <TableHead>{t("thresholds.backlogNow")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {stats.users.map((row) => (
                  <TableRow key={row.userId}>
                    <TableCell>{person(row.userId)}</TableCell>
                    <TableCell>{row.max}</TableCell>
                    <TableCell>{row.assigned}</TableCell>
                    <TableCell>{row.maxBacklog ?? "—"}</TableCell>
                    <TableCell>{row.maxBacklog === null ? "—" : row.backlog}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="text-md text-text">{t("thresholds.waiting", { count: stats.waiting })}</p>
          </>
        )}
        <div className="flex justify-end">
          <Button variant="secondary" onPress={onClose}>
            {t("thresholds.close")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}

export function ThresholdList({
  orgSlug,
  thresholds,
  users,
}: {
  orgSlug: string;
  thresholds: readonly AssignmentThreshold[];
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [module, setModule] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "inactive">("all");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SaveResult | null>(null);
  const [asked, setAsked] = useState<{
    kind: "delete" | "deactivate";
    threshold: AssignmentThreshold;
  } | null>(null);
  const [stats, setStats] = useState<AssignmentThreshold | null>(null);
  const base = `/crm/${orgSlug}/settings/assignment-thresholds`;
  const person = (id: string) =>
    users.find((user) => user.id === id)?.name ?? t("thresholds.unknown");
  const run = async (work: () => Promise<SaveResult>) => {
    setBusy(true);
    setResult(null);
    const outcome = await work().catch(
      (): SaveResult => ({ status: "error", message: t("thresholds.error") }),
    );
    setBusy(false);
    setResult(outcome);
    if (outcome.status === "success") router.refresh();
  };
  const shown = thresholds.filter(
    (item) =>
      (!module || item.module === module) &&
      (status === "all" || item.active === (status === "active")) &&
      (!query.trim() ||
        item.users.some(({ userId }) =>
          searchKey(person(userId)).includes(searchKey(query.trim())),
        )),
  );
  const remove = asked?.kind === "delete";
  return (
    <section
      aria-label={t("thresholds.title")}
      className="min-h-screen space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <AssignmentTabs orgSlug={orgSlug} current="thresholds" />
      <h2 className="text-xl font-semibold text-text">{t("thresholds.title")}</h2>
      <p className="text-md text-text-muted">{t("thresholds.intro")}</p>
      <Problems state={result} />
      <div className="flex flex-wrap items-center gap-3">
        {thresholds.length > 0 && (
          <>
            <Choice
              hideLabel
              label={t("thresholds.filterModule")}
              value={module}
              options={[
                { id: "", label: t("thresholds.allModules") },
                ...THRESHOLD_MODULES.map((id) => ({
                  id: id as string,
                  label: display.getModulePlural(id),
                })),
              ]}
              onChange={setModule}
            />
            <Choice
              hideLabel
              label={t("thresholds.filterStatus")}
              value={status}
              options={[
                { id: "all", label: t("thresholds.allStatus") },
                { id: "active", label: t("thresholds.activeOnly") },
                { id: "inactive", label: t("thresholds.inactiveOnly") },
              ]}
              onChange={setStatus}
            />
            <input
              type="search"
              aria-label={t("thresholds.searchUsers")}
              placeholder={t("thresholds.searchUsers")}
              className={controlClass}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </>
        )}
        <div className="grow" />
        <Button onPress={() => router.push(`${base}/create`)}>{t("thresholds.create")}</Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("thresholds.users")}</TableHead>
            <TableHead>{t("thresholds.module")}</TableHead>
            <TableHead>{t("thresholds.period")}</TableHead>
            <TableHead>{t("thresholds.modified")}</TableHead>
            <TableHead>{t("thresholds.modifiedBy")}</TableHead>
            <TableHead>{t("thresholds.status")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("thresholds.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          columnCount={7}
          emptyMessage={t(thresholds.length ? "thresholds.noMatch" : "thresholds.empty")}
        >
          {shown.map((item) => {
            const all = item.users.map(({ userId }) => person(userId));
            const first = all.slice(0, NAMES_SHOWN).join(", ");
            const names =
              all.length > NAMES_SHOWN
                ? t("thresholds.more", { names: first, count: all.length - NAMES_SHOWN })
                : first;
            return (
              <TableRow key={item.id}>
                <TableCell>
                  <Link href={`${base}/${item.id}`}>{names}</Link>
                </TableCell>
                <TableCell>{display.getModulePlural(item.module)}</TableCell>
                <TableCell>{t(`thresholds.periods.${item.period}`)}</TableCell>
                <TableCell>{formatDateTime(item.updatedAt, format)}</TableCell>
                <TableCell>{person(item.updatedBy)}</TableCell>
                <TableCell>
                  <Switch
                    hideLabel
                    label={t("thresholds.activate", { names })}
                    isSelected={item.active}
                    isDisabled={busy}
                    onChange={(active) =>
                      active
                        ? run(() => setThresholdActive(orgSlug, item.id, true))
                        : setAsked({ kind: "deactivate", threshold: item })
                    }
                  />
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("thresholds.editOf", { names })}
                      onPress={() => router.push(`${base}/${item.id}`)}
                    >
                      {t("thresholds.edit")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("thresholds.statsOf", { names })}
                      onPress={() => setStats(item)}
                    >
                      {t("thresholds.stats")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      isDisabled={busy}
                      aria-label={t("thresholds.deleteOf", { names })}
                      onPress={() => setAsked({ kind: "delete", threshold: item })}
                    >
                      {t("thresholds.delete")}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {stats && (
        <Stats orgSlug={orgSlug} threshold={stats} person={person} onClose={() => setStats(null)} />
      )}
      <ConfirmDialog
        tone={remove ? "danger" : "default"}
        title={t(remove ? "thresholds.deleteTitle" : "thresholds.deactivateTitle")}
        message={t(remove ? "thresholds.deleteText" : "thresholds.deactivateText")}
        confirmLabel={t(remove ? "thresholds.delete" : "thresholds.deactivate")}
        cancelLabel={t("thresholds.cancel")}
        isOpen={asked !== null}
        onOpenChange={(open) => {
          if (!open) setAsked(null);
        }}
        onConfirm={() => {
          if (!asked) return;
          const { id } = asked.threshold;
          return run(() =>
            asked.kind === "delete"
              ? deleteThreshold(orgSlug, id)
              : setThresholdActive(orgSlug, id, false),
          );
        }}
      />
    </section>
  );
}
