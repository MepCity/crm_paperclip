"use client";

import { organisationTaxes, type TaxDefinition } from "@crm/core/records/tax";
import { useEffect, useState } from "react";
import { useOptionalClientRecordService } from "@/lib/api/client/provider";

const NONE: readonly TaxDefinition[] = [];

/** Today's taxes of the organisation; empty while they load. */
export function useOrganisationTaxes(): readonly TaxDefinition[] {
  const service = useOptionalClientRecordService();
  const [taxes, setTaxes] = useState(service?.listTaxes ? NONE : organisationTaxes);
  useEffect(() => {
    if (!service?.listTaxes) return;
    let live = true;
    service.listTaxes().then(
      (list) => live && setTaxes(list),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [service]);
  return taxes;
}
