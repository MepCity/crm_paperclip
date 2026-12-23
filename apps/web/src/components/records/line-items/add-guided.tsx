"use client";

import type { OfferedFlow } from "@crm/core/records";
import type { GuidedProduct } from "@crm/core/records/cpq";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useModulePermission } from "@/lib/access";
import { useModule } from "@/lib/api/client/hooks";
import {
  useClientRecordService,
  useOptionalClientRecordService,
  useOrgSlug,
} from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { GuidedDialog } from "./guided-dialog";

interface AddGuidedProps {
  module: string;
  /** Lines that still fit into the document. */
  room: number;
  disabled: boolean | undefined;
  onAdd: (products: readonly GuidedProduct[]) => void;
}

/** Below the lines: adds products by answering the questions of a guided flow. */
export function AddGuided(props: AddGuidedProps) {
  const service = useOptionalClientRecordService();
  const seesProducts = useModulePermission("Products", "view");
  return service?.guidedFlows && seesProducts ? <ChooseFlow {...props} /> : null;
}

function ChooseFlow({ module, room, disabled, onAdd }: AddGuidedProps) {
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const [open, setOpen] = useState<OfferedFlow | null>(null);
  const flows = useQuery({
    queryKey: apiKeys.guidedFlows(orgSlug, module),
    queryFn: async () => (await service.guidedFlows?.(module)) ?? [],
  });
  if (!flows.data?.length) return null;
  return (
    <>
      <select
        className="line-items__input"
        aria-label={t("cpq.guided.addVia")}
        disabled={disabled || room < 1}
        value=""
        onChange={(event) =>
          setOpen(flows.data.find(({ id }) => id === event.target.value) ?? null)
        }
      >
        <option value="">{t("cpq.guided.addVia")}</option>
        {flows.data.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      {open && (
        <OpenFlow
          flow={open}
          room={room}
          search={async (answers) =>
            (await service.guidedProducts?.(module, open.id, answers)) ?? null
          }
          onAdd={(products) => {
            setOpen(null);
            onAdd(products);
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function OpenFlow({
  flow,
  ...rest
}: {
  flow: OfferedFlow;
  room: number;
  search: Parameters<typeof GuidedDialog>[0]["search"];
  onAdd: (products: readonly GuidedProduct[]) => void;
  onClose: () => void;
}) {
  const products = useModule("Products").data;
  const vendors = useModule("Vendors");
  // Without the vendors only the questions about products are asked.
  if (!products || vendors.isPending) return null;
  return (
    <GuidedDialog
      name={flow.name}
      questions={flow.questions}
      fields={{ Products: products.fields, Vendors: vendors.data?.fields ?? [] }}
      {...rest}
    />
  );
}
