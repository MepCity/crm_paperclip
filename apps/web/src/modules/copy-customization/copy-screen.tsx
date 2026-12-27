"use client";

import { ENVIRONMENT_PAGES, LEFT_OUT_PAGES } from "@crm/core/configuration/kinds";
import {
  type FinishedTransfer,
  TRANSFER_LIMITS,
  type TransferOverview,
} from "@crm/core/copy-customization/model";
import { formatDateTime, formatNumber } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SettingsIllustration } from "@/components/ui/settings-illustration";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { useKindText } from "@/modules/sandbox/deployment-history";
import { usePageName } from "@/modules/sandbox/page-names";
import { type Answer, cancelCopy, checkKey, makeKey, receiveCopy, sendCopy } from "./actions";

const column = "flex min-w-0 flex-col gap-4";
const introduction = "items-center text-center";
const question = "text-(length:--text-settings-body) font-semibold text-text";
const STATUS = {
  waiting: "dataAdmin.copy.waiting",
  offered: "dataAdmin.copy.offered",
  done: "dataAdmin.copy.finished",
  cancelled: "dataAdmin.copy.cancelled",
  expired: "dataAdmin.copy.expired",
} as const;

/** Runs one step at a time and keeps what it said. */
function useStep() {
  const t = useUiTranslations();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function step<T>(work: Promise<Answer<T>>): Promise<({ status: "success" } & T) | null> {
    setBusy(true);
    setError(null);
    try {
      const result = await work;
      if (result.status === "success") return result;
      setError(Object.values(result.fieldErrors ?? {}).flat()[0] ?? result.message);
      return null;
    } catch {
      setError(t("common.error"));
      return null;
    } finally {
      setBusy(false);
      router.refresh();
    }
  }
  return { busy, error, setError, step };
}

function Problem({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="text-sm text-danger">
      {text}
    </p>
  ) : null;
}

