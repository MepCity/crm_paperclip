"use client";

import type { FieldDefinition } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { type ReactNode, useMemo, useState, useTransition } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { sendFieldCommand } from "./fields-api";

/** What the pages of both kinds of rules load. Rules name fields by API name here. */
export interface RulesPageData {
  revision: string;
  fields: readonly (FieldDefinition & { id: string })[];
  users: readonly ValueUser[];
  /** User id to name, former members included. */
  names: Readonly<Record<string, string>>;
}

export function useRuleText() {
  const t = useUiTranslations();
  return (key: string, values?: MessageValues) => t(`settings.rules.${key}` as MessageKey, values);
}

/** Label of a field and the fields in label order, in the user's language. */
export function useRuleFields(module: string, data: RulesPageData) {
  const display = useMetadataDisplayAdapter();
  const copy = useSettingsLabel();
  return useMemo(() => {
    const label = (apiName: string) => {
      const field = data.fields.find((candidate) => candidate.apiName === apiName);
      return field ? copy(display.getFieldLabel(module, field)) : apiName;
    };
    const fields = [...data.fields].sort((a, b) =>
      label(a.apiName).localeCompare(label(b.apiName), display.language),
    );
    const id = (apiName: string) =>
      data.fields.find((field) => field.apiName === apiName)?.id ?? apiName;
    return { label, fields, id };
  }, [module, data.fields, display, copy]);
}

/** Sends one command of a rule page and shows what became of it. */
export function useRuleCommands(
  orgSlug: string,
  module: string,
  resource: "validationRules" | "layoutRules" | "fieldDependencies",
  revision: string,
) {
  const t = useUiTranslations();
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [problem, setProblem] = useState<{ stale: boolean; message: string } | null>(null);
  const refresh = () => startRefresh(() => router.refresh());
  const send = async (
    method: "POST" | "PATCH" | "DELETE",
    command: Record<string, unknown>,
  ): Promise<boolean> => {
    setSending(true);
    setProblem(null);
    const result = await sendFieldCommand(orgSlug, module, method, resource, revision, command);
    setSending(false);
    if (result.ok) refresh();
    else setProblem(result);
    return result.ok;
  };
  const alert = problem ? (
    <div
      role="alert"
      className="mb-3 flex items-center gap-3 rounded-md border border-danger px-3 py-2 text-sm text-danger"
    >
      {problem.stale
        ? t("settings.fieldEditor.errors.stale")
        : problem.message || t("settings.fieldEditor.errors.save")}
      {problem.stale ? (
        <Button
          variant="secondary"
          size="sm"
          onPress={() => {
            setProblem(null);
            refresh();
          }}
        >
          {t("settings.fieldEditor.refresh")}
        </Button>
      ) : null}
    </div>
  ) : null;
  return { send, busy: sending || refreshing, alert, clear: () => setProblem(null) };
}

/** Explanation, create button and table of a rule page. */
export function RuleTable({
  intro,
  createLabel,
  onCreate,
  columns,
  empty,
  children,
}: {
  intro: string;
  createLabel: string;
  onCreate: () => void;
  columns: readonly string[];
  empty: boolean;
  children: ReactNode;
}) {
  const text = useRuleText();
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-text-muted">{intro}</p>
        <Button onPress={onCreate}>{createLabel}</Button>
      </div>
      <div className="overflow-auto rounded-lg border border-border">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-surface">
            <tr>
              {columns.map((column) => (
                <th key={column} scope="col" className="px-4 py-3 font-semibold text-text">
                  {column}
                </th>
              ))}
              <th scope="col" className="px-4 py-3">
                <span className="sr-only">{text("actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {empty ? (
              <tr>
                <td
                  colSpan={columns.length + 1}
                  className="px-4 py-10 text-center text-sm text-text-muted"
                >
                  {text("empty")}
                </td>
              </tr>
            ) : (
              children
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function RuleActions({
  name,
  busy,
  onEdit,
  onDelete,
}: {
  name: string;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const text = useRuleText();
  return (
    <span className="flex justify-end gap-1">
      <Button
        variant="ghost"
        size="sm"
        isDisabled={busy}
        aria-label={text("editNamed", { name })}
        onPress={onEdit}
      >
        {text("edit")}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        isDisabled={busy}
        aria-label={text("deleteNamed", { name })}
        onPress={onDelete}
      >
        {text("delete")}
      </Button>
    </span>
  );
}

export function DeleteRule({
  name,
  busy,
  onDelete,
  onClose,
}: {
  name: string;
  busy: boolean;
  onDelete: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const text = useRuleText();
  return (
    <ConfirmDialog
      isOpen
      tone="danger"
      title={text("deleteTitle", { name })}
      message={text("deleteMessage")}
      confirmLabel={text("delete")}
      cancelLabel={t("common.actions.cancel")}
      busy={busy}
      onConfirm={onDelete}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    />
  );
}

/** The window a rule is written in. */
export function RuleDialog({
  title,
  busy,
  complete,
  alert,
  onSave,
  onClose,
  children,
}: {
  title: string;
  busy: boolean;
  complete: boolean;
  alert: ReactNode;
  onSave: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="rule-dialog-title"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(860px, 95vw)" }}
    >
      <form
        className="max-h-[85vh] space-y-5 overflow-auto p-8"
        onSubmit={(event) => {
          event.preventDefault();
          if (complete && !busy) onSave();
        }}
      >
        <h2 id="rule-dialog-title" className="text-xl font-semibold text-text">
          {title}
        </h2>
        {alert}
        {children}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isDisabled={!complete || busy}>
            {t("common.actions.save")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}

export function FieldChoice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly { id: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const text = useRuleText();
  return (
    <label className="flex flex-col gap-1 text-sm text-text-muted">
      <span>{label}</span>
      <select
        className={controlClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {value ? null : <option value="">{text("chooseField")}</option>}
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
