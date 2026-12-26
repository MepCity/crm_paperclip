"use client";

import { formatDateTime } from "@crm/core/format";
import { FUNCTION_LIMITS, functionLimits } from "@crm/core/functions/limits";
import type {
  FunctionCode,
  FunctionRun,
  FunctionRunSummary,
  FunctionUse,
  FunctionVersion,
  StoredFunction,
} from "@crm/core/functions/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import type { Named } from "@/modules/automation-rules/types";
import { buttonsPath } from "@/modules/custom-actions/buttons-screen";
import {
  loadFunctionRuns,
  loadFunctionVersion,
  loadFunctionVersions,
  restoreFunction,
  saveFunctionCode,
  testFunction,
} from "./actions";
import { type ArgumentDraft, ArgumentsPanel } from "./arguments";
import { CodeEditor } from "./code-editor";
import { DetailsDialog } from "./details-dialog";
import type { Result } from "./result";
import { RunOutput, RunTable } from "./runs";
import { DialogFrame, LANGUAGE, NO_ANSWER, panelClass, Refusal } from "./shared";
import { ArgumentValue } from "./value-input";

const HELP = [
  ["get", 'crm.get("Leads", id)'],
  [
    "search",
    'crm.search("Leads", { where: [{ field: "City", comparator: "equal", value: "İzmir" }], page: 1 })',
  ],
  ["create", 'crm.create("Tasks", { Subject: "…" })'],
  ["update", 'crm.update("Leads", id, { City: "…" })'],
  ["related", 'crm.related("Accounts", id, "Contacts", { fields: ["Full_Name"], perPage: 200 })'],
  ["users", "crm.users()"],
  ["call", 'crm.call("Api_Name", { city: "İzmir" })'],
  ["variable", 'crm.getVariable("Api_Name"), crm.setVariable("Api_Name", value)'],
  ["query", 'crm.query("Api_Name", { city: "İzmir" }).records'],
  [
    "invokeUrl",
    'crm.invokeUrl({ connection: "Api_Name", url: "https://…", type: "GET", parameters: {} }).body',
  ],
  [
    "raiseSignal",
    'crm.raiseSignal({ signal_namespace: "shop.order", id: contactId, subject: "…", message: "…" })',
  ],
  ["log", "log(value)"],
  ["context", "context.user, context.now, context.today, context.timeZone, context.record"],
] as const;

function RunDialog({
  list,
  modules,
  onClose,
  onRun,
}: {
  list: readonly ArgumentDraft[];
  modules: readonly string[];
  onClose: () => void;
  onRun: (values: Record<string, unknown>) => void;
}) {
  const t = useUiTranslations();
  const [values, setValues] = useState<Record<string, unknown>>(() =>
    Object.fromEntries(list.map(({ name, value }) => [name, value])),
  );
  return (
    <DialogFrame title={t("functions.runTitle")} onClose={onClose}>
      <p className="text-md text-text">{t("functions.runWarning")}</p>
      {list.map(({ key, name, type }) => (
        <ArgumentValue
          key={key}
          label={`${name} (${t(`functions.types.${type}`)})`}
          type={type}
          value={values[name]}
          modules={modules}
          onChange={(value) => setValues({ ...values, [name]: value })}
        />
      ))}
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onPress={onClose}>
          {t("functions.cancel")}
        </Button>
        <Button onPress={() => onRun(values)}>{t("functions.run")}</Button>
      </div>
    </DialogFrame>
  );
}

