"use client";

import type { ModuleDeletion } from "@crm/core/records/made";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, useTransition } from "react";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { arrangeModules, deleteModule, type ModuleResult, moduleDeletion } from "./modules-api";

const icon =
  "rounded-md border border-border p-1 text-text-muted hover:bg-surface-muted disabled:opacity-40";
const button =
  "rounded-md border border-border px-3 py-1 text-sm hover:bg-surface-muted disabled:opacity-60";

/** What is counted in the warning, in the order it is read. */
const CONTENTS = [
  "records",
  "deletedRecords",
  "activities",
  "notes",
  "attachments",
  "views",
  "workflowRules",
  "savedActions",
  "connectedWorkflows",
  "assignmentRules",
  "blueprints",
  "approvalProcesses",
  "wizards",
  "reports",
  "dashboardComponents",
] as const satisfies readonly (keyof ModuleDeletion)[];

const useText = () => {
  const t = useUiTranslations();
  return (key: string, values?: MessageValues) =>
    t(`settings.madeModules.${key}` as MessageKey, values);
};

/** Sends a change and shows the page again as the server has it. */
function useChange() {
  const router = useRouter();
  const text = useText();
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  async function change(send: () => Promise<ModuleResult>, done?: () => void) {
    setSending(true);
    setError("");
    const result = await send();
    setSending(false);
    if (!result.ok) setError(result.message || text("failed"));
    else done?.();
    startRefresh(() => router.refresh());
  }
  return { change, error, busy: sending || refreshing };
}

/** Whether a made module is in the menu. */
export function MadeModuleStatus({
  orgSlug,
  module,
  name,
  hidden,
}: {
  orgSlug: string;
  module: string;
  name: string;
  hidden: boolean;
}) {
  const text = useText();
  const { change, error, busy } = useChange();
  return (
    <>
      <button
        type="button"
        role="switch"
        data-switch-track
        data-selected={!hidden || undefined}
        aria-checked={!hidden}
        aria-label={text("shown", { module: name })}
        disabled={busy}
        onClick={() =>
          change(() => arrangeModules(orgSlug, [{ api_name: module, visible: hidden }]))
        }
        className={`relative inline-flex h-5 w-9 rounded-full disabled:opacity-60 ${hidden ? "bg-border" : "bg-success"}`}
      >
        <span
          aria-hidden="true"
          className={`absolute top-0.5 size-4 rounded-full bg-surface ${hidden ? "left-0.5" : "right-0.5"}`}
        />
      </button>
      {error ? (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      ) : null}
    </>
  );
}

/** Moves a made module in the menu and opens the warning before it is deleted. */
export function MadeModuleActions({
  orgSlug,
  module,
  name,
  order,
}: {
  orgSlug: string;
  module: string;
  name: string;
  /** API names of all made modules in menu order. */
  order: readonly string[];
}) {
  const text = useText();
  const { change, error, busy } = useChange();
  const [deleting, setDeleting] = useState(false);
  const place = order.indexOf(module);
  const move = (by: 1 | -1) => {
    const other = order[place + by];
    if (!other) return;
    const pair = by === 1 ? [other, module] : [module, other];
    void change(() =>
      arrangeModules(
        orgSlug,
        pair.map((api_name) => ({ api_name })),
      ),
    );
  };
  return (
    <span className="flex items-center gap-1">
      <button
        type="button"
        className={icon}
        aria-label={text("up", { module: name })}
        disabled={busy || place <= 0}
        onClick={() => move(-1)}
      >
        <ArrowUp className="size-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        className={icon}
        aria-label={text("down", { module: name })}
        disabled={busy || place === order.length - 1}
        onClick={() => move(1)}
      >
        <ArrowDown className="size-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        className={icon}
        aria-label={text("delete", { module: name })}
        disabled={busy}
        onClick={() => setDeleting(true)}
      >
        <Trash2 className="size-3.5" aria-hidden="true" />
      </button>
      {error ? (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      ) : null}
      {deleting ? (
        <DeleteModuleDialog
          orgSlug={orgSlug}
          module={module}
          name={name}
          onClose={() => setDeleting(false)}
        />
      ) : null}
    </span>
  );
}

function DeleteModuleDialog({
  orgSlug,
  module,
  name,
  onClose,
}: {
  orgSlug: string;
  module: string;
  name: string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const text = useText();
  const display = useMetadataDisplayAdapter();
  const titleId = useId();
  const { change, error, busy } = useChange();
  const [contents, setContents] = useState<ModuleDeletion | null | undefined>();
  const [understood, setUnderstood] = useState(false);
  useEffect(() => {
    let open = true;
    void moduleDeletion(orgSlug, module).then((found) => {
      if (open) setContents(found);
    });
    return () => {
      open = false;
    };
  }, [orgSlug, module]);
  const blocked = Boolean(contents?.pointers.length || contents?.teamPointers);
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      panelStyle={{ width: "32rem", maxWidth: "100vw" }}
      aria-labelledby={titleId}
    >
      <div className="flex flex-col gap-3 p-5 text-sm text-text">
        <h2 id={titleId} className="text-base font-semibold">
          {text("deleteTitle", { module: name })}
        </h2>
        {contents === undefined ? <p>{text("loading")}</p> : null}
        {contents === null ? <p role="alert">{text("failed")}</p> : null}
        {contents && blocked ? (
          <>
            <p role="alert">{text("blocked")}</p>
            <ul className="list-disc pl-5">
              {contents.pointers.map((pointer) => (
                <li key={`${pointer.module}:${pointer.label}`}>
                  {text("pointer", {
                    module: display.getModulePlural(pointer.module),
                    field: pointer.label,
                  })}
                </li>
              ))}
              {contents.teamPointers ? <li>{text("teamPointer")}</li> : null}
            </ul>
          </>
        ) : null}
        {contents && !blocked ? (
          <>
            <p>{text("warning")}</p>
            <ul className="list-disc pl-5">
              <li>{text("contents.module")}</li>
              {CONTENTS.filter((key) => contents[key] > 0).map((key) => (
                <li key={key}>{text(`contents.${key}`, { count: contents[key] })}</li>
              ))}
            </ul>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={understood}
                onChange={(event) => setUnderstood(event.target.checked)}
              />
              {text("understood")}
            </label>
          </>
        ) : null}
        {error ? (
          <p role="alert" className="text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" className={button} onClick={onClose} disabled={busy}>
            {t("common.actions.cancel")}
          </button>
          <button
            type="button"
            disabled={!understood || busy || blocked}
            onClick={() => change(() => deleteModule(orgSlug, module), onClose)}
            className="rounded-md bg-danger px-4 py-1 text-sm font-semibold text-danger-text disabled:opacity-60"
          >
            {text("confirm")}
          </button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
