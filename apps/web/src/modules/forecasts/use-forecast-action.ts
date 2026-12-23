"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ForecastResult } from "./port";

type Failure = Extract<ForecastResult, { status: "error" }>;

/**
 * Runs one change and keeps why it was refused; the stored value, or false when it was refused.
 * `leaves`: the caller opens another page afterwards, which is read anew. A refresh besides that
 * would take the place of the navigation.
 */
export function useForecastAction({ leaves = false } = {}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  async function run<T>(change: () => Promise<ForecastResult<T>>): Promise<T | undefined | false> {
    setPending(true);
    setFailure(null);
    const result = await change().catch(
      (): Failure => ({ status: "error", message: t("forecasts.saveFailed") }),
    );
    setPending(false);
    if (result.status === "error") {
      setFailure(result);
      return false;
    }
    if (!leaves) router.refresh();
    return result.value;
  }
  return { pending, failure, run, clear: () => setFailure(null) };
}

/** Every reason of a refusal, without the general line when a field explains it. */
export const reasons = (failure: Failure | null): string[] => {
  if (!failure) return [];
  const own = Object.values(failure.fieldErrors ?? {}).flat();
  return own.length ? own : [failure.message];
};
