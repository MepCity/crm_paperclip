"use client";

import { type FormatOptions, formatNumber } from "@crm/core/format";
import { useFormat } from "@/lib/format-context";

const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** `1.234.567` bytes as `1,18 MB`; two decimals at most. */
export function byteSize(bytes: number, format: FormatOptions): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  const rounded = Math.round(value * 100) / 100;
  return `${formatNumber(rounded, format)} ${UNITS[unit]}`;
}

export function useByteSize() {
  const format = useFormat();
  return (bytes: number) => byteSize(bytes, format);
}
