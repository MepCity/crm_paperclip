"use client";

import {
  CLIENT_CODE_LIMITS,
  type ClientScript,
  type CodeVersion,
  EVENT_NAMES,
  type ScriptInput,
} from "@crm/core/client-code/model";
import { formatDateTime } from "@crm/core/format";
import { useState } from "react";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import type { Named } from "@/modules/automation-rules/types";
import { CodeEditor } from "@/modules/functions/code-editor";
import { Versions } from "@/modules/functions/function-editor";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER, panelClass, Refusal } from "@/modules/functions/shared";
import { loadScriptVersion, loadScriptVersions, restoreScript, saveScript } from "./actions";
import { ResourceChoice } from "./resource-choice";
import { ScriptDetails } from "./script-details";

const FORM_HELP = [
  ["field", 'page.field("City")'],
  ["set", 'page.field("City").set("İzmir")'],
  ["hide", ".hide() .show()"],
  ["require", ".require() .require(false)"],
  ["lock", ".lock() .lock(false)"],
  ["error", '.error("…") .error(null)'],
] as const;
const COMMON_HELP = [
  ["values", "page.values"],
  ["message", 'page.message("…", "warning")'],
  ["stop", 'page.stop("…")'],
  ["confirm", 'await page.confirm("…?")'],
  ["event", "event.name, event.field, event.value, event.oldValue"],
  ["crm", 'await crm.get("Leads", id), crm.search, crm.create, crm.update'],
  ["request", 'await crm.request({ url: "https://api.example.com/x", type: "GET" })'],
  ["log", "log(value)"],
] as const;
const DETAIL_HELP = [["hide", 'page.field("City").hide()']] as const;
const COMMAND_HELP = [["place", "page.path, page.module, page.recordId"]] as const;
const LIST_HELP = [["records", "page.view, page.records"]] as const;

const inputOf = (script: ScriptInput): ScriptInput => ({
  name: script.name,
  description: script.description,
  module: script.module,
  page: script.page,
  event: script.event,
  field: script.field,
  code: script.code,
  resourceIds: script.resourceIds,
});

