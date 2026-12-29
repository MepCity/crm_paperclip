"use client";

import { isAppError } from "@crm/core/errors";
import { formatDateTime, formatNumber } from "@crm/core/format";
import type { ModuleApiName } from "@crm/core/records";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Spinner } from "@/components/ui/spinner";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { moduleRecordPath, moduleTabPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { DialogFrame } from "@/modules/documents/document-dialogs";
import { ScheduleDialog } from "@/modules/emails/schedule-dialog";
import { CreateMassMailDialog } from "./create-dialog";
import {
  createMassMailPort,
  type MassMailItem,
  type MassMailPort,
  type RecipientRow,
} from "./port";

const TABS = ["scheduled", "sent", "stopped"] as const;
const EMPTY = { scheduled: "emptyScheduled", sent: "emptySent", stopped: "emptyStopped" } as const;
const tabOf = ({ status }: MassMailItem) => (status === "sending" ? "scheduled" : status);
const REFRESH_MS = 4_000;

/** The mass e-mails of a module: what is planned, what was sent and what stopped. */
export function MassMailScreen({
  orgSlug,
  module,
  plural,
  port: given,
}: {
  orgSlug: string;
  module: ModuleApiName;
  /** The built-in plural name. */
  plural: string;
  port?: MassMailPort;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const port = useMemo(
    () => given ?? createMassMailPort(orgSlug, module),
    [given, orgSlug, module],
  );
  const [state, setState] = useState<Awaited<ReturnType<MassMailPort["list"]>> | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<{ kind: "results" | "time" | "delete"; mail: MassMailItem }>();
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setState(await port.list());
      setError("");
    } catch (failure) {
      setError(isAppError(failure) ? failure.message : t("massMail.screen.loadFailed"));
    }
  }, [port, t]);
  useEffect(() => void load(), [load]);
  // While something is on its way the numbers move by themselves.
  const isMoving = state?.data.some(
    ({ status, counts, scheduledAt }) =>
      status === "sending" ||
      (status === "sent" && counts.queued > 0) ||
      (status === "scheduled" && Date.parse(scheduledAt) <= Date.now()),
  );
  useEffect(() => {
    if (!isMoving) return;
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [isMoving, load]);

  async function change(mail: MassMailItem, action: "stop" | "start") {
    try {
      await port.change(mail.id, { action });
    } catch (failure) {
      toast({
        variant: "danger",
        title: isAppError(failure) ? failure.message : t("massMail.screen.failed"),
      });
    }
    await load();
  }
  const number = (value: number) => formatNumber(value, format);
  const close = () => setOpen(undefined);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-auto bg-bg p-6 text-text">
      <div className="flex flex-wrap items-center gap-3">
        <Link href={moduleTabPath(orgSlug, module)} aria-label={t("common.actions.back")}>
          <Icons.arrowLeft className="h-4 w-4" aria-hidden />
        </Link>
        <h1 className="text-xl font-bold text-text-strong">
          {t("massMail.screen.title", { module: display.getModulePlural(module, plural) })}
        </h1>
        {state ? (
          <span className="ml-auto text-sm text-text-muted">
            {t("massMail.screen.left", { count: number(state.left) })}
          </span>
        ) : null}
        <Button className={state ? "" : "ml-auto"} onPress={() => setCreating(true)}>
          {t("massMail.create.title")}
        </Button>
      </div>
      {error ? (
        <div className="space-y-3">
          <p role="alert" className="text-danger">
            {error}
          </p>
          <Button variant="secondary" onPress={() => void load()}>
            {t("modules.assignment.retry")}
          </Button>
        </div>
      ) : null}
      {state?.sending === "closed" ? (
        <p role="note" className="text-danger">
          {t("serverErrors.messages.mailSendingClosed")}
        </p>
      ) : null}
      {!state && !error ? <Spinner /> : null}
      {state ? (
        <Tabs className="rounded-lg border border-border bg-surface p-5">
          <TabList aria-label={t("records.chrome.massEmail")}>
            {TABS.map((tab) => (
              <Tab key={tab} id={tab}>
                {t(`massMail.screen.${tab}`)} (
                {number(state.data.filter((mail) => tabOf(mail) === tab).length)})
              </Tab>
            ))}
          </TabList>
          {TABS.map((tab) => {
            const rows = state.data.filter((mail) => tabOf(mail) === tab);
            return (
              <TabPanel key={tab} id={tab}>
                {rows.length ? (
                  <MailTable
                    rows={rows}
                    onAction={(action, mail) => {
                      if (action === "stop" || action === "start") return void change(mail, action);
                      setDeleteError(null);
                      setOpen({ kind: action, mail });
                    }}
                  />
                ) : (
                  <p className="py-6 text-text-muted">{t(`massMail.screen.${EMPTY[tab]}`)}</p>
                )}
              </TabPanel>
            );
          })}
        </Tabs>
      ) : null}
      {creating ? (
        <CreateMassMailDialog
          orgSlug={orgSlug}
          module={module}
          plural={plural}
          onClose={() => setCreating(false)}
          onCreated={(message) => {
            setCreating(false);
            toast({ variant: "success", title: message });
            void load();
          }}
        />
      ) : null}
      {open?.kind === "results" ? (
        <ResultsDialog
          orgSlug={orgSlug}
          module={module}
          mail={open.mail}
          port={port}
          onClose={close}
        />
      ) : null}
      {open?.kind === "time" ? (
        <ScheduleDialog
          title={t("massMail.screen.changeTime")}
          confirmLabel={t("common.actions.save")}
          at={open.mail.scheduledAt}
          onClose={close}
          onSchedule={async (scheduledAt) => {
            await port.change(open.mail.id, { scheduledAt });
            close();
            await load();
          }}
        />
      ) : null}
      {open?.kind === "delete" ? (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("massMail.screen.deleteTitle")}
          message={t("massMail.screen.deleteMessage")}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          errorMessage={deleteError}
          onOpenChange={(shown) => !shown && close()}
          onConfirm={async () => {
            try {
              await port.remove(open.mail.id);
              close();
              await load();
            } catch (failure) {
              setDeleteError(isAppError(failure) ? failure.message : t("massMail.screen.failed"));
            }
          }}
        />
      ) : null}
    </div>
  );
}

