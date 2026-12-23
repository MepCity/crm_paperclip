"use client";

import type { StoredSchedule } from "@crm/core/functions/model";
import { searchKey } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
import { useUiTranslations } from "@/i18n/client-provider";
import { Choice, controlClass } from "@/modules/automation-rules/controls";
import type { Result } from "@/modules/functions/result";
import {
  Moment,
  NO_ANSWER,
  PageTabs,
  panelClass,
  Refusal,
  RunStatus,
} from "@/modules/functions/shared";
import { deleteSchedule, setScheduleActive } from "./actions";
import { FREQUENCIES, type Frequency, frequencyOf, frequencyText } from "./frequency";

type Status = "active" | "inactive" | "finished";
const statusOf = ({ active, finished }: StoredSchedule): Status =>
  active ? "active" : finished ? "finished" : "inactive";

export function ScheduleList({
  orgSlug,
  schedules,
}: {
  orgSlug: string;
  schedules: readonly StoredSchedule[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [frequency, setFrequency] = useState<Frequency | "">("");
  const [status, setStatus] = useState<Status | "">("");
  const [asked, setAsked] = useState<StoredSchedule | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const base = `/crm/${orgSlug}/settings/schedules`;
  const run = async (work: Promise<Result<unknown>>) => {
    setBusy(true);
    const outcome = await work.catch(() => NO_ANSWER);
    setBusy(false);
    setResult(outcome);
    if (outcome.ok) router.refresh();
  };
  const wanted = searchKey(query.trim());
  const shown = schedules.filter(
    (item) =>
      (!frequency || frequencyOf(item.repeat) === frequency) &&
      (!status || statusOf(item) === status) &&
      (!wanted ||
        [item.name, item.description, item.functionName].some((text) =>
          searchKey(text).includes(wanted),
        )),
  );
  return (
    <section aria-label={t("functions.schedule.title")} className={panelClass}>
      <PageTabs orgSlug={orgSlug} page="schedules" current="list" />
      <h2 className="text-xl font-semibold text-text">{t("functions.schedule.title")}</h2>
      <p className="text-md text-text-muted">{t("functions.schedule.intro")}</p>
      <Refusal result={result} />
      <div className="flex flex-wrap items-center gap-3">
        {schedules.length > 0 && (
          <>
            <input
              type="search"
              aria-label={t("functions.schedule.search")}
              placeholder={t("functions.schedule.search")}
              className={controlClass}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Choice
              hideLabel
              label={t("functions.schedule.filterFrequency")}
              value={frequency}
              options={[
                { id: "" as Frequency, label: t("functions.schedule.allFrequencies") },
                ...FREQUENCIES.map((id) => ({ id, label: t(`functions.schedule.kinds.${id}`) })),
              ]}
              onChange={setFrequency}
            />
            <Choice
              hideLabel
              label={t("functions.schedule.filterStatus")}
              value={status}
              options={[
                { id: "" as Status, label: t("functions.schedule.allStatus") },
                ...(["active", "inactive", "finished"] as const).map((id) => ({
                  id,
                  label: t(`functions.schedule.${id}`),
                })),
              ]}
              onChange={setStatus}
            />
          </>
        )}
        <div className="grow" />
        <Button onPress={() => router.push(`${base}/create`)}>
          {t("functions.schedule.create")}
        </Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("functions.schedule.name")}</TableHead>
            <TableHead>{t("functions.function")}</TableHead>
            <TableHead>{t("functions.schedule.lastRun")}</TableHead>
            <TableHead>{t("functions.schedule.nextRun")}</TableHead>
            <TableHead>{t("functions.schedule.frequency")}</TableHead>
            <TableHead>{t("functions.schedule.status")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("functions.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          columnCount={7}
          emptyMessage={t(
            schedules.length ? "functions.schedule.noMatch" : "functions.schedule.empty",
          )}
        >
          {shown.map((item) => (
            <TableRow key={item.id}>
              <TableCell>
                <Link href={`${base}/${item.id}`}>{item.name}</Link>
                {item.description && (
                  <span className="block max-w-md truncate text-sm text-text-muted">
                    {item.description}
                  </span>
                )}
              </TableCell>
              <TableCell>
                <Link href={`/crm/${orgSlug}/settings/functions/${item.functionId}`}>
                  {item.functionName}
                </Link>
              </TableCell>
              <TableCell>
                {item.lastRun ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <Moment at={item.lastRun.at} />
                    <RunStatus status={item.lastRun.status} />
                  </span>
                ) : (
                  t("functions.never")
                )}
              </TableCell>
              <TableCell>
                {item.nextRunAt ? <Moment at={item.nextRunAt} /> : t("functions.schedule.none")}
              </TableCell>
              <TableCell>{frequencyText(t, item.repeat)}</TableCell>
              <TableCell>
                <span className="flex items-center gap-2">
                  <Switch
                    hideLabel
                    label={t("functions.schedule.switch", { name: item.name })}
                    isSelected={item.active}
                    isDisabled={busy}
                    onChange={(active) => run(setScheduleActive(orgSlug, item.id, active))}
                  />
                  {t(`functions.schedule.${statusOf(item)}`)}
                </span>
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("functions.editOf", { name: item.name })}
                    onPress={() => router.push(`${base}/${item.id}`)}
                  >
                    {t("functions.edit")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={busy}
                    aria-label={t("functions.deleteOf", { name: item.name })}
                    onPress={() => setAsked(item)}
                  >
                    {t("functions.delete")}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <ConfirmDialog
        tone="danger"
        title={t("functions.schedule.deleteTitle")}
        message={t("functions.schedule.deleteText", { name: asked?.name ?? "" })}
        confirmLabel={t("functions.delete")}
        cancelLabel={t("functions.cancel")}
        isOpen={asked !== null}
        onOpenChange={(open) => {
          if (!open) setAsked(null);
        }}
        onConfirm={async () => {
          if (asked) await run(deleteSchedule(orgSlug, asked.id));
        }}
      />
    </section>
  );
}
