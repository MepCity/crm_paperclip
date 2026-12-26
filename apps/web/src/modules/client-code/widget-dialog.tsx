"use client";

import { AUTOMATION_MODULES } from "@crm/core/automation/model";
import {
  CLIENT_CODE_LIMITS,
  ON_RECORDS,
  WIDGET_KINDS,
  type Widget,
  type WidgetInput,
  type WidgetType,
} from "@crm/core/client-code/model";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, Refusal } from "@/modules/functions/shared";
import { sendUpload } from "./upload";

/** Kinds that have no place here yet. */
const MISSING = ["settings", "signals"] as const;

export function WidgetDialog({
  orgSlug,
  existing,
  sdk,
  onClose,
  onSaved,
}: {
  orgSlug: string;
  existing?: Widget;
  /** Whole address of the script a widget loads. */
  sdk: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(AUTOMATION_MODULES);
  const [draft, setDraft] = useState<Omit<WidgetInput, "hosts">>({
    name: existing?.name ?? "",
    description: existing?.description ?? "",
    type: existing?.type ?? "web_tab",
    module: existing?.module ?? null,
    hosting: existing?.hosting ?? "internal",
    page: existing?.page ?? "",
  });
  const [hosts, setHosts] = useState(existing?.hosts.join("\n") ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const internal = draft.hosting === "internal";
  const onRecords = ON_RECORDS.includes(draft.type);
  const needsFile = internal && existing?.hosting !== "internal";
  const place = (path: string) => {
    const [field] = path.split(".");
    if (field === "page") return t(`clientCode.widgets.${internal ? "page" : "address"}`);
    return field === "name" || field === "module" || field === "file" || field === "hosts"
      ? t(`clientCode.widgets.${field}`)
      : undefined;
  };
  return (
    <DialogFrame
      title={t(existing ? "clientCode.widgets.edit" : "clientCode.widgets.create")}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          const answer = await sendUpload(
            orgSlug,
            `/crm/v2.2/client_code/widgets${existing ? `?id=${existing.id}` : ""}`,
            {
              ...draft,
              hosts: internal ? hosts.split(/\s+/).filter(Boolean) : [],
              revision: existing?.revision,
            },
            internal ? file : null,
          );
          setBusy(false);
          setResult(answer);
          if (answer.ok) onSaved();
        }}
      >
        <Refusal result={result} place={place} />
        <Labeled label={`${t("clientCode.widgets.name")} *`}>
          <input
            required
            className={controlClass}
            maxLength={100}
            value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
        </Labeled>
        <Labeled label={t("clientCode.widgets.description")}>
          <textarea
            className={`${controlClass} h-auto py-2`}
            rows={2}
            maxLength={1000}
            value={draft.description}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
          />
        </Labeled>
        <div className="grid gap-4 sm:grid-cols-2">
          <Labeled label={`${t("clientCode.widgets.type")} *`}>
            <select
              className={controlClass}
              value={draft.type}
              disabled={Boolean(existing?.usedBy.length)}
              onChange={(event) => {
                const type = event.target.value as WidgetType;
                setDraft({
                  ...draft,
                  type,
                  module: ON_RECORDS.includes(type) ? (draft.module ?? "") : null,
                });
              }}
            >
              {WIDGET_KINDS.map((type) => (
                <option key={type} value={type}>
                  {t(`clientCode.widgets.types.${type}`)}
                </option>
              ))}
              {MISSING.map((type) => (
                <option key={type} disabled>
                  {t(`clientCode.widgets.types.${type}`)}
                </option>
              ))}
            </select>
          </Labeled>
          {onRecords && (
            <Choice
              label={`${t("clientCode.widgets.module")} *`}
              value={draft.module ?? ""}
              options={[
                { id: "", label: t("clientCode.scripts.choose") },
                ...modules.map((id) => ({ id: id as string, label: display.getModulePlural(id) })),
              ]}
              onChange={(module) => setDraft({ ...draft, module })}
            />
          )}
          <Choice<WidgetInput["hosting"]>
            label={`${t("clientCode.widgets.hosting")} *`}
            value={draft.hosting}
            options={[
              { id: "internal", label: t("clientCode.widgets.internal") },
              { id: "external", label: t("clientCode.widgets.external") },
            ]}
            onChange={(hosting) => setDraft({ ...draft, hosting, page: "" })}
          />
        </div>
        <p className="text-sm text-text-muted">{t("clientCode.widgets.disabledKinds")}</p>
        {internal && (
          <div className="space-y-1">
            <Labeled label={`${t("clientCode.widgets.file")}${needsFile ? " *" : ""}`}>
              <input
                type="file"
                accept=".zip,application/zip"
                required={needsFile}
                className="text-md text-text"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
            </Labeled>
            <p className="text-sm text-text-muted">
              {t("clientCode.widgets.fileHint", {
                max: CLIENT_CODE_LIMITS.widgetArchiveBytes / 1024 ** 2,
              })}{" "}
              {!needsFile && t("clientCode.widgets.keepFile")}
            </p>
          </div>
        )}
        <div className="space-y-1">
          <Labeled label={`${t(`clientCode.widgets.${internal ? "page" : "address"}`)} *`}>
            <input
              required
              className={controlClass}
              maxLength={2000}
              value={draft.page}
              onChange={(event) => setDraft({ ...draft, page: event.target.value })}
            />
          </Labeled>
          <p className="text-sm text-text-muted">
            {t(`clientCode.widgets.${internal ? "pageHint" : "addressHint"}`)}
          </p>
        </div>
        {internal && (
          <div className="space-y-1">
            <Labeled label={t("clientCode.widgets.hosts")}>
              <textarea
                className={`${controlClass} h-auto py-2`}
                rows={2}
                value={hosts}
                onChange={(event) => setHosts(event.target.value)}
              />
            </Labeled>
            <p className="text-sm text-text-muted">{t("clientCode.widgets.hostsHint")}</p>
          </div>
        )}
        {internal && <p className="text-sm text-text-muted">{t("clientCode.widgets.readable")}</p>}
        <p className="text-sm text-text-muted">
          {t("clientCode.widgets.sdkHint")}{" "}
          <code className="break-all text-text">{`<script src="${sdk}"></script>`}</code>
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("functions.cancel")}
          </Button>
          <Button
            type="submit"
            isPending={busy}
            isDisabled={
              !draft.name.trim() ||
              !draft.page.trim() ||
              (needsFile && !file) ||
              (onRecords && !draft.module)
            }
          >
            {t("functions.save")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}
