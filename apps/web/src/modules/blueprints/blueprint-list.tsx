"use client";

import type { AutomationRun } from "@crm/core/automation/model";
import { AUTOMATION_MODULES } from "@crm/core/automation/model";
import type { BlueprintRow, BlueprintUsage } from "@crm/core/blueprints";
import { formatDateTime } from "@crm/core/format";
import { useRouter, useSearchParams } from "next/navigation";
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
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { Choice, controlClass } from "@/modules/automation-rules/controls";
import type { EditorChoices, Named } from "@/modules/automation-rules/types";
import { copyBlueprint, deleteBlueprint, reorderBlueprints, setBlueprintEnabled } from "./actions";
import { Problem, RecordsChoice } from "./controls";
import { CreateDialog } from "./create-dialog";
import { RecordFilters } from "./record-filters";
import type { BlueprintResult } from "./types";
import { UsageReports } from "./usage-reports";

export function BlueprintList({
  orgSlug,
  blueprints,
  usage,
  runs,
  users,
  fieldLabels,
  choices,
}: {
  orgSlug: string;
  blueprints: readonly BlueprintRow[];
  usage: readonly BlueprintUsage[];
  /** What followed the latest transitions. */
  runs: readonly AutomationRun[];
  users: readonly Named[];
  /** Label of each blueprint's field, by blueprint id. */
  fieldLabels: Readonly<Record<string, string>>;
  /** Of the module a new blueprint starts with. */
  choices: EditorChoices;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(AUTOMATION_MODULES);
  // The menu of a module opens the list with that module chosen.
  const [module, setModule] = useState(useSearchParams().get("module") ?? "");
  const [status, setStatus] = useState<"" | "on" | "off">("");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<BlueprintRow | null>(null);
  const [stopping, setStopping] = useState<BlueprintRow | null>(null);
  const [existing, setExisting] = useState<"keep" | "release">("keep");
  const [order, setOrder] = useState<readonly string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BlueprintResult<unknown> | null>(null);
  const base = `/crm/${orgSlug}/settings/blueprint`;

  const run = async <T,>(work: () => Promise<BlueprintResult<T>>, done?: () => void) => {
    setBusy(true);
    setResult(null);
    const outcome = await work().catch(
      (): BlueprintResult<T> => ({ ok: false, message: t("common.error") }),
    );
    setBusy(false);
    setResult(outcome);
    if (!outcome.ok) return;
    done?.();
    router.refresh();
  };

  const inModule = blueprints.filter((item) => !module || item.module === module);
  const wanted = search.trim().toLocaleLowerCase("tr");
  const shown = order
    ? order.flatMap((id) => inModule.find((item) => item.id === id) ?? [])
    : inModule.filter(
        (item) =>
          (!status || item.enabled === (status === "on")) &&
          (!wanted || item.name.toLocaleLowerCase("tr").includes(wanted)),
      );
  const move = (from: number, to: number) => {
    const next = [...(order ?? [])];
    next.splice(to, 0, ...next.splice(from, 1));
    setOrder(next);
  };
  const toggle = (item: BlueprintRow, enabled: boolean) => {
    // Somebody has to decide about the records that are halfway through.
    if (!enabled && item.records > 0) {
      setExisting("keep");
      setStopping(item);
    } else void run(() => setBlueprintEnabled(orgSlug, item.id, enabled));
  };

  const list = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          aria-label={t("blueprints.search")}
          placeholder={t("blueprints.search")}
          className={`${controlClass} w-56`}
          value={search}
          disabled={order !== null}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Choice
          hideLabel
          label={t("automation.filterModule")}
          value={module}
          options={[
            { id: "", label: t("automation.allModules") },
            ...modules.map((id) => ({
              id: id as string,
              label: display.getModulePlural(id),
            })),
          ]}
          onChange={(next) => {
            setModule(next);
            setOrder(null);
          }}
        />
        <Choice
          hideLabel
          label={t("blueprints.filterStatus")}
          value={status}
          options={[
            { id: "", label: t("blueprints.allStatus") },
            { id: "on", label: t("blueprints.on") },
            { id: "off", label: t("blueprints.off") },
          ]}
          onChange={setStatus}
        />
        <div className="grow" />
        {order ? (
          <>
            <Button variant="secondary" onPress={() => setOrder(null)}>
              {t("automation.cancel")}
            </Button>
            <Button
              isDisabled={busy}
              onPress={() =>
                run(
                  () => reorderBlueprints(orgSlug, module, order),
                  () => setOrder(null),
                )
              }
            >
              {t("automation.saveOrder")}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="secondary"
              isDisabled={!module || inModule.length < 2}
              onPress={() => setOrder(inModule.map(({ id }) => id))}
            >
              {t("blueprints.reorder")}
            </Button>
            <Button onPress={() => setCreating(true)}>{t("blueprints.create")}</Button>
          </>
        )}
      </div>
      <p className="text-sm text-text-muted">
        {t(order || module ? "blueprints.orderHint" : "blueprints.reorderHint")}
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("blueprints.blueprint")}</TableHead>
            <TableHead>{t("blueprints.module")}</TableHead>
            <TableHead>{t("blueprints.layout")}</TableHead>
            <TableHead>{t("blueprints.field")}</TableHead>
            <TableHead>{t("blueprints.records")}</TableHead>
            <TableHead>{t("blueprints.modified")}</TableHead>
            <TableHead>{t("automation.status")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("automation.edit")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={8} emptyMessage={t("blueprints.empty")}>
          {shown.map((item, index) => {
            const { name } = item;
            return (
              <TableRow key={item.id}>
                <TableCell>
                  <Link href={`${base}/${item.id}`}>{name}</Link>
                  {item.draft && item.published ? " *" : ""}
                  {!item.published && (
                    <span className="block text-text-muted">{t("blueprints.onlyDraft")}</span>
                  )}
                  {item.description && (
                    <span className="block text-text-muted">{item.description}</span>
                  )}
                </TableCell>
                <TableCell>{display.getModulePlural(item.module)}</TableCell>
                <TableCell>{t("blueprints.standardLayout")}</TableCell>
                <TableCell>
                  {display.getFieldLabel(item.module, {
                    apiName: item.field,
                    label: fieldLabels[item.id] ?? item.field,
                  })}
                  {item.pipeline && <span className="block text-text-muted">{item.pipeline}</span>}
                </TableCell>
                <TableCell>{item.records}</TableCell>
                <TableCell>
                  {item.updatedBy ? (
                    <>
                      {formatDateTime(item.updatedAt, format)}
                      <span className="block text-text-muted">
                        {users.find(({ id }) => id === item.updatedBy)?.name ??
                          t("automation.unknown")}
                      </span>
                    </>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell>
                  <Switch
                    hideLabel
                    label={t("blueprints.activate", { name })}
                    isSelected={item.enabled}
                    isDisabled={busy || !item.published}
                    onChange={(enabled) => toggle(item, enabled)}
                  />
                </TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    {order ? (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          isDisabled={index === 0}
                          aria-label={t("blueprints.moveUp", { name })}
                          onPress={() => move(index, index - 1)}
                        >
                          ↑
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          isDisabled={index === shown.length - 1}
                          aria-label={t("blueprints.moveDown", { name })}
                          onPress={() => move(index, index + 1)}
                        >
                          ↓
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          isDisabled={busy}
                          aria-label={t("blueprints.copyNamed", { name })}
                          onPress={() =>
                            run(() =>
                              copyBlueprint(orgSlug, item.id, t("automation.copyOf", { name })),
                            )
                          }
                        >
                          {t("blueprints.copy")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          isDisabled={busy}
                          aria-label={t("blueprints.deleteNamed", { name })}
                          onPress={() => setDeleting(item)}
                        >
                          {t("automation.delete")}
                        </Button>
                      </>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {shown.some((item) => item.draft && item.published) && (
        <p className="text-sm text-text-muted">{t("blueprints.draftNote")}</p>
      )}
    </div>
  );

  return (
    <section
      aria-label={t("blueprints.title")}
      className="min-h-screen space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <h2 className="text-xl font-semibold text-text">{t("blueprints.title")}</h2>
      <p className="text-md text-text-muted">{t("blueprints.intro")}</p>
      <Problem result={result} />
      <Tabs>
        <TabList aria-label={t("blueprints.title")}>
          <Tab id="list">{t("blueprints.title")}</Tab>
          <Tab id="filters">{t("blueprints.filters")}</Tab>
          <Tab id="usage">{t("blueprints.usage.title")}</Tab>
        </TabList>
        <TabPanel id="list">{list}</TabPanel>
        <TabPanel id="filters">
          <RecordFilters orgSlug={orgSlug} blueprints={blueprints} />
        </TabPanel>
        <TabPanel id="usage">
          <UsageReports orgSlug={orgSlug} usage={usage} runs={runs} />
        </TabPanel>
      </Tabs>
      {creating && (
        <CreateDialog orgSlug={orgSlug} choices={choices} onClose={() => setCreating(false)} />
      )}
      {deleting && (
        <ConfirmDialog
          tone="danger"
          isOpen
          title={t("blueprints.deleteTitle")}
          message={t("blueprints.deleteText", { name: deleting.name, count: deleting.records })}
          confirmLabel={t("automation.delete")}
          cancelLabel={t("automation.cancel")}
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          onConfirm={() => run(() => deleteBlueprint(orgSlug, deleting.id))}
        />
      )}
      {stopping && (
        <ConfirmDialog
          isOpen
          title={t("blueprints.stopTitle", { name: stopping.name })}
          message={t("blueprints.stopText", { count: stopping.records })}
          confirmLabel={t("blueprints.stop")}
          cancelLabel={t("automation.cancel")}
          details={
            <RecordsChoice
              legend={t("blueprints.insideRecords")}
              value={existing}
              options={[
                { id: "keep", label: t("blueprints.letFinish") },
                { id: "release", label: t("blueprints.letOut") },
              ]}
              onChange={setExisting}
            />
          }
          onOpenChange={(open) => {
            if (!open) setStopping(null);
          }}
          onConfirm={() => run(() => setBlueprintEnabled(orgSlug, stopping.id, false, existing))}
        />
      )}
    </section>
  );
}