type RowAction = "results" | "time" | "delete" | "stop" | "start";

function MailTable({
  rows,
  onAction,
}: {
  rows: readonly MassMailItem[];
  onAction: (action: RowAction, mail: MassMailItem) => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const number = (value: number) => formatNumber(value, format);
  const actionsOf = (mail: MassMailItem): [RowAction, MessageKey, MessageKey][] =>
    [
      ...(mail.counts.total
        ? ([["results", "massMail.screen.results", "massMail.screen.resultsOf"]] as const)
        : []),
      ...(mail.isMine && (mail.status === "scheduled" || mail.status === "sending")
        ? ([["stop", "massMail.screen.stop", "massMail.screen.stopOf"]] as const)
        : []),
      ...(mail.isMine && mail.status === "stopped"
        ? ([["start", "massMail.screen.start", "massMail.screen.startOf"]] as const)
        : []),
      ...(mail.isMine && !mail.startedAt
        ? ([["time", "massMail.screen.changeTimeAction", "massMail.screen.timeOf"]] as const)
        : []),
      ...(mail.canDelete && mail.status !== "sending"
        ? ([["delete", "common.actions.delete", "massMail.screen.deleteOf"]] as const)
        : []),
    ].map(([action, label, name]) => [action, label, name]);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-md">
        <thead className="border-b border-border">
          <tr>
            {(["template", "to", "time", "createdBy", "result"] as const).map((name) => (
              <th key={name} className="p-3 font-semibold">
                {t(`massMail.screen.${name}`)}
              </th>
            ))}
            <th className="p-3">
              <span className="sr-only">{t("massMail.screen.actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((mail) => (
            <tr key={mail.id} className="border-b border-border align-top last:border-0">
              <td className="p-3">{mail.templateName}</td>
              <td className="p-3">
                {mail.isList
                  ? mail.listName
                  : t("massMail.screen.chosen", { count: mail.counts.total })}
              </td>
              <td className="whitespace-nowrap p-3">
                {formatDateTime(mail.finishedAt ?? mail.startedAt ?? mail.scheduledAt, format)}
              </td>
              <td className="p-3">{mail.createdBy || t("massMail.links.formerMember")}</td>
              <td className="p-3">
                {mail.status === "sending" ? <p>{t("massMail.screen.sendingNow")}</p> : null}
                {mail.status === "stopped" ? (
                  <p>{t(`massMail.stops.${mail.stopReason ?? "person"}`)}</p>
                ) : null}
                {mail.startedAt ? (
                  <p>
                    {t("massMail.screen.progress", {
                      sent: number(mail.counts.sent),
                      queued: number(mail.counts.queued + mail.counts.waiting),
                      notSent: number(mail.counts.notSent),
                      skipped: number(mail.counts.skipped),
                    })}
                  </p>
                ) : mail.isList && mail.status === "scheduled" ? (
                  <p className="text-text-muted">{t("massMail.screen.plannedList")}</p>
                ) : null}
              </td>
              <td className="p-3">
                <div className="flex flex-wrap justify-end gap-1">
                  {actionsOf(mail).map(([action, label, name]) => (
                    <Button
                      key={action}
                      variant="ghost"
                      size="sm"
                      aria-label={t(name, { name: mail.templateName })}
                      onPress={() => onAction(action, mail)}
                    >
                      {t(label)}
                    </Button>
                  ))}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const REASONS = new Set([
  ...["opted_out", "no_address", "restricted", "not_visible", "locked", "test_only", "limit"],
  ...["same_address", "refused", "not_connected", "mailbox_disconnected", "processing_stopped"],
  ...[
    "delivery_unknown",
    "mail_sending_closed",
    "mail_sending_changed",
    "recipient_not_allowed",
    "member_removed",
    "sender_address_changed",
    "sender_choice_disabled",
    "organization_sender_deleted",
    "organization_sender_forbidden",
  ],
]);

function ResultsDialog({
  orgSlug,
  module,
  mail,
  port,
  onClose,
}: {
  orgSlug: string;
  module: ModuleApiName;
  mail: MassMailItem;
  port: Pick<MassMailPort, "recipients">;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [rows, setRows] = useState<readonly RecipientRow[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const read = useCallback(
    async (after: number) => {
      setPending(true);
      try {
        const page = await port.recipients(mail.id, after);
        setRows((known) => (after ? [...(known ?? []), ...page.data] : page.data));
        setNext(page.next);
        setFailed(false);
      } catch {
        setFailed(true);
      }
      setPending(false);
    },
    [port, mail.id],
  );
  useEffect(() => void read(0), [read]);
  return (
    <DialogFrame
      title={t("massMail.screen.resultsOf", { name: mail.templateName })}
      wide
      onClose={onClose}
    >
      <div className="min-h-0 space-y-3 overflow-auto">
        {!rows && !failed ? <Spinner /> : null}
        {rows ? (
          <table className="w-full text-left text-md">
            <thead className="border-b border-border">
              <tr>
                <th className="p-2 font-semibold">{t("massMail.results.record")}</th>
                <th className="p-2 font-semibold">{t("massMail.results.state")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ position, record, state, reason }) => (
                <tr key={position} className="border-b border-border last:border-0">
                  <td className="p-2">
                    {record ? (
                      <Link href={moduleRecordPath(orgSlug, module, record.id)}>
                        {record.name || record.id}
                      </Link>
                    ) : (
                      <span className="text-text-muted">{t("massMail.results.hidden")}</span>
                    )}
                  </td>
                  <td className="p-2">
                    {t(`massMail.results.${state}`)}
                    {reason && (state === "skipped" || state === "not_sent")
                      ? `: ${t(`massMail.reasons.${REASONS.has(reason) ? reason : "other"}` as MessageKey)}`
                      : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {failed ? (
          <p role="alert" className="text-danger">
            {t("massMail.results.loadFailed")}
          </p>
        ) : null}
        {next !== null ? (
          <Button variant="secondary" isPending={pending} onPress={() => void read(next)}>
            {t("massMail.results.more")}
          </Button>
        ) : null}
      </div>
      <div className="flex justify-end">
        <Button variant="secondary" onPress={onClose}>
          {t("common.actions.close")}
        </Button>
      </div>
    </DialogFrame>
  );
}
