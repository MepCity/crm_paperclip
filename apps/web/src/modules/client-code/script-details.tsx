"use client";

import { AUTOMATION_MODULES } from "@crm/core/automation/model";
import {
  EVENT_NAMES,
  PAGE_EVENTS,
  SCRIPT_PAGES,
  type ScriptEvent,
  type ScriptInput,
  type ScriptPage,
} from "@crm/core/client-code/model";
import type { FieldDefinition } from "@crm/core/records";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER, Refusal } from "@/modules/functions/shared";
import { loadScriptFields } from "./actions";

const NEW: ScriptInput = {
  name: "",
  description: "",
  module: "",
  page: "create",
  event: "load",
  field: null,
  code: "",
  resourceIds: [],
};

/** Started by hand, so it has neither a module nor an event of its own to choose. */
const COMMAND = { page: "command", module: "", event: "run", field: null } as const;

/** Name, page, module and event of a script; the editor opens next. */
export function ScriptDetails({
  orgSlug,
  existing,
  start,
  onClose,
  onDone,
}: {
  orgSlug: string;
  existing?: ScriptInput;
  /** What a new script is for, when the opener knows. */
  start?: Pick<ScriptInput, "module" | "page">;
  onClose: () => void;
  /** Answers with what was refused, if anything. */
  onDone: (input: ScriptInput) => Promise<Result<unknown>>;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(AUTOMATION_MODULES);
  const [draft, setDraft] = useState<ScriptInput>(
    () =>
      existing ?? {
        ...NEW,
        ...(start && modules.some((id) => id === start.module) ? start : {}),
        ...(start?.page === "command" ? COMMAND : {}),
      },
  );
  const [fields, setFields] = useState<readonly FieldDefinition[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const ofField = draft.event === "field";
  const isCommand = draft.page === "command";
  const { module } = draft;
  useEffect(() => {
    if (!ofField || !module) return;
    let stale = false;
    void loadScriptFields(orgSlug, module)
      .catch(() => NO_ANSWER)
      .then((answer) => {
        if (stale) return;
        if (answer.ok) setFields(answer.value);
        else setResult(answer);
      });
    return () => {
      stale = true;
    };
  }, [ofField, module, orgSlug]);
  const events = PAGE_EVENTS[draft.page];
  const pageEvents = events.filter((event) => event !== "field");
  const place = (path: string) =>
    path === "name" || path === "module" || path === "field" || path === "event"
      ? t(`clientCode.scripts.${path}`)
      : undefined;
  return (
    <DialogFrame
      title={t(existing ? "clientCode.scripts.details" : "clientCode.scripts.create")}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setResult(await onDone(draft).catch(() => NO_ANSWER));
          setBusy(false);
        }}
      >
        <Refusal result={result} place={place} />
        <Labeled label={`${t("clientCode.scripts.name")} *`}>
          <input
            required
            className={controlClass}
            maxLength={100}
            value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
        </Labeled>
        <Labeled label={t("clientCode.scripts.description")}>
          <textarea
            className={`${controlClass} h-auto py-2`}
            rows={2}
            maxLength={1000}
            value={draft.description}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
          />
        </Labeled>
        <div className="grid gap-4 sm:grid-cols-2">
          <Choice<ScriptPage>
            label={`${t("clientCode.scripts.page")} *`}
            value={draft.page}
            options={SCRIPT_PAGES.map((id) => ({ id, label: t(`clientCode.pages.${id}`) }))}
            onChange={(page) =>
              setDraft({
                ...draft,
                page,
                ...(PAGE_EVENTS[page].includes(draft.event) ? {} : { event: "load", field: null }),
                ...(page === "command" ? COMMAND : {}),
              })
            }
          />
          {isCommand ? null : (
            <Choice
              label={`${t("clientCode.scripts.module")} *`}
              value={module}
              options={[
                { id: "", label: t("clientCode.scripts.choose") },
                ...modules.map((id) => ({ id: id as string, label: display.getModulePlural(id) })),
              ]}
              onChange={(next) => setDraft({ ...draft, module: next, field: ofField ? "" : null })}
            />
          )}
          {events.includes("field") && (
            <Choice<"page" | "field">
              label={`${t("clientCode.scripts.eventType")} *`}
              value={ofField ? "field" : "page"}
              options={[
                { id: "page", label: t("clientCode.scripts.pageEvent") },
                { id: "field", label: t("clientCode.scripts.fieldEvent") },
              ]}
              onChange={(type) =>
                setDraft({
                  ...draft,
                  event: type === "field" ? "field" : "load",
                  field: type === "field" ? "" : null,
                })
              }
            />
          )}
          {ofField ? (
            <Choice
              label={`${t("clientCode.scripts.field")} *`}
              value={draft.field ?? ""}
              options={[
                { id: "", label: t("clientCode.scripts.choose") },
                ...fields.map((field) => ({
                  id: field.apiName as string,
                  label: display.adaptField(module, field).label,
                })),
              ]}
              onChange={(field) => setDraft({ ...draft, field })}
            />
          ) : isCommand ? null : (
            <Choice<ScriptEvent>
              label={`${t("clientCode.scripts.event")} *`}
              value={draft.event}
              options={pageEvents.map((id) => ({ id, label: EVENT_NAMES[id] }))}
              onChange={(event) => setDraft({ ...draft, event })}
            />
          )}
        </div>
        <p className="text-sm text-text-muted">{t(`clientCode.eventHint.${draft.event}`)}</p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("functions.cancel")}
          </Button>
          <Button
            type="submit"
            isPending={busy}
            isDisabled={!draft.name.trim() || (!module && !isCommand) || (ofField && !draft.field)}
          >
            {t(existing ? "clientCode.scripts.apply" : "clientCode.scripts.next")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}
