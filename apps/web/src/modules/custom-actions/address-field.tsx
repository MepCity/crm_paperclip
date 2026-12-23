"use client";

import { MAX_ADDRESS_TEMPLATE } from "@crm/core/custom-actions/address";
import { mergeToken } from "@crm/core/mail/merge";
import { foldCase } from "@crm/core/text";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import type { ActionSettingsData } from "./port";

/** The address of a link or button. `#` opens the list of fields where it was typed. */
export function AddressField({
  module,
  fields,
  value,
  error,
  onChange,
}: {
  module: string;
  /** Omitted where the address has no record to take values from. */
  fields?: ActionSettingsData["fields"];
  value: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  /** The part of the text the chosen field takes the place of. */
  const [picking, setPicking] = useState<{ from: number; to: number } | null>(null);
  const [query, setQuery] = useState("");
  /** Where typing goes on once the list is closed: right after the text is drawn. */
  const [caret, setCaret] = useState<{ at: number } | null>(null);
  useLayoutEffect(() => {
    if (!caret) return;
    area.current?.focus();
    area.current?.setSelectionRange(caret.at, caret.at);
  }, [caret]);
  const options = useMemo(
    () => [
      ...(fields ?? [])
        .map((field) => ({
          apiName: field.apiName,
          label: field.custom ? field.label : display.getFieldLabel(module, field),
        }))
        .sort((a, b) => a.label.localeCompare(b.label, display.language)),
      { apiName: "id", label: t("customActions.recordId") },
    ],
    [fields, module, display, t],
  );
  const shown = options.filter(({ label }) => foldCase(label).includes(foldCase(query.trim())));

  function open(from: number, to: number) {
    setQuery("");
    setPicking({ from, to });
  }
  function leave(caret: number) {
    setPicking(null);
    setCaret({ at: caret });
  }
  function choose(apiName: string) {
    if (!picking) return;
    const token = mergeToken(module, apiName);
    onChange(value.slice(0, picking.from) + token + value.slice(picking.to));
    leave(picking.from + token.length);
  }

  return (
    <div className="flex flex-col gap-1 text-sm text-text-muted">
      <label htmlFor={id}>{t("customActions.url")} *</label>
      <textarea
        ref={area}
        id={id}
        rows={3}
        className={controlClass}
        maxLength={MAX_ADDRESS_TEMPLATE}
        value={value}
        aria-invalid={Boolean(error)}
        aria-describedby={`${id}-help`}
        spellCheck={false}
        onChange={(event) => {
          const next = event.target.value;
          const caret = event.target.selectionStart;
          const typed = next.length === value.length + 1 && next[caret - 1] === "#";
          onChange(next);
          if (typed && fields) open(caret - 1, caret);
        }}
      />
      {error ? (
        <p role="alert" className="text-danger">
          {error}
        </p>
      ) : null}
      {picking ? (
        <section
          aria-label={t("customActions.fieldPicker")}
          className="rounded-md border border-border bg-surface p-3 shadow-sm"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            // Closes the list only, not the window around it.
            event.stopPropagation();
            leave(picking.to);
          }}
        >
          <div className="flex items-end gap-2">
            <label className="flex flex-col gap-1">
              <span>{t("customActions.pickerModule")}</span>
              <select className={controlClass} value={module} onChange={() => {}}>
                <option value={module}>{display.getModulePlural(module)}</option>
              </select>
            </label>
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span>{t("customActions.searchFields")}</span>
              <input
                type="search"
                // biome-ignore lint/a11y/noAutofocus: the person asked for the list by typing #
                autoFocus
                className={controlClass}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  if (shown[0]) choose(shown[0].apiName);
                }}
              />
            </label>
            <Button variant="secondary" size="sm" onPress={() => leave(picking.to)}>
              {t("customActions.closePicker")}
            </Button>
          </div>
          <ul className="mt-2 max-h-52 overflow-auto">
            {shown.map(({ apiName, label }) => (
              <li key={apiName}>
                <button
                  type="button"
                  className="w-full rounded-sm px-2 py-1.5 text-left text-md text-text hover:bg-surface-muted"
                  onClick={() => choose(apiName)}
                >
                  {label}
                </button>
              </li>
            ))}
          </ul>
          {shown.length ? null : <p className="px-2 py-1.5">{t("customActions.noFields")}</p>}
        </section>
      ) : null}
      <div id={`${id}-help`} className="space-y-1">
        {fields ? (
          <p className="flex items-center gap-3">
            <span>{t("customActions.urlHint")}</span>
            {picking ? null : (
              <Button
                variant="ghost"
                size="sm"
                onPress={() => {
                  const from = area.current?.selectionStart ?? value.length;
                  open(from, area.current?.selectionEnd ?? from);
                }}
              >
                {t("customActions.insertField")}
              </Button>
            )}
          </p>
        ) : null}
        <p>{t("customActions.urlRules")}</p>
        {fields ? <p>{t("customActions.hiddenNote")}</p> : null}
      </div>
    </div>
  );
}
