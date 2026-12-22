"use client";

import { zoneOffsetLabel } from "@crm/core/format";
import { useMemo } from "react";

/** Zone name, e.g. `(GMT +3:00) Europe/Istanbul`. */
export function timeZoneLabel(timeZone: string, at = new Date()): string {
  return `(${zoneOffsetLabel(timeZone, at)}) ${timeZone}`;
}

/** Every IANA zone the browser knows, by name. */
export function TimeZoneSelect({
  id,
  value,
  onChange,
  disabled,
  emptyLabel,
}: {
  id: string;
  value: string;
  onChange(value: string): void;
  disabled?: boolean;
  /** Adds a first choice with an empty value. */
  emptyLabel?: string;
}) {
  const zones = useMemo(() => {
    const at = new Date();
    const names = new Set([
      ...Intl.supportedValuesOf("timeZone"),
      "UTC",
      ...(value ? [value] : []),
    ]);
    return [...names].map((name) => ({ name, label: timeZoneLabel(name, at) }));
  }, [value]);
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      className="rounded border border-control-border bg-surface px-3 py-2 text-md"
    >
      {emptyLabel === undefined ? null : <option value="">{emptyLabel}</option>}
      {zones.map((zone) => (
        <option key={zone.name} value={zone.name}>
          {zone.label}
        </option>
      ))}
    </select>
  );
}
