"use client";

import type { ArgumentType } from "@crm/core/functions/model";
import { useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";

/** Stands for a text that is not yet a value of its type; no save takes it. */
export const UNREADABLE = "\u0000unreadable";

const toText = (value: unknown) =>
  value === null || value === undefined
    ? ""
    : typeof value === "string"
      ? value
      : JSON.stringify(value, null, 2);

/** One value of an argument; empty means "no value". */
export function ArgumentValue({
  label,
  type,
  value,
  modules,
  onChange,
}: {
  label: string;
  type: ArgumentType;
  value: unknown;
  /** Names of the modules a record can be of. */
  modules: readonly string[];
  onChange: (value: unknown) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [text, setText] = useState(() => toText(value));
  if (type === "boolean")
    return (
      <Choice
        label={label}
        value={value === null ? "" : String(value)}
        options={[
          { id: "", label: t("functions.noValue") },
          { id: "true", label: t("functions.yes") },
          { id: "false", label: t("functions.no") },
        ]}
        onChange={(next) => onChange(next === "" ? null : next === "true")}
      />
    );
  if (type === "record") {
    const { module = "", id = "" } = (value ?? {}) as { module?: string; id?: string };
    const set = (next: { module: string; id: string }) =>
      onChange(next.module || next.id ? next : null);
    return (
      <fieldset className="flex flex-wrap gap-2">
        <legend className="mb-1 text-sm text-text-muted">{label}</legend>
        <Choice
          hideLabel
          label={`${label}: ${t("functions.module")}`}
          value={module}
          options={[
            { id: "", label: t("functions.module") },
            ...modules.map((name) => ({ id: name, label: display.getModulePlural(name) })),
          ]}
          onChange={(name) => set({ module: name, id })}
        />
        <input
          className={controlClass}
          aria-label={`${label}: ${t("functions.recordId")}`}
          placeholder={t("functions.recordId")}
          value={id}
          onChange={(event) => set({ module, id: event.target.value.trim() })}
        />
      </fieldset>
    );
  }
  const json = type === "map" || type === "list";
  const change = (next: string) => {
    setText(next);
    if (!next.trim() && type !== "string") return onChange(null);
    if (type === "string") return onChange(next || null);
    try {
      const parsed: unknown = JSON.parse(next);
      onChange(parsed);
    } catch {
      onChange(UNREADABLE);
    }
  };
  return (
    <Labeled label={json ? `${label} (${t("functions.jsonHint")})` : label}>
      {json ? (
        <textarea
          rows={3}
          spellCheck={false}
          className={`${controlClass} w-full font-mono`}
          placeholder={type === "map" ? "{}" : "[]"}
          value={text}
          onChange={(event) => change(event.target.value)}
        />
      ) : (
        <input
          className={controlClass}
          type={type === "number" ? "number" : "text"}
          step="any"
          value={text}
          onChange={(event) => change(event.target.value)}
        />
      )}
    </Labeled>
  );
}
