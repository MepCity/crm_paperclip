"use client";

import type { CustomizationField } from "@crm/core/customization";
import { FORMULA_FUNCTIONS, FORMULA_RETURN_TYPES, formulaTypeOf } from "@crm/core/records";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { type DraftError, type FieldDraft, formulaError, resultDecimals } from "./field-draft";

const input = "mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm";
const button = "rounded-md border border-border px-3 py-1 text-sm hover:bg-surface-muted";

/** The part of the field dialog that writes a formula. */
export function FormulaEditor({
  module,
  draft,
  onChange,
  fields,
  text,
  decimals,
  inRow = false,
}: {
  module: string;
  draft: FieldDraft;
  onChange: (change: Partial<FieldDraft>) => void;
  fields: readonly CustomizationField[];
  text: (key: string, values?: Record<string, string | number>) => string;
  decimals: ReactNode;
  /** A column of a subform, which follows its record. */
  inRow?: boolean;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const area = useRef<HTMLTextAreaElement>(null);
  const [checked, setChecked] = useState<{ of: string; error: DraftError | null } | null>(null);

  const caret = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the inserted text is shown
  useLayoutEffect(() => {
    if (caret.current === null) return;
    area.current?.focus();
    area.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [draft.expression]);

  /** Puts text where the cursor is and leaves the cursor behind it. */
  const insert = (added: string) => {
    const at = area.current?.selectionStart ?? draft.expression.length;
    const until = area.current?.selectionEnd ?? at;
    caret.current = at + added.length;
    onChange({
      expression: draft.expression.slice(0, at) + added + draft.expression.slice(until),
    });
  };
  const picker = (label: string, options: readonly { value: string; label: string }[]) => (
    <label className="block text-sm text-text">
      {label}
      <select value="" onChange={(event) => insert(event.target.value)} className={input}>
        <option value="">{text("formulaChoose")}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
  // An answer about an older text says nothing about this one.
  const answer = checked?.of === JSON.stringify([draft.expression, draft.returnType]) && checked;

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm text-text">
          {text("returnType")}
          <select
            value={draft.returnType}
            disabled={Boolean(draft.field)}
            onChange={(event) =>
              onChange({ returnType: event.target.value as FieldDraft["returnType"] })
            }
            className={input}
          >
            {FORMULA_RETURN_TYPES.map((type) => (
              <option key={type} value={type}>
                {text(`returnTypes.${type}`)}
              </option>
            ))}
          </select>
        </label>
        {resultDecimals(draft) ? decimals : null}
        {picker(
          text("formulaFields"),
          fields
            .filter((field) => field.id !== draft.field?.id && formulaTypeOf(field))
            .map((field) => ({
              value: `\${${field.apiName}}`,
              label: display.getFieldLabel(module, field),
            })),
        )}
        {picker(
          text("formulaFunctions"),
          FORMULA_FUNCTIONS.map(({ name, usage }) => ({ value: `${name}(`, label: usage })),
        )}
      </div>
      <label className="block text-sm text-text">
        {text("expression")}
        <textarea
          ref={area}
          value={draft.expression}
          rows={4}
          maxLength={5000}
          spellCheck={false}
          onChange={(event) => onChange({ expression: event.target.value })}
          className={`${input} font-mono`}
        />
      </label>
      <p className="text-sm text-text-muted">{text("formulaHelp")}</p>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className={button}
          onClick={() =>
            setChecked({
              of: JSON.stringify([draft.expression, draft.returnType]),
              error: formulaError(draft, fields, module),
            })
          }
        >
          {text("checkSyntax")}
        </button>
        {answer ? (
          <span role="status" className={`text-sm ${answer.error ? "text-error" : "text-text"}`}>
            {answer.error ? t(answer.error.key, answer.error.values) : text("syntaxRight")}
          </span>
        ) : null}
      </div>
      <fieldset className="text-sm text-text">
        <legend>{text("blank")}</legend>
        {(["empty", "zero"] as const).map((blank) => (
          <label key={blank} className="mt-1 flex items-center gap-2">
            <input
              type="radio"
              name="formula-blank"
              checked={draft.blank === blank}
              onChange={() => onChange({ blank })}
            />
            {text(`blanks.${blank}`)}
          </label>
        ))}
      </fieldset>
      {inRow ? null : (
        <label className="flex items-center gap-2 text-sm text-text">
          <input
            type="checkbox"
            checked={draft.autoRefresh}
            onChange={(event) => onChange({ autoRefresh: event.target.checked })}
          />
          {text("autoRefresh")}
        </label>
      )}
    </div>
  );
}