function SendCard({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const pageName = usePageName();
  const { busy, error, setError, step } = useStep();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [receiver, setReceiver] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  async function check() {
    if (!key.trim()) return setError(t("dataAdmin.copy.keyMissing"));
    const found = await step(checkKey(orgSlug, key));
    if (found) setReceiver(found.name);
  }
  async function send() {
    const done = await step(sendCopy(orgSlug, key));
    setReceiver(null);
    if (!done) return;
    setSent(done.name);
    setKey("");
    setOpen(false);
  }
  return (
    <section className={`${column} ${open ? "items-start" : introduction}`}>
      {!open && <SettingsIllustration kind="copySend" />}
      <h3 className={question}>{t("dataAdmin.copy.sendQuestion")}</h3>
      {sent && (
        <p role="status" className="text-sm text-text">
          {t("dataAdmin.copy.sent", { name: sent })}
        </p>
      )}
      {open ? (
        <form
          noValidate
          className="flex w-full flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void check();
          }}
        >
          <p className="text-sm text-text-muted">{t("dataAdmin.copy.sendSteps")}</p>
          <TextField
            label={t("dataAdmin.copy.key")}
            autoComplete="off"
            maxLength={200}
            value={key}
            onChange={(value) => {
              setKey(value);
              setError(null);
            }}
          />
          <Problem text={error} />
          <div className="flex gap-3">
            <Button type="submit" isDisabled={busy}>
              {t("dataAdmin.copy.next")}
            </Button>
            <Button
              variant="secondary"
              isDisabled={busy}
              onPress={() => {
                setOpen(false);
                setKey("");
                setError(null);
              }}
            >
              {t("dataAdmin.copy.cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <Button
          onPress={() => {
            setSent(null);
            setOpen(true);
          }}
        >
          {t("dataAdmin.copy.send")}
        </Button>
      )}
      {receiver !== null && (
        <ConfirmDialog
          isOpen
          onOpenChange={(next) => !next && !busy && setReceiver(null)}
          title={t("dataAdmin.copy.proceedTitle", { name: receiver })}
          message={`${t("dataAdmin.copy.proceedText")} ${t("dataAdmin.copy.notCopied", {
            pages: [...LEFT_OUT_PAGES, ...ENVIRONMENT_PAGES].map(pageName).join(", "),
          })}`}
          confirmLabel={t("dataAdmin.copy.proceed")}
          cancelLabel={t("dataAdmin.copy.cancel")}
          onConfirm={send}
        />
      )}
    </section>
  );
}

function ReceiveCard({ orgSlug, overview }: { orgSlug: string; overview: TransferOverview }) {
  const t = useUiTranslations();
  const format = useFormat();
  const router = useRouter();
  const kindText = useKindText();
  const { busy, error, step } = useStep();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState<{ source: string; written: number } | null>(null);
  const { receipts, blockers, incoming } = overview;
  const source = incoming?.source ?? null;
  const time = (at: string) => formatDateTime(at, format);
  const blocked = blockers.modules.length > 0 || blockers.tooManyRecords;
  const showIntroduction = !open && !incoming;

  async function generate() {
    setDone(null);
    setCopied(false);
    const made = await step(makeKey(orgSlug));
    if (made) setKey(made.key);
  }
  async function cancel() {
    if (await step(cancelCopy(orgSlug))) setKey(null);
  }
  async function start() {
    if (!source) return;
    const result = await step(receiveCopy(orgSlug, source.sentAt));
    setAsking(false);
    if (!result) return;
    setKey(null);
    setOpen(false);
    setDone({ source: result.source, written: result.written });
  }
  return (
    <section className={`${column} ${showIntroduction ? introduction : "items-start"}`}>
      {showIntroduction && <SettingsIllustration kind="copyReceive" />}
      <h3 className={question}>{t("dataAdmin.copy.receiveQuestion")}</h3>
      <p className="text-sm text-text-muted">
        {t("dataAdmin.copy.receipts", { count: receipts, max: TRANSFER_LIMITS.receipts })}
      </p>
      {done && (
        <div role="status" className="space-y-1 text-sm text-text">
          <p>{t("dataAdmin.copy.done", { name: done.source, written: done.written })}</p>
          <p className="text-text-muted">{t("dataAdmin.copy.checkRules")}</p>
        </div>
      )}
      <Problem text={error} />
      {blocked && (
        <ul className="list-disc ps-5 text-sm text-warning">
          {blockers.modules.length > 0 && (
            <li>{t("dataAdmin.copy.blockedModules", { modules: blockers.modules.join(", ") })}</li>
          )}
          {blockers.tooManyRecords && (
            <li>
              {t("dataAdmin.copy.blockedRecords", {
                count: formatNumber(TRANSFER_LIMITS.records, format),
              })}
            </li>
          )}
        </ul>
      )}
      {incoming && source ? (
        <div className="space-y-3 text-sm text-text">
          <p>
            {t("dataAdmin.copy.arrived", {
              name: source.name,
              time: time(source.sentAt),
              end: time(incoming.expiresAt),
            })}
          </p>
          <p>
            {t("dataAdmin.copy.preview", {
              written: source.preview.written,
              deleted: source.preview.deleted,
            })}
          </p>
          {source.preview.leftOut.length > 0 && (
            <div>
              <p>{t("dataAdmin.copy.leftOutTitle")}</p>
              <ul className="list-disc ps-5 text-text-muted">
                {source.preview.leftOut.map((item) => (
                  <li key={`${item.kind}/${item.module}/${item.name}`}>
                    {`${kindText(item.kind)}: ${item.name}`}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-3">
            <Button isDisabled={busy || blocked} onPress={() => setAsking(true)}>
              {t("dataAdmin.copy.start")}
            </Button>
            <Button variant="secondary" isDisabled={busy} onPress={() => void cancel()}>
              {t("dataAdmin.copy.refuse")}
            </Button>
          </div>
        </div>
      ) : open || incoming ? (
        <div className="flex w-full flex-col gap-3 text-sm text-text">
          {key && incoming && (
            <>
              <p>{t("dataAdmin.copy.keyShown")}</p>
              <div className="flex items-end gap-3">
                <div className="min-w-0 flex-1">
                  <TextField label={t("dataAdmin.copy.key")} isReadOnly value={key} />
                </div>
                <Button
                  variant="secondary"
                  onPress={() =>
                    void navigator.clipboard.writeText(key).then(
                      () => setCopied(true),
                      () => setCopied(false),
                    )
                  }
                >
                  {t(copied ? "dataAdmin.copy.copied" : "dataAdmin.copy.copyKey")}
                </Button>
              </div>
            </>
          )}
          {incoming && (
            <p className="text-text-muted">
              {t("dataAdmin.copy.keyWaiting", { time: time(incoming.expiresAt) })}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <Button
              isDisabled={busy || receipts >= TRANSFER_LIMITS.receipts}
              onPress={() => void generate()}
            >
              {t(incoming ? "dataAdmin.copy.generateAgain" : "dataAdmin.copy.generate")}
            </Button>
            {incoming ? (
              <>
                <Button variant="secondary" isDisabled={busy} onPress={() => router.refresh()}>
                  {t("dataAdmin.copy.refresh")}
                </Button>
                <Button variant="secondary" isDisabled={busy} onPress={() => void cancel()}>
                  {t("dataAdmin.copy.withdraw")}
                </Button>
              </>
            ) : (
              <Button variant="secondary" onPress={() => setOpen(false)}>
                {t("dataAdmin.copy.close")}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <Button
          isDisabled={receipts >= TRANSFER_LIMITS.receipts}
          onPress={() => {
            setDone(null);
            setOpen(true);
          }}
        >
          {t("dataAdmin.copy.receive")}
        </Button>
      )}
      {source && (
        <ConfirmDialog
          isOpen={asking}
          tone="danger"
          onOpenChange={(next) => !busy && setAsking(next)}
          title={t("dataAdmin.copy.startTitle", { name: source.name })}
          message={t("dataAdmin.copy.startText")}
          confirmLabel={t("dataAdmin.copy.start")}
          cancelLabel={t("dataAdmin.copy.cancel")}
          onConfirm={start}
        />
      )}
    </section>
  );
}

function History({ history }: { history: readonly FinishedTransfer[] }) {
  const t = useUiTranslations();
  const format = useFormat();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("dataAdmin.copy.time")}</TableHead>
          <TableHead>{t("dataAdmin.copy.direction")}</TableHead>
          <TableHead>{t("dataAdmin.copy.partner")}</TableHead>
          <TableHead>{t("dataAdmin.copy.status")}</TableHead>
          <TableHead>{t("dataAdmin.copy.result")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody columnCount={5} emptyMessage={t("dataAdmin.copy.empty")}>
        {history.map((entry) => (
          <TableRow key={entry.id}>
            <TableCell>{formatDateTime(entry.at, format)}</TableCell>
            <TableCell>
              {t(
                entry.direction === "received"
                  ? "dataAdmin.copy.received"
                  : "dataAdmin.copy.sentTo",
              )}
            </TableCell>
            <TableCell>{entry.partner ?? "—"}</TableCell>
            <TableCell>{t(STATUS[entry.status])}</TableCell>
            <TableCell>
              {entry.result
                ? t("dataAdmin.copy.numbers", {
                    written: entry.result.written,
                    deleted: entry.result.deleted,
                  })
                : "—"}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function CopyScreen({ orgSlug, overview }: { orgSlug: string; overview: TransferOverview }) {
  const t = useUiTranslations();
  return (
    <section className="rounded-lg border border-border bg-surface shadow-xs">
      <Tabs>
        <TabList className="flex-wrap px-4" aria-label={t("dataAdmin.copy.title")}>
          <Tab id="copy">{t("dataAdmin.copy.tabCopy")}</Tab>
          <Tab id="history">{t("dataAdmin.copy.tabHistory")}</Tab>
        </TabList>
        <TabPanel id="copy" className="px-6 pb-6">
          <div className="grid gap-6 md:grid-cols-2">
            <SendCard orgSlug={orgSlug} />
            <ReceiveCard orgSlug={orgSlug} overview={overview} />
          </div>
        </TabPanel>
        <TabPanel id="history" className="px-6 pb-6">
          <History history={overview.history} />
        </TabPanel>
      </Tabs>
    </section>
  );
}
