"use client";

import { PICKLIST_COLORS } from "@crm/core/customization/field-types";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { picklistColor } from "@/components/records/picklist-color";
import { type DraftOption, newOption } from "./field-draft";

const button = "rounded-md border border-border px-3 py-1 text-sm hover:bg-surface-muted";
const icon = "rounded p-1 text-text-muted hover:bg-surface-muted disabled:opacity-30";

/** The options of a pick list: their names, colors and order. */
export function OptionsEditor({
  options,
  onChange,
  text,
}: {
  options: readonly DraftOption[];
  onChange: (options: DraftOption[]) => void;
  text: (key: string, values?: Record<string, string | number>) => string;
}) {
  const move = (from: number, to: number) => {
    const next = [...options];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  return (
    <fieldset className="rounded-md border border-border p-3">
      <legend className="px-1 text-sm text-text">{text("options")}</legend>
      <ol className="flex flex-col gap-1.5">
        {options.map((option, index) => {
          const name = option.label || text("option", { number: index + 1 });
          return (
            <li key={option.key} className="flex items-center gap-1">
              <input
                aria-label={text("option", { number: index + 1 })}
                value={option.label}
                maxLength={120}
                onChange={(event) =>
                  onChange(
                    options.map((o) => (o === option ? { ...o, label: event.target.value } : o)),
                  )
                }
                className="flex-1 rounded-md border border-border bg-surface px-2 py-1 text-sm"
              />
              <span
                aria-hidden="true"
                className="size-3 rounded-full border border-border"
                style={{ backgroundColor: picklistColor(option.color) }}
              />
              <select
                aria-label={text("colorOf", { name })}
                value={option.color ?? ""}
                onChange={(event) => {
                  const color = PICKLIST_COLORS.find((value) => value === event.target.value);
                  onChange(options.map((o) => (o === option ? { ...o, color } : o)));
                }}
                className="rounded-md border border-border bg-surface px-1 py-1 text-sm"
              >
                <option value="">{text("colors.none")}</option>
                {PICKLIST_COLORS.map((color) => (
                  <option key={color} value={color}>
                    {text(`colors.${color}`)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={icon}
                disabled={index === 0}
                aria-label={text("moveUp", { name })}
                onClick={() => move(index, index - 1)}
              >
                <ArrowUp className="size-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                className={icon}
                disabled={index === options.length - 1}
                aria-label={text("moveDown", { name })}
                onClick={() => move(index, index + 1)}
              >
                <ArrowDown className="size-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                className={icon}
                aria-label={text("remove", { name })}
                onClick={() => onChange(options.filter((o) => o !== option))}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ol>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className={`flex items-center gap-1 ${button}`}
          onClick={() => onChange([...options, newOption()])}
        >
          <Plus className="size-4" aria-hidden="true" />
          {text("addOption")}
        </button>
        <button
          type="button"
          className={button}
          onClick={() =>
            onChange([...options].sort((a, b) => a.label.localeCompare(b.label, "tr")))
          }
        >
          {text("sortOptions")}
        </button>
      </div>
    </fieldset>
  );
}
