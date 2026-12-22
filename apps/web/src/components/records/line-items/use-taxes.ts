"use client";

import { organisationTaxes, type TaxDefinition } from "@crm/core/records/tax";
import { useCallback, useEffect, useState } from "react";
import { useOptionalClientRecordService } from "@/lib/api/client/provider";

export type TaxesState = "loading" | "ready" | "failed";

/** Today's taxes of the organisation. Until `state` is `ready` a rate may be missing. */
export function useOrganisationTaxes(): {
  taxes: readonly TaxDefinition[];
  state: TaxesState;
  reload: () => void;
} {
  const service = useOptionalClientRecordService();
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ taxes: readonly TaxDefinition[]; state: TaxesState }>(
    service?.listTaxes
      ? { taxes: [], state: "loading" }
      : { taxes: organisationTaxes, state: "ready" },
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new attempt reads the list again
  useEffect(() => {
    if (!service?.listTaxes) return;
    let live = true;
    service.listTaxes().then(
      (taxes) => live && setLoaded({ taxes, state: "ready" }),
      () => live && setLoaded({ taxes: [], state: "failed" }),
    );
    return () => {
      live = false;
    };
  }, [service, attempt]);
  const reload = useCallback(() => {
    setLoaded({ taxes: [], state: "loading" });
    setAttempt((count) => count + 1);
  }, []);
  return { ...loaded, reload };
}
