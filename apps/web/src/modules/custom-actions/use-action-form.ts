"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionResult } from "./port";

type Failure = Extract<ActionResult, { status: "error" }>;

/** Runs one change of the settings and keeps why it was refused; true when it was stored. */
export function useActionForm() {
  const t = useUiTranslations();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  async function run(change: () => Promise<ActionResult>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setFailure(null);
    const result = await change().catch(
      (): Failure => ({ status: "error", message: t("customActions.saveFailed") }),
    );
    setBusy(false);
    if (result.status === "error") {
      setFailure(result);
      return false;
    }
    router.refresh();
    return true;
  }
  /** The message under a field, and the general one when no field explains the refusal. */
  const errorOf = (field: string) => failure?.fieldErrors?.[field]?.join(" ");
  const own = Object.values(failure?.fieldErrors ?? {}).flat();
  return {
    busy,
    run,
    errorOf,
    general: failure && !own.length ? failure.message : null,
    clear: () => setFailure(null),
  };
}
