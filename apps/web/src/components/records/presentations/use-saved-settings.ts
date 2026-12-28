"use client";

import { useMemo } from "react";
import { useListLayoutPreference } from "@/lib/preferences";

/** Settings of one presentation in one module, kept per person as a small object. */
export function useSavedSettings<T extends object>(
  key: string,
  defaults: T,
): [settings: T, change: (patch: Partial<T>) => void] {
  const [stored, store] = useListLayoutPreference(key, "");
  const saved = useMemo((): Partial<T> => {
    try {
      const value: unknown = JSON.parse(stored || "{}");
      return value && typeof value === "object" ? (value as Partial<T>) : {};
    } catch {
      return {};
    }
  }, [stored]);
  return [{ ...defaults, ...saved }, (patch) => store(JSON.stringify({ ...saved, ...patch }))];
}