export function ScriptEditor({
  orgSlug,
  stored,
  versions: firstVersions,
  users,
  resources,
}: {
  orgSlug: string;
  stored: ClientScript;
  versions: readonly CodeVersion[];
  users: readonly Named[];
  resources: readonly Named[];
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [script, setScript] = useState(stored);
  const [draft, setDraft] = useState(() => inputOf(stored));
  const [versions, setVersions] = useState(firstVersions);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Result<ClientScript> | null>(null);
  const [details, setDetails] = useState(false);
  const [restoring, setRestoring] = useState<number | null>(null);
  const [viewed, setViewed] = useState<{ version: number; result: Result<ScriptInput> } | null>(
    null,
  );
  const [changed, keep] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);

  const store = async (work: Promise<Result<ClientScript>>) => {
    setBusy(true);
    const result = await work.catch(() => NO_ANSWER);
    setSaved(result);
    if (result.ok) {
      const next = inputOf(result.value);
      setScript(result.value);
      setDraft(next);
      keep(next);
      const list = await loadScriptVersions(orgSlug, script.id).catch(() => NO_ANSWER);
      if (list.ok) setVersions(list.value);
    }
    setBusy(false);
  };
  const help = [
    ...(draft.page === "detail"
      ? DETAIL_HELP
      : draft.page === "list"
        ? LIST_HELP
        : draft.page === "command"
          ? COMMAND_HELP
          : FORM_HELP),
    ...COMMON_HELP.filter(
      ([id]) =>
        (id !== "values" || (draft.page !== "list" && draft.page !== "command")) &&
        ((id !== "stop" && id !== "event") || draft.page !== "command"),
    ),
  ];
  const failure = script.lastFailure;
  return (
    <section aria-label={script.name} className={panelClass}>
      {unsaved.dialog}
      <Link href={`/crm/${orgSlug}/settings/client-script`}>{t("clientCode.scripts.back")}</Link>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 grow">
          <h2 className="text-xl font-semibold text-text">{draft.name}</h2>
          <p className="text-sm text-text-muted">
            {draft.module && `${display.getModulePlural(draft.module)} · `}
            {t(`clientCode.pages.${draft.page}`)} · {EVENT_NAMES[draft.event]}
            {draft.field && ` (${draft.field})`} ·{" "}
            {t("functions.versionNow", { version: script.version })}
          </p>
          {draft.description && <p className="text-md text-text">{draft.description}</p>}
        </div>
        <Button variant="secondary" isDisabled={busy} onPress={() => setDetails(true)}>
          {t("functions.details")}
        </Button>
        <Button
          isPending={busy}
          isDisabled={busy || !changed}
          onPress={() => store(saveScript(orgSlug, draft, script))}
        >
          {t("functions.save")}
        </Button>
      </div>
      <Refusal
        result={saved}
        place={(path) =>
          path === "code"
            ? t("functions.code")
            : path.startsWith("resourceIds")
              ? t("clientCode.resources.title")
              : undefined
        }
      />
      {saved?.ok && !changed && (
        <p role="status" className="text-sm text-text">
          {t("functions.saved", { version: script.version })}
        </p>
      )}
      {!script.active && <Alert variant="info">{t("clientCode.scripts.inactive")}</Alert>}
      {failure && (
        <Alert variant="warning" title={t("clientCode.scripts.lastFailure")}>
          {formatDateTime(failure.at, format)}
          {": "}
          {t(`clientCode.failure.${failure.reason}`)} {failure.message}{" "}
          {failure.line ? t("clientCode.line", { line: failure.line }) : ""}
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <CodeEditor
            label={t("clientCode.scripts.codeLabel")}
            value={draft.code}
            badLine={failure?.line}
            onChange={(code) => setDraft({ ...draft, code })}
          />
          <Alert variant="info">{t("clientCode.scripts.readable")}</Alert>
        </div>
        <div className="space-y-6">
          <ResourceChoice
            resources={resources}
            chosen={draft.resourceIds}
            onChange={(resourceIds) => setDraft({ ...draft, resourceIds })}
          />
          <section aria-label={t("functions.help")} className="space-y-2 text-sm">
            <h3 className="text-lg font-semibold text-text">{t("functions.help")}</h3>
            <p className="text-text-muted">{t("clientCode.scripts.helpText")}</p>
            <dl className="space-y-2">
              {help.map(([id, sample]) => (
                <div key={id}>
                  <dt className="break-words font-mono text-text">{sample}</dt>
                  <dd className="text-text-muted">{t(`clientCode.help.${id}`)}</dd>
                </div>
              ))}
            </dl>
            <p className="text-text-muted">
              {t("clientCode.scripts.limits", {
                seconds: CLIENT_CODE_LIMITS.eventMs / 1000,
                calls: CLIENT_CODE_LIMITS.calls,
                changes: CLIENT_CODE_LIMITS.changes,
              })}
            </p>
          </section>
        </div>
      </div>
      <Versions
        versions={versions}
        current={script.version}
        users={users}
        onRestore={setRestoring}
        onView={async (version) =>
          setViewed({
            version,
            result: await loadScriptVersion(orgSlug, script.id, version).catch(() => NO_ANSWER),
          })
        }
      />
      {details && (
        <ScriptDetails
          orgSlug={orgSlug}
          existing={draft}
          onClose={() => setDetails(false)}
          onDone={async (input) => {
            setDraft({ ...input, code: draft.code, resourceIds: draft.resourceIds });
            setDetails(false);
            return { ok: true, value: null };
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
        message={t("clientCode.scripts.restoreText")}
        confirmLabel={t("functions.restore")}
        cancelLabel={t("functions.cancel")}
        isOpen={restoring !== null}
        onOpenChange={(open) => {
          if (!open) setRestoring(null);
        }}
        onConfirm={async () => {
          if (restoring !== null)
            await store(restoreScript(orgSlug, script.id, restoring, script.revision));
        }}
      />
    </section>
  );
}
