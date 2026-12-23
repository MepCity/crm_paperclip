"use client";

import { type ReactNode, useEffect, useId, useState } from "react";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";

/** One line of the inspector: a name and its control. */
export function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: every caller nests one control
    <label className="ce-line">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Pick<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { id: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <Line label={label}>
      <select
        className="ce-control"
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </Line>
  );
}

export function NumberBox({
  label,
  value,
  min,
  max,
  step = 1,
  placeholder,
  hideLabel,
  onChange,
}: {
  label: string;
  value: number | undefined;
  min: number;
  max: number;
  step?: number;
  placeholder?: string;
  hideLabel?: boolean;
  onChange: (value: number | undefined) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const input = (
    <input
      type="number"
      className="ce-control"
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      aria-label={hideLabel ? label : undefined}
      title={hideLabel ? label : undefined}
      value={typed ?? value ?? ""}
      onChange={(event) => {
        setTyped(event.target.value);
        if (event.target.value === "") return onChange(undefined);
        const next = Number(event.target.value);
        // Half typed numbers wait; the rest stays between the limits.
        if (Number.isFinite(next) && next >= min && next <= max)
          onChange(step < 1 ? next : Math.round(next));
      }}
      onBlur={() => {
        const next = typed === null || typed === "" ? undefined : Number(typed);
        if (next !== undefined && Number.isFinite(next) && (next < min || next > max))
          onChange(Math.min(max, Math.max(min, next)));
        setTyped(null);
      }}
    />
  );
  return hideLabel ? input : <Line label={label}>{input}</Line>;
}

const SWATCHES = ["#313949", "#616e88", "#ffffff", "#5464f2", "#047857", "#b45309", "#b91c1c"];

/** A colour from the picker, the swatches or its six digits. Nothing else can be typed. */
export function ColourBox({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  const t = useUiTranslations();
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <fieldset className="ce-colour">
      <legend>{label}</legend>
      <div>
        <input
          type="color"
          aria-label={t("canvas.style.pick", { name: label })}
          data-empty={value === undefined || undefined}
          value={value ?? "#ffffff"}
          onChange={(event) => onChange(event.target.value)}
        />
        <input
          className="ce-control"
          aria-label={t("canvas.style.digits", { name: label })}
          placeholder={t("canvas.style.none")}
          value={typed ?? value ?? ""}
          maxLength={7}
          onChange={(event) => {
            const next = event.target.value.trim();
            setTyped(next);
            const full = next.startsWith("#") ? next : `#${next}`;
            if (/^#[0-9a-f]{6}$/i.test(full)) onChange(full.toLowerCase());
            if (next === "") onChange(undefined);
          }}
          onBlur={() => setTyped(null)}
        />
        {value === undefined ? null : (
          <button
            type="button"
            className="ce-icon"
            aria-label={t("canvas.style.clear", { name: label })}
            title={t("canvas.style.clear", { name: label })}
            onClick={() => onChange(undefined)}
          >
            <Icons.close aria-hidden className="size-3" />
          </button>
        )}
      </div>
      <div className="ce-swatches">
        {SWATCHES.map((colour) => (
          <button
            key={colour}
            type="button"
            aria-label={colour}
            aria-pressed={value === colour}
            style={{ background: colour }}
            onClick={() => onChange(colour)}
          />
        ))}
      </div>
    </fieldset>
  );
}

export function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="ce-check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}

/** A row of small buttons of which one is pressed. */
export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | undefined;
  options: readonly { id: T; label: string; icon: ReactNode }[];
  onChange: (value: T | undefined) => void;
}) {
  return (
    <fieldset className="ce-segments">
      <legend>{label}</legend>
      <div>
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-label={option.label}
            title={option.label}
            aria-pressed={value === option.id}
            onClick={() => onChange(value === option.id ? undefined : option.id)}
          >
            {option.icon}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** A text that is written into the design when the person leaves it or pauses. */
export function TextBox({
  label,
  value,
  long,
  maxLength,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  long?: boolean;
  maxLength: number;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);
  const props = {
    id,
    className: "ce-control",
    maxLength,
    placeholder,
    value: typed,
    onChange: (event: { target: { value: string } }) => {
      setTyped(event.target.value);
      onChange(event.target.value);
    },
  };
  return (
    <div className="ce-stacked">
      <label htmlFor={id}>{label}</label>
      {long ? <textarea rows={3} {...props} /> : <input type="text" {...props} />}
    </div>
  );
}

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="ce-group" open>
      <summary>{title}</summary>
      <div>{children}</div>
    </details>
  );
}