export function Versions({
  versions,
  current,
  users,
  onView,
  onRestore,
}: {
  versions: readonly FunctionVersion[];
  current: number;
  users: readonly Named[];
  onView: (version: number) => void;
  onRestore: (version: number) => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  return (
    <section aria-label={t("functions.versions")} className="space-y-3">
      <h3 className="text-lg font-semibold text-text">{t("functions.versions")}</h3>
      <p className="text-sm text-text-muted">{t("functions.versionsHint")}</p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("functions.version")}</TableHead>
            <TableHead>{t("functions.modified")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("functions.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {versions.map(({ version, savedAt, savedBy, restoredFrom }) => (
            <TableRow key={version}>
              <TableCell>
                {version} {version === current && <Badge>{t("functions.current")}</Badge>}
                {restoredFrom !== null && (
                  <span className="block text-sm text-text-muted">
                    {t("functions.restoredFrom", { version: restoredFrom })}
                  </span>
                )}
              </TableCell>
              <TableCell>
                {t("functions.by", {
                  time: formatDateTime(savedAt, format),
                  name: users.find(({ id }) => id === savedBy)?.name ?? t("functions.unknown"),
                })}
              </TableCell>
              <TableCell>
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("functions.viewOf", { version })}
                    onPress={() => onView(version)}
                  >
                    {t("functions.view")}
                  </Button>
                  {version !== current && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("functions.restoreOf", { version })}
                      onPress={() => onRestore(version)}
                    >
                      {t("functions.restore")}
                    </Button>
                  )}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

const drafts = (fn: FunctionCode): ArgumentDraft[] =>
  fn.arguments.map((item, index) => ({ ...item, key: `${index}:${item.name}` }));
const plain = (list: readonly ArgumentDraft[]) =>
  list.map(({ name, type, value }) => ({
    name: name.trim(),
    type,
    // The server checks what the form holds.
    value: value as FunctionCode["arguments"][number]["value"],
  }));

/** Where the page of whatever starts a function is. */
const USE_PATH = {
  schedule: "schedules",
  workflow: "workflow-rules",
  circuit: "circuits",
  kiosk: "kiosk",
} as const;

export function FunctionEditor({
  orgSlug,
  stored,
  uses,
  runs: firstRuns,
  versions: firstVersions,
  users,
  modules,
}: {
  orgSlug: string;
  stored: StoredFunction;
  uses: readonly FunctionUse[];
  runs: readonly FunctionRunSummary[];
  versions: readonly FunctionVersion[];
  users: readonly Named[];
  /** Names of the modules a record argument can be of. */
  modules: readonly string[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [fn, setFn] = useState(stored);
  const [code, setCode] = useState(stored.code);
  const [list, setList] = useState(() => drafts(stored));
  const [runs, setRuns] = useState(firstRuns);
  const [versions, setVersions] = useState(firstVersions);
  const [busy, setBusy] = useState<"save" | "run" | null>(null);
  const [saved, setSaved] = useState<Result<StoredFunction> | null>(null);
  const [tested, setTested] = useState<Result<FunctionRun> | null>(null);
  const [dialog, setDialog] = useState<"run" | "details" | null>(null);
  const [restoring, setRestoring] = useState<number | null>(null);
  const [viewed, setViewed] = useState<{ version: number; result: Result<FunctionCode> } | null>(
    null,
  );
  const input = { code, arguments: plain(list) };
  const [changed, keep] = useChanged(input);
  const unsaved = useUnsavedChanges(changed);
  const settings = `/crm/${orgSlug}/settings`;
  const scheduled = fn.category === "schedule";
  const limits = functionLimits(scheduled ? "schedule" : "test");

  const refreshRuns = async () => {
    const next = await loadFunctionRuns(orgSlug, { functionId: fn.id }).catch(() => NO_ANSWER);
    if (next.ok) setRuns(next.value);
  };
  const store = async (work: Promise<Result<StoredFunction>>, take: boolean) => {
    setBusy("save");
    const result = await work.catch(() => NO_ANSWER);
    setSaved(result);
    if (result.ok) {
      setFn(result.value);
      if (take) {
        setCode(result.value.code);
        setList(drafts(result.value));
      }
      keep({ code: result.value.code, arguments: plain(drafts(result.value)) });
      const next = await loadFunctionVersions(orgSlug, fn.id).catch(() => NO_ANSWER);
      if (next.ok) setVersions(next.value);
    }
    setBusy(null);
  };
  const place = (path: string) => {
    const [part, index] = path.split(".");
    if (part === "code") return t("functions.code");
    if (part === "values") return index;
    if (part !== "arguments") return undefined;
    return index === undefined
      ? t("functions.arguments")
      : t("functions.argument", { count: Number(index) + 1 });
  };
  const run = tested?.ok ? tested.value : null;
  return (
    <section aria-label={fn.name} className={panelClass}>
      {unsaved.dialog}
      <Link href={`${settings}/functions`}>{t("functions.back")}</Link>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 grow">
          <h2 className="text-xl font-semibold text-text">{fn.name}</h2>
          <p className="text-sm text-text-muted">
            <span className="font-mono">{fn.apiName}</span> ·{" "}
            {t(`functions.categories.${fn.category}`)} · {LANGUAGE} ·{" "}
            {t("functions.versionNow", { version: fn.version })}
          </p>
          {fn.description && <p className="text-md text-text">{fn.description}</p>}
        </div>
        <Button variant="secondary" onPress={() => setDialog("details")}>
          {t("functions.details")}
        </Button>
        <Button
          variant="secondary"
          isPending={busy === "run"}
          isDisabled={busy !== null}
          onPress={() => setDialog("run")}
        >
          {t("functions.run")}
        </Button>
        <Button
          isPending={busy === "save"}
          isDisabled={busy !== null || !changed}
          onPress={() => store(saveFunctionCode(orgSlug, fn.id, input, fn.revision), false)}
        >
          {t("functions.save")}
        </Button>
      </div>
      <Refusal result={saved} place={place} />
      {saved?.ok && !changed && (
        <p role="status" className="text-sm text-text">
          {t("functions.saved", { version: fn.version })}
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <CodeEditor value={code} badLine={run?.line} onChange={setCode} />
          <section aria-label={t("functions.console")} className="space-y-3">
            <h3 className="text-lg font-semibold text-text">{t("functions.console")}</h3>
            <div aria-live="polite" className="space-y-3">
              <Refusal result={tested} place={place} />
              {busy === "run" ? (
                <p>{t("functions.running")}</p>
              ) : run ? (
                <RunOutput run={run} />
              ) : (
                !tested && <p className="text-sm text-text-muted">{t("functions.consoleEmpty")}</p>
              )}
            </div>
          </section>
        </div>
        <div className="space-y-6">
          <ArgumentsPanel list={list} modules={modules} onChange={setList} />
          <section aria-label={t("functions.help")} className="space-y-2 text-sm">
            <h3 className="text-lg font-semibold text-text">{t("functions.help")}</h3>
            <p className="text-text-muted">{t("functions.helpText")}</p>
            <dl className="space-y-2">
              {HELP.map(([id, sample]) => (
                <div key={id}>
                  <dt className="break-words font-mono text-text">{sample}</dt>
                  <dd className="text-text-muted">{t(`functions.helpItems.${id}`)}</dd>
                </div>
              ))}
            </dl>
            <p className="text-text-muted">{t("functions.rights")}</p>
            <p className="text-text-muted">
              {t("functions.limits", {
                duration: scheduled
                  ? t("functions.limitMinutes", { count: limits.totalMs / 60_000 })
                  : t("functions.limitSeconds", { count: limits.totalMs / 1000 }),
                seconds: limits.computeMs / 1000,
                memory: limits.memoryBytes / 1024 ** 2,
                calls: limits.calls,
              })}
            </p>
            {scheduled && (
              <p className="text-text-muted">
                {t("functions.scheduleTestLimits", {
                  seconds: FUNCTION_LIMITS.totalMs / 1000,
                  compute: FUNCTION_LIMITS.computeMs / 1000,
                  memory: FUNCTION_LIMITS.memoryBytes / 1024 ** 2,
                  calls: FUNCTION_LIMITS.calls,
                })}
              </p>
            )}
          </section>
          <section aria-label={t("functions.uses")} className="space-y-2 text-sm">
            <h3 className="text-lg font-semibold text-text">{t("functions.uses")}</h3>
            {uses.length ? (
              <ul className="space-y-1">
                {uses.map(({ kind, id, name, module }) => (
                  <li key={`${kind}:${id}`}>
                    <span className="text-text-muted">
                      {t(
                        kind === "action"
                          ? "automation.kind.saved"
                          : `functions.sources.${kind === "workflow" ? "automation" : kind}`,
                      )}
                      :{" "}
                    </span>
                    <Link
                      href={
                        kind === "button"
                          ? `${buttonsPath(orgSlug, module ?? "")}/${id}`
                          : `${settings}/${kind === "action" ? "actions/functions" : `${USE_PATH[kind]}/${id}`}`
                      }
                    >
                      {name}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-text-muted">{t("functions.usesNone")}</p>
            )}
          </section>
        </div>
      </div>
      <section aria-label={t("functions.history")} className="space-y-3">
        <div className="flex items-center gap-4">
          <h3 className="text-lg font-semibold text-text">{t("functions.history")}</h3>
          <Button variant="secondary" size="sm" onPress={refreshRuns}>
            {t("functions.refresh")}
          </Button>
        </div>
        <RunTable orgSlug={orgSlug} runs={runs} users={users} empty={t("functions.historyEmpty")} />
      </section>
      <Versions
        versions={versions}
        current={fn.version}
        users={users}
        onRestore={setRestoring}
        onView={async (version) =>
          setViewed({
            version,
            result: await loadFunctionVersion(orgSlug, fn.id, version).catch(() => NO_ANSWER),
          })
        }
      />
      {dialog === "run" && (
        <RunDialog
          list={list.filter(({ name }) => name.trim())}
          modules={modules}
          onClose={() => setDialog(null)}
          onRun={async (values) => {
            setDialog(null);
            setBusy("run");
            setTested(await testFunction(orgSlug, fn.id, input, values).catch(() => NO_ANSWER));
            setBusy(null);
            await refreshRuns();
          }}
        />
      )}
      {dialog === "details" && (
        <DetailsDialog
          orgSlug={orgSlug}
          existing={fn}
          used={uses.length > 0}
          onClose={() => setDialog(null)}
          onSaved={(next) => {
            setFn(next);
            setDialog(null);
            router.refresh();
          }}
        />
      )}
      {viewed && (
        <DialogFrame
          title={t("functions.versionCode", { version: viewed.version })}
          onClose={() => setViewed(null)}
        >
          <Refusal result={viewed.result} />
          {viewed.result.ok && (
            <pre className="max-h-96 overflow-auto rounded-md bg-surface-hover p-3 font-mono text-sm text-text">
              {viewed.result.value.code}
            </pre>
          )}
          <div className="flex justify-end">
            <Button variant="secondary" onPress={() => setViewed(null)}>
              {t("functions.close")}
            </Button>
          </div>
        </DialogFrame>
      )}
      <ConfirmDialog
        title={t("functions.restoreTitle", { version: restoring ?? 0 })}
        message={t("functions.restoreText")}
        confirmLabel={t("functions.restore")}
        cancelLabel={t("functions.cancel")}
        isOpen={restoring !== null}
        onOpenChange={(open) => {
          if (!open) setRestoring(null);
        }}
        onConfirm={async () => {
          if (restoring !== null)
            await store(restoreFunction(orgSlug, fn.id, restoring, fn.revision), true);
        }}
      />
    </section>
  );
}
