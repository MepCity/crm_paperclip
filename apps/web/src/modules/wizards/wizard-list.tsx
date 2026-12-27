"use client";

import type { AutomationRun } from "@crm/core/automation/model";
import { formatDateTime } from "@crm/core/format";
import type { WizardRow } from "@crm/core/wizards";
import { WIZARD_MODULES } from "@crm/core/wizards/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SettingsListSearch } from "@/components/settings/list-search";
import { SettingsStartFeatures } from "@/components/settings/start-features";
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
import { accessNames } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { Choice } from "@/modules/automation-rules/controls";
import { ExecutionLog } from "@/modules/automation-rules/execution-log";
import type { Named } from "@/modules/automation-rules/types";
import {
  copyWizard,
  deleteWizard,
  loadWizardRuns,
  setDefaultWizard,
  setWizardEnabled,
} from "./actions";
import { Problem } from "./controls";
import { CreateDialog } from "./create-dialog";
import type { WizardResult } from "./types";

const CARDS = ["Simple", "Decide", "Easy"] as const;

export function WizardList({
  orgSlug,
  wizards,
  profiles,
  defaults,
  runs,
  users,
}: {
  orgSlug: string;
  wizards: readonly WizardRow[];
  profiles: readonly Named[];
  /** The wizard a profile starts with, by module and profile. */
  defaults: Readonly<Record<string, Readonly<Record<string, string>>>>;
  runs: readonly AutomationRun[];
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(WIZARD_MODULES);
  const [module, setModule] = useState("");
  const [status, setStatus] = useState<"" | "on" | "off">("");
  const [search, setSearch] = useState("");
  const [defaultsModule, setDefaultsModule] = useState<string>(wizards[0]?.module ?? "Leads");
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<WizardRow | null>(null);
  const [stopping, setStopping] = useState<WizardRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<WizardResult<unknown> | null>(null);
  const base = `/crm/${orgSlug}/settings/wizard`;

  const run = async (work: () => Promise<WizardResult>, done = "") => {
    setBusy(true);
    setResult(null);
    setMessage("");
    const outcome = await work().catch(
      (): WizardResult => ({ ok: false, message: t("common.error") }),
    );
    setBusy(false);
    setResult(outcome);
    if (outcome.ok) setMessage(done);
    // A refused change may mean that the list is out of date.
    router.refresh();
  };
  const toggle = (item: WizardRow, enabled: boolean) => {
    if (!enabled && item.drafts > 0) setStopping(item);
    else void run(() => setWizardEnabled(orgSlug, item.id, enabled));
  };
  const shownProfiles = accessNames(profiles, t);
  const profileName = (id: string) => shownProfiles.find((profile) => profile.id === id)?.name;
  const wanted = search.trim().toLocaleLowerCase("tr");
  const shown = wizards.filter(
    (item) =>
      (!module || item.module === module) &&
      (!status || item.enabled === (status === "on")) &&
      (!wanted || item.name.toLocaleLowerCase("tr").includes(wanted)),
  );
  const moduleOptions = modules.map((id) => ({
    id: id as string,
    label: display.getModulePlural(id),
  }));

  const create = (
    <Button size="settings" onPress={() => setCreating(true)}>
      {t("wizards.create")}
    </Button>
  );

  const list = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <SettingsListSearch
          label={t("wizards.search")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Choice
          hideLabel
          label={t("wizards.filterModule")}
          value={module}
          options={[{ id: "", label: t("wizards.allModules") }, ...moduleOptions]}
          onChange={setModule}
        />
        <Choice
          hideLabel
          label={t("wizards.filterStatus")}
          value={status}
          options={[
            { id: "", label: t("wizards.allStatus") },
            { id: "on", label: t("wizards.on") },
            { id: "off", label: t("wizards.off") },
          ]}
          onChange={setStatus}
        />
        <div className="ms-auto">{create}</div>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("wizards.name")}</TableHead>
            <TableHead>{t("wizards.module")}</TableHead>
            <TableHead>{t("wizards.layout")}</TableHead>
            <TableHead>{t("wizards.access")}</TableHead>
            <TableHead>{t("wizards.modified")}</TableHead>
            <TableHead>{t("wizards.status")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("wizards.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={7} emptyMessage={t("wizards.none")}>
          {shown.map((item) => {
            const { id, name } = item;
            return (
              <TableRow key={id}>
                <TableCell>
                  <Link href={`${base}/${id}`}>{name}</Link>
                  {item.layoutGone && (
                    <span className="block text-danger">{t("wizards.goneLayout")}</span>
                  )}
                  {item.gone.length > 0 && (
                    <span className="block text-danger">
                      {t("wizards.goneFields", { fields: item.gone.join(", ") })}
                    </span>
                  )}
                </TableCell>
                <TableCell>{display.getModulePlural(item.module)}</TableCell>
                <TableCell>{t("wizards.standardLayout")}</TableCell>
                <TableCell>
                  {item.profiles.length
                    ? item.profiles.flatMap((one) => profileName(one) ?? []).join(", ") || "—"
                    : t("wizards.allProfiles")}
                </TableCell>
                <TableCell>
                  {formatDateTime(item.updatedAt, format)}
                  <span className="block text-text-muted">
                    {users.find((user) => user.id === item.updatedBy)?.name ?? t("wizards.unknown")}
                  </span>
                </TableCell>
                <TableCell>
                  <Switch
                    hideLabel
                    label={t("wizards.activate", { name })}
                    isSelected={item.enabled}
                    isDisabled={busy}
                    onChange={(enabled) => toggle(item, enabled)}
                  />
                </TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      isDisabled={busy}
                      aria-label={t("wizards.copyNamed", { name })}
                      onPress={() =>
                        run(
                          () => copyWizard(orgSlug, id, t("wizards.copyOf", { name })),
                          t("wizards.copied"),
                        )
                      }
                    >
                      {t("wizards.copy")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      isDisabled={busy}
                      aria-label={t("wizards.deleteNamed", { name })}
                      onPress={() => setDeleting(item)}
                    >
                      {t("wizards.delete")}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );

  const offered = wizards.filter((item) => item.module === defaultsModule && item.enabled);
  const defaultsTab = (
    <div className="space-y-4">
      <p className="text-md text-text-muted">{t("wizards.defaultsHint")}</p>
      <Choice
        label={t("wizards.module")}
        value={defaultsModule}
        options={moduleOptions}
        onChange={setDefaultsModule}
      />
      {offered.length === 0 && (
        <p className="text-md text-text-muted">{t("wizards.noneForModule")}</p>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("wizards.profile")}</TableHead>
            <TableHead>{t("wizards.defaults")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shownProfiles.map(({ id, name }) => {
            const mine = offered.filter(
              (item) => !item.profiles.length || item.profiles.includes(id),
            );
            const current = defaults[defaultsModule]?.[id];
            return (
              <TableRow key={id}>
                <TableCell>{name}</TableCell>
                <TableCell>
                  <Choice
                    hideLabel
                    label={t("wizards.defaultFor", { profile: name })}
                    // A default that was switched off is not offered; the standard form shows then.
                    value={mine.some((item) => item.id === current) ? (current ?? "") : ""}
                    options={[
                      { id: "", label: t("wizards.standardForm") },
                      ...mine.map((item) => ({ id: item.id, label: item.name })),
                    ]}
                    onChange={(next) =>
                      void run(
                        () => setDefaultWizard(orgSlug, defaultsModule, id, next || null),
                        t("wizards.defaultSaved"),
                      )
                    }
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );

  return (
    <section
      aria-label={t("wizards.title")}
      className="min-h-screen space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <h2 className="font-semibold text-text text-xl">{t("wizards.title")}</h2>
          <p className="text-md text-text-muted">{t("wizards.intro")}</p>
        </div>
      </div>
      <Problem result={result} />
      <p role="status" className="text-sm text-text">
        {message}
      </p>
      {wizards.length === 0 ? (
        <div className="space-y-6 py-10 text-center">
          <SettingsStartFeatures
            features={CARDS.map((card) => ({
              title: t(`wizards.card${card}`),
              description: t(`wizards.card${card}Text`),
            }))}
          />
          {create}
        </div>
      ) : (
        <Tabs>
          <TabList aria-label={t("wizards.title")}>
            <Tab id="list">{t("wizards.title")}</Tab>
            <Tab id="defaults">{t("wizards.defaults")}</Tab>
            <Tab id="runs">{t("wizards.runs")}</Tab>
          </TabList>
          <TabPanel id="list">{list}</TabPanel>
          <TabPanel id="defaults">
            <div className="mb-4 flex justify-end">{create}</div>
            {defaultsTab}
          </TabPanel>
          <TabPanel id="runs">
            <div className="mb-4 flex justify-end">{create}</div>
            <p className="mb-3 text-md text-text-muted">{t("wizards.runsHint")}</p>
            <ExecutionLog
              orgSlug={orgSlug}
              ruleId={null}
              initial={runs}
              reload={() => loadWizardRuns(orgSlug)}
            />
          </TabPanel>
        </Tabs>
      )}
      {creating && <CreateDialog orgSlug={orgSlug} onClose={() => setCreating(false)} />}
      {deleting && (
        <ConfirmDialog
          tone="danger"
          isOpen
          title={t("wizards.deleteTitle")}
          message={t("wizards.deleteText", { name: deleting.name, count: deleting.drafts })}
          confirmLabel={t("wizards.delete")}
          cancelLabel={t("wizards.cancel")}
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          onConfirm={() => run(() => deleteWizard(orgSlug, deleting.id))}
        />
      )}
      {stopping && (
        <ConfirmDialog
          tone="danger"
          isOpen
          title={t("wizards.offTitle")}
          message={t("wizards.offText", { name: stopping.name, count: stopping.drafts })}
          confirmLabel={t("wizards.switchOff")}
          cancelLabel={t("wizards.cancel")}
          onOpenChange={(open) => {
            if (!open) setStopping(null);
          }}
          onConfirm={() => run(() => setWizardEnabled(orgSlug, stopping.id, false))}
        />
      )}
    </section>
  );
}
